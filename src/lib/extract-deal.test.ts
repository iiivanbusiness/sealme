import { beforeEach, describe, expect, it, vi } from "vitest";

const { create } = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { create };
  },
}));
vi.mock("@/lib/ai-usage", () => ({ recordAiUsage: vi.fn(), aiUsageOf: vi.fn() }));

import { TRANSCRIPT_CHUNK_CHARS, dealSystemPrompt, extractDealFromTranscript, transcriptChunks, transcriptContent } from "./extract-deal";
import { nextStepCalendar } from "./extract-cold-call";

type Block = { type: string; text: string; cache_control?: unknown };
type Sent = { system: string; tools: unknown; messages: { content: Block[] }[] };
const sent = (call = 0): Sent => create.mock.calls[call][0];
const INTRO = "Extract the deal terms from this call transcript:\n\n";

beforeEach(() => {
  vi.clearAllMocks();
  create.mockResolvedValue({
    stop_reason: "tool_use",
    content: [{ type: "tool_use", input: { clientName: "Dana Lee", fields: [{ fieldKey: "startDate", value: "November 23, 2026", sourceQuote: "We start Monday.", confidence: 0.9 }] } }],
  });
});

describe("Deal terms said as a relative day", () => {
  it("are read against the calendar from the call's day", () => {
    const prompt = dealSystemPrompt("2026-11-18");
    for (const line of nextStepCalendar("2026-11-18")) expect(prompt).toContain(line);
    expect(prompt).toContain("Today is Wednesday 2026-11-18.");
    expect(prompt).toContain('"December 1, 2026"');
  });

  it("leave the prompt as it was when the call's day isn't known", () => {
    const plain = dealSystemPrompt();
    expect(plain).not.toContain("Today is");
    expect(plain).not.toContain("calendar");
    expect(dealSystemPrompt(null)).toBe(plain);
    expect(dealSystemPrompt("Monday")).toBe(plain);
    expect(dealSystemPrompt("2026-11-18").startsWith(plain)).toBe(true);
  });

  it("put the calendar in the system prompt, never in the transcript", async () => {
    const transcript = "Rep: When do we start?\nDana: We start Monday.";
    const deal = await extractDealFromTranscript(transcript, ["startDate"], { callDay: "2026-11-18" });

    expect(deal.fields).toEqual([{ fieldKey: "startDate", value: "November 23, 2026", sourceQuote: "We start Monday.", confidence: 0.9 }]);
    expect(sent().system).toBe(dealSystemPrompt("2026-11-18"));
    expect(sent().messages[0].content).toEqual([{ type: "text", text: `${INTRO}${transcript}` }]);
  });

  it("send no calendar without a call day", async () => {
    await extractDealFromTranscript("Dana: We start Monday.", ["startDate"]);
    expect(sent().system).toBe(dealSystemPrompt());
  });
});

// A live call: lines the way Deepgram writes them, each chunk of speech
// added with a line break in front.
function talk(fromLine: number, lines: number): string {
  let text = "";
  for (let i = fromLine; i < fromLine + lines; i++) {
    text += `\n${i % 2 ? "You" : "Client"}: Line ${i}, so on the fee we said about two thousand five hundred a month, starting on the first, for eight reps.`;
  }
  return text;
}
const textOf = (blocks: Block[]) => blocks.map((b) => b.text).join("");
const markAt = (blocks: Block[]) => blocks.findIndex((b) => b.cache_control);

