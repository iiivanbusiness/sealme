import { describe, expect, it } from "vitest";
import { aiCostUsd, aiUsageOf, meterAiUsage, recordAiUsage } from "./ai-usage";

const MTOK = 1_000_000;

describe("What a model call costs", () => {
  it("prices plain input and output as before", () => {
    expect(aiCostUsd("claude-sonnet-5", MTOK, 0)).toBeCloseTo(2);
    expect(aiCostUsd("claude-sonnet-5", 0, MTOK)).toBeCloseTo(10);
    expect(aiCostUsd("claude-haiku-4-5-20251001", MTOK, MTOK)).toBeCloseTo(6);
  });

  it("prices a cache write at 1.25 times the input price and a cache read at a tenth", () => {
    expect(aiCostUsd("claude-sonnet-5", 0, 0, { written: MTOK })).toBeCloseTo(2.5);
    expect(aiCostUsd("claude-sonnet-5", 0, 0, { read: MTOK })).toBeCloseTo(0.2);
    expect(aiCostUsd("claude-haiku-4-5", 0, 0, { written: MTOK, read: MTOK })).toBeCloseTo(1.35);
  });

  it("prices the part written to a one-hour cache at twice the input price", () => {
    expect(aiCostUsd("claude-sonnet-5", 0, 0, { written: MTOK, writtenForAnHour: MTOK / 2 })).toBeCloseTo(0.5 * 2.5 + 0.5 * 4);
  });

  it("counts every prompt token of a reply, cached or not, each at its own price", () => {
    const usage = aiUsageOf({
      model: "claude-sonnet-5",
      usage: { input_tokens: 1_000, output_tokens: 500, cache_creation_input_tokens: 2_000, cache_read_input_tokens: 20_000 },
    });
    expect(usage.inputTokens).toBe(23_000);
    expect(usage.outputTokens).toBe(500);
    expect(usage.costUsd).toBeCloseTo(((1_000 + 2_000 * 1.25 + 20_000 * 0.1) * 2 + 500 * 10) / MTOK, 10);
  });

  it("takes missing or null cache fields as none", () => {
    const plain = { input_tokens: 1_000, output_tokens: 100 };
    expect(aiUsageOf({ model: "claude-sonnet-5", usage: plain })).toEqual({ inputTokens: 1_000, outputTokens: 100, costUsd: aiCostUsd("claude-sonnet-5", 1_000, 100) });
    expect(aiUsageOf({ model: "claude-sonnet-5", usage: { ...plain, cache_creation_input_tokens: null, cache_read_input_tokens: null, cache_creation: null } })).toEqual(
      aiUsageOf({ model: "claude-sonnet-5", usage: plain })
    );
  });
});

describe("Metering the model calls made for a phone call", () => {
  it("adds up cached reads and writes with the rest", async () => {
    const { usage } = await meterAiUsage(async () => {
      // A live call's first reading writes the transcript to the cache, the
      // next one reads it back.
      recordAiUsage({ model: "claude-sonnet-5", usage: { input_tokens: 800, output_tokens: 600, cache_creation_input_tokens: 6_000, cache_read_input_tokens: 0 } });
      recordAiUsage({ model: "claude-sonnet-5", usage: { input_tokens: 900, output_tokens: 650, cache_creation_input_tokens: 2_000, cache_read_input_tokens: 6_000 } });
      recordAiUsage({ model: "claude-haiku-4-5", usage: { input_tokens: 3_000, output_tokens: 200 } });
      return null;
    });
    expect(usage.inputTokens).toBe(800 + 6_000 + 900 + 2_000 + 6_000 + 3_000);
    expect(usage.outputTokens).toBe(1_450);
    const sonnet = ((800 + 900 + (6_000 + 2_000) * 1.25 + 6_000 * 0.1) * 2 + 1_250 * 10) / MTOK;
    const haiku = (3_000 * 1 + 200 * 5) / MTOK;
    expect(usage.costUsd).toBeCloseTo(sonnet + haiku, 10);
  });

  it("does nothing outside a meter", () => {
    expect(() => recordAiUsage({ model: "claude-sonnet-5", usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 5 } })).not.toThrow();
  });
});
