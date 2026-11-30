import { describe, expect, it, vi } from "vitest";

const { create } = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { create };
  },
}));
vi.mock("@/lib/ai-usage", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/ai-usage")>()), recordAiUsage: vi.fn() }));

import { extractColdCall, nextStepCalendar } from "./extract-cold-call";

describe("The calendar a call's next step is read against", () => {
  it("names the coming Tuesday for a call on a Wednesday, not the one a week later", () => {
    const [today, next, after] = nextStepCalendar("2026-11-18");
    expect(today).toBe("Today is Wednesday 2026-11-18. Tomorrow is 2026-11-19.");
    expect(next).toContain("Tuesday 2026-11-24");
    expect(next).not.toContain("2026-12-01");
    expect(after).toContain("Tuesday 2026-12-01");
  });

  it("lists each weekday once in each week, starting the day after the call", () => {
    const [, next, after] = nextStepCalendar("2026-11-21");
    expect(next.split(": ")[1]).toBe("Sunday 2026-11-22, Monday 2026-11-23, Tuesday 2026-11-24, Wednesday 2026-11-25, Thursday 2026-11-26, Friday 2026-11-27, Saturday 2026-11-28.");
    expect(after.split(": ")[1].startsWith("Sunday 2026-11-29")).toBe(true);
  });

  it("crosses months and years", () => {
    const [today, next] = nextStepCalendar("2026-12-30");
    expect(today).toContain("Tomorrow is 2026-12-31");
    expect(next).toContain("Friday 2027-01-01");
  });
});

describe("The cost shown after a cold call", () => {
  const lead = { name: "Dana Lee", title: null, company: null, painPoints: null, objections: null, nextStep: null };
  const reply = (usage: Record<string, number | null>) => ({
    model: "claude-haiku-4-5-20251001",
    stop_reason: "tool_use",
    usage,
    content: [{ type: "tool_use", input: { outcome: "interested", summary: "They want a demo.", notes: "- Wants a demo", isDecisionMaker: "yes", interest: "warm" } }],
  });

  it("is the Haiku price of what the call read and wrote", async () => {
    create.mockResolvedValueOnce(reply({ input_tokens: 4_000, output_tokens: 300 }));
    const result = await extractColdCall("Dana: Send me a demo.", lead, "2026-11-18");
    expect(result.usage).toEqual({ inputTokens: 4_000, outputTokens: 300, costUsd: (4_000 * 1 + 300 * 5) / 1_000_000 });
  });

  it("counts cached prompt tokens too, at their own price", async () => {
    create.mockResolvedValueOnce(reply({ input_tokens: 500, output_tokens: 300, cache_creation_input_tokens: 1_000, cache_read_input_tokens: 3_000 }));
    const result = await extractColdCall("Dana: Send me a demo.", lead, "2026-11-18");
    expect(result.usage.inputTokens).toBe(4_500);
    expect(result.usage.costUsd).toBeCloseTo((500 + 1_000 * 1.25 + 3_000 * 0.1 + 300 * 5) / 1_000_000, 10);
  });
});
