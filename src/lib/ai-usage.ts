import { AsyncLocalStorage } from "node:async_hooks";

// Anthropic list prices, USD per million tokens, by model family. Checked
// against the Claude Console when call costs were compared (Phase 3.4).
const USD_PER_MTOK: { match: string; input: number; output: number }[] = [
  { match: "haiku", input: 1, output: 5 },
  { match: "sonnet", input: 2, output: 10 },
  { match: "opus", input: 4, output: 20 },
];

// A prompt's cached part is billed apart from the rest, as a share of the
// input price: writing it costs 1.25 times (2 times for a one-hour cache),
// reading it back a tenth. usage.input_tokens counts only the part that
// was neither, so leaving these out makes a cached call look far cheaper
// than its bill.
const CACHE_WRITE = 1.25;
const CACHE_WRITE_HOUR = 2;
const CACHE_READ = 0.1;

// inputTokens counts every prompt token, cached or not; costUsd prices each
// kind at its own rate.
export type AiUsage = { inputTokens: number; outputTokens: number; costUsd: number };

// The usage block of a model reply. The cache fields can be missing or null.
type ModelUsage = {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation?: { ephemeral_1h_input_tokens?: number | null } | null;
};

// Prompt tokens written to and read from the cache, next to the plain
// inputTokens. writtenForAnHour is the part of written that went into a
// one-hour cache.
export type CacheTokens = { written?: number | null; read?: number | null; writtenForAnHour?: number | null };

export function aiCostUsd(model: string, inputTokens: number, outputTokens: number, cache: CacheTokens = {}): number {
  const price = USD_PER_MTOK.find((p) => model.includes(p.match)) ?? USD_PER_MTOK[USD_PER_MTOK.length - 1];
  const written = cache.written ?? 0;
  const writtenForAnHour = Math.min(cache.writtenForAnHour ?? 0, written);
  const inputAtFullPrice = inputTokens + (written - writtenForAnHour) * CACHE_WRITE + writtenForAnHour * CACHE_WRITE_HOUR + (cache.read ?? 0) * CACHE_READ;
  return (inputAtFullPrice * price.input + outputTokens * price.output) / 1_000_000;
}

// What one model reply used and cost.
export function aiUsageOf(message: { model: string; usage: ModelUsage }): AiUsage {
  const { usage } = message;
  const written = usage.cache_creation_input_tokens ?? 0;
  const read = usage.cache_read_input_tokens ?? 0;
  return {
    inputTokens: usage.input_tokens + written + read,
    outputTokens: usage.output_tokens,
    costUsd: aiCostUsd(message.model, usage.input_tokens, usage.output_tokens, { written, read, writtenForAnHour: usage.cache_creation?.ephemeral_1h_input_tokens }),
  };
}

const meter = new AsyncLocalStorage<AiUsage>();

// Counts one model call toward whatever is being metered right now (a phone
// call being written up). Elsewhere it does nothing, so shared extraction
// code can call it unconditionally.
export function recordAiUsage(message: { model: string; usage: ModelUsage }): void {
  const total = meter.getStore();
  if (!total) return;
  const used = aiUsageOf(message);
  total.inputTokens += used.inputTokens;
  total.outputTokens += used.outputTokens;
  total.costUsd += used.costUsd;
}

// Runs fn and adds up every model call made inside it, however deep.
export async function meterAiUsage<T>(fn: () => Promise<T>): Promise<{ result: T; usage: AiUsage }> {
  const usage: AiUsage = { inputTokens: 0, outputTokens: 0, costUsd: 0 };
  const result = await meter.run(usage, fn);
  return { result, usage };
}