describe("Reading a live call's terms again every few minutes", () => {
  it("sends the same leading blocks, cache mark and all, when the call has gone on a little", async () => {
    const before = talk(0, 300);
    const after = before + talk(300, 5);
    await extractDealFromTranscript(before, ["fee"], { callDay: "2026-11-18", cache: true });
    await extractDealFromTranscript(after, ["fee"], { callDay: "2026-11-18", previousTranscript: before, cache: true });
    const [first, second] = [sent(0), sent(1)];
    const a = first.messages[0].content;
    const b = second.messages[0].content;

    const mark = markAt(a);
    expect(mark).toBeGreaterThan(0);
    expect(a[mark].cache_control).toEqual({ type: "ephemeral" });
    expect(a.filter((block) => block.cache_control)).toHaveLength(1);
    // Everything up to the mark is byte for byte the same, and so are the
    // tools and the instructions ahead of it.
    expect(b.slice(0, mark + 1)).toEqual(a.slice(0, mark + 1));
    expect(second.tools).toEqual(first.tools);
    expect(second.system).toBe(first.system);
    // Only the unfinished end, after the mark, differs.
    expect(a).toHaveLength(mark + 2);
    expect(b).toHaveLength(mark + 2);
    expect(a[mark + 1].cache_control).toBeUndefined();
    expect(b[mark + 1].text).not.toBe(a[mark + 1].text);
    expect(b[mark + 1].text.startsWith(a[mark + 1].text)).toBe(true);
    // The model reads exactly the text it always did.
    expect(textOf(a)).toBe(`${INTRO}${before}`);
    expect(textOf(b)).toBe(`${INTRO}${after}`);
  });

  it("moves the mark one block on when a piece fills up, keeping the blocks before it", () => {
    const before = talk(0, 300);
    const a = transcriptContent(before);
    const mark = markAt(a);
    const after = before + talk(300, 80);
    const b = transcriptContent(after);

    expect(markAt(b)).toBe(mark + 1);
    expect(b.slice(0, mark + 1).map((block) => block.text)).toEqual(a.slice(0, mark + 1).map((block) => block.text));
    expect(b[mark + 1].text.startsWith(a[mark + 1].text)).toBe(true);
    expect(textOf(b)).toBe(`${INTRO}${after}`);
  });

  it("cuts pieces at line breaks, the same way however long the transcript has grown", () => {
    const whole = talk(0, 600);
    const { chunks } = transcriptChunks(whole);
    expect(chunks.length).toBeGreaterThan(3);
    for (const chunk of chunks) {
      expect(chunk.endsWith("\n")).toBe(true);
      expect(chunk.length).toBeGreaterThanOrEqual(TRANSCRIPT_CHUNK_CHARS);
    }
    for (let cut = 1000; cut < whole.length; cut += 7919) {
      const shorter = transcriptChunks(whole.slice(0, cut));
      expect(chunks.slice(0, shorter.chunks.length)).toEqual(shorter.chunks);
      expect(shorter.chunks.join("") + shorter.tail).toBe(whole.slice(0, cut));
    }
  });

  it("stays well inside the 20 blocks Anthropic looks back over for a 90 minute call", () => {
    // About 1,200 characters a minute, a fast talker with speaker labels.
    const ninetyMinutes = talk(0, 920);
    expect(ninetyMinutes.length).toBeGreaterThanOrEqual(90 * 1200);
    expect(transcriptContent(ninetyMinutes).length).toBeLessThanOrEqual(18);
  });

  it("leaves the request as it is whatever was read last time", async () => {
    const transcript = talk(0, 200);
    await extractDealFromTranscript(transcript, ["fee"], { cache: true });
    await extractDealFromTranscript(transcript, ["fee"], { previousTranscript: talk(0, 120), cache: true });
    await extractDealFromTranscript(transcript, ["fee"], { previousTranscript: "Something else entirely.", cache: true });
    expect(sent(0).messages[0].content).toEqual(transcriptContent(transcript));
    expect(sent(1)).toEqual(sent(0));
    expect(sent(2)).toEqual(sent(0));
  });

  it("caches nothing while the call is shorter than a piece", () => {
    const transcript = talk(0, 20);
    expect(transcript.length).toBeLessThan(TRANSCRIPT_CHUNK_CHARS);
    expect(transcriptContent(transcript)).toEqual([{ type: "text", text: `${INTRO}${transcript}` }]);
    expect(transcriptContent("")).toEqual([{ type: "text", text: INTRO }]);
  });

  it("leaves the mark off a prefix too short for Sonnet to cache", () => {
    const small = transcriptContent(talk(0, 40), 500);
    expect(small.length).toBeGreaterThan(2);
    const mark = markAt(small);
    expect(mark).toBeGreaterThan(0);
    expect(textOf(small.slice(0, mark + 1)).length).toBeGreaterThanOrEqual(4096);
    expect(transcriptContent(talk(0, 3), 100).some((block) => block.cache_control)).toBe(false);
  });

  it("never sends a block of only whitespace", () => {
    const transcript = `${talk(0, 300)}\n  `;
    const blocks = transcriptContent(transcript);
    expect(blocks.every((block) => block.text.trim() !== "")).toBe(true);
    expect(textOf(blocks)).toBe(`${INTRO}${transcript}`);
    // The block that took the blank end isn't the cached one: the next
    // reading won't end there.
    const mark = markAt(blocks);
    expect(mark).toBe(blocks.length - 2);
    expect(transcriptContent(`${transcript}Client: More.`).slice(0, mark + 1)).toEqual(blocks.slice(0, mark + 1));
  });
});

describe("Reading a transcript's terms once", () => {
  it("sends it as one plain block, no cache mark, however long it is", async () => {
    const transcript = talk(0, 300);
    await extractDealFromTranscript(transcript, ["fee"], { callDay: "2026-11-18" });
    await extractDealFromTranscript(transcript, ["fee"], { callDay: "2026-11-18", cache: false, previousTranscript: talk(0, 200) });
    expect(sent(0).messages[0].content).toEqual([{ type: "text", text: `${INTRO}${transcript}` }]);
    expect(sent(1)).toEqual(sent(0));
  });

  it("asks the model the same thing a cached reading does", async () => {
    const transcript = talk(0, 300);
    await extractDealFromTranscript(transcript, ["fee"], { callDay: "2026-11-18" });
    await extractDealFromTranscript(transcript, ["fee"], { callDay: "2026-11-18", cache: true });
    const [once, live] = [sent(0), sent(1)];
    expect(live.messages[0].content.length).toBeGreaterThan(1);
    expect(markAt(live.messages[0].content)).toBeGreaterThanOrEqual(0);
    expect(textOf(live.messages[0].content)).toBe(textOf(once.messages[0].content));
    expect(live.system).toBe(once.system);
    expect(live.tools).toEqual(once.tools);
  });
});
