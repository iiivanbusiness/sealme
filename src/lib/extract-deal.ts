import Anthropic from "@anthropic-ai/sdk";
import { recordAiUsage } from "@/lib/ai-usage";
import { fieldMeta } from "@/lib/field-meta";
import { nextStepCalendar } from "@/lib/extract-cold-call";

export function isExtractionConfigured(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

// Labels live in field-meta.ts so the browser can use them too.
export { fieldMeta };

export type ExtractedField = {
  fieldKey: string;
  value: string | null;
  sourceQuote: string | null;
  confidence: number;
};

export type ExtractedDeal = {
  clientName: string;
  company: string | null;
  email: string | null;
  summary: string | null;
  fields: ExtractedField[];
};

const SYSTEM =
  "You extract structured sales-deal terms from a raw call transcript between an agency and a prospective client. " +
  "Only report a field if the transcript actually states it. Never invent numbers, dates, or names. " +
  "For every extracted field, quote the exact transcript sentence it came from. " +
  "The fields fill a contract, so: the clientName field is the party the contract is with, the client's company or organization when one is named, " +
  "otherwise the person's full name (the top-level clientName stays the person you spoke with). " +
  "The service field finishes the sentence \"Agency will provide ...\", so write it as a phrase that starts lowercase unless it begins with a name or acronym, " +
  "for example \"a twelve-week sales enablement program for 8 SDRs\".";

// "We start Monday" is read from the day of the call (an uploaded recording
// can be days old), and the contract needs a real date there, not "Monday".
// Each weekday's date is spelled out, so the model looks a day up instead of
// counting. It goes in the system prompt, never the cached transcript block,
// so a live call's cache only turns over when the day does. callDay is
// YYYY-MM-DD on the deal owner's clock; without it the prompt is as before.
export function dealSystemPrompt(callDay?: string | null): string {
  if (!callDay || !/^\d{4}-\d{2}-\d{2}$/.test(callDay)) return SYSTEM;
  return [
    SYSTEM,
    "Dates: \"today\" in the calendar below is the day the call took place. Resolve relative days (\"Monday\", \"next Tuesday\", \"tomorrow\") from that day by looking them up in the calendar, not by counting. " +
      "A date said without a year is the next one on or after the call's day. " +
      "Write every date as a full calendar date, like \"December 1, 2026\". Only give a date the call actually names: never turn a vague time (\"soon\", \"early next year\") into one.",
    ...nextStepCalendar(callDay),
  ].join("\n");
}

const TRANSCRIPT_INTRO = "Extract the deal terms from this call transcript:\n\n";

// A live call reads the whole transcript so far again every few minutes
// (LIVE_EXTRACT_EVERY_MS in live-call.ts), so its start goes out as cached
// blocks (options.cache on extractDealFromTranscript). A cache entry is only read back by a later request that has a
// block ending on exactly the same byte, with every block before it the
// same, the tools and the system prompt included. So the transcript is cut
// from its start into pieces of at least TRANSCRIPT_CHUNK_CHARS, each ending
// at a line break: a longer transcript of the same call cuts into the same
// leading pieces, plus more. The cache mark goes on the last complete piece
// and the unfinished end goes after it, uncached. Each pass then reads what
// the one before wrote (a tenth of the input price) and writes only the
// pieces finished since (1.25 times). 8,000 characters is about 2,000
// tokens, 7 or 8 minutes of talk: a 90 minute call is a dozen or so blocks,
// well inside the 20 blocks Anthropic looks back from a mark for an earlier
// entry (passes a few minutes apart are a block or two apart anyway).
export const TRANSCRIPT_CHUNK_CHARS = 8_000;
// Sonnet only caches a prefix of 1,024 tokens or more. A mark on a shorter
// one does nothing, so it's left off below about that many tokens of
// transcript alone (around 4 characters a token, before the tools and the
// system prompt). A complete piece is always longer.
const MIN_CACHED_CHARS = 4_096;

type TranscriptBlock = { type: "text"; text: string; cache_control?: { type: "ephemeral" } };

// The pieces a transcript cuts into, see TRANSCRIPT_CHUNK_CHARS. A piece
// ends at the first line break at least chunkChars in, line break included;
// tail is what's left after the last one, the end still being said.
export function transcriptChunks(transcript: string, chunkChars = TRANSCRIPT_CHUNK_CHARS): { chunks: string[]; tail: string } {
  const chunks: string[] = [];
  let start = 0;
  for (;;) {
    const lineEnd = transcript.indexOf("\n", start + Math.max(1, chunkChars) - 1);
    if (lineEnd === -1) break;
    chunks.push(transcript.slice(start, lineEnd + 1));
    start = lineEnd + 1;
  }
  return { chunks, tail: transcript.slice(start) };
}

// The user message for a transcript: the same text as one block would be
// (the instruction, then the transcript), cut into blocks the next, longer
// reading of the call starts with too.
export function transcriptContent(transcript: string, chunkChars = TRANSCRIPT_CHUNK_CHARS): TranscriptBlock[] {
  const { chunks, tail } = transcriptChunks(transcript, chunkChars);
  const blocks: TranscriptBlock[] = chunks.map((text) => ({ type: "text", text }));
  let cached = blocks.length - 1;
  if (tail.trim() || blocks.length === 0) {
    blocks.push({ type: "text", text: tail });
  } else if (tail) {
    // The API takes no block that's only whitespace, so a blank end goes on
    // the piece before it, which then can't carry the mark: the next
    // reading won't end that block there.
    blocks[blocks.length - 1].text += tail;
    cached -= 1;
  }
  blocks[0].text = TRANSCRIPT_INTRO + blocks[0].text;
  const cachedChars = blocks.slice(0, cached + 1).reduce((sum, b) => sum + b.text.length, 0);
  if (cached >= 0 && cachedChars >= MIN_CACHED_CHARS) blocks[cached].cache_control = { type: "ephemeral" };
  return blocks;
}

// options.cache: send the transcript as the cached pieces above. Only for
// a reading that comes back for the same call within minutes, with the
// same fields (applyExtractionToDeal on a live call). A cache mark costs
// 1.25 times the input it covers, so a reading done once (a pasted
// transcript, the API, a proposal's gaps) sends one plain block instead,
// the same text the pieces would join to. Left out, nothing is cached.
// options.previousTranscript is what the last pass over this deal read
// (Deal.lastExtractedTranscript). The cache used to be split by it; the
// pieces above line up from pass to pass on their own, so it no longer
// changes the request. Callers can keep passing it.
// callDay: the day the call happened, see dealSystemPrompt.
export async function extractDealFromTranscript(
  transcript: string,
  placeholderKeys: string[],
  options: { previousTranscript?: string | null; callDay?: string | null; cache?: boolean } = {}
): Promise<ExtractedDeal> {
  // 120 s and one retry, not the SDK's 10 minutes and two: one slow or
  // overloaded call can't run past the 300 s its request gets.
  const client = new Anthropic({ timeout: 120_000, maxRetries: 1 });

  const fieldKeys = [...new Set(["service", "fee", ...placeholderKeys])];
  const content: TranscriptBlock[] = options.cache ? transcriptContent(transcript) : [{ type: "text", text: TRANSCRIPT_INTRO + transcript }];

  const response = await client.messages.create({
    model: "claude-sonnet-5",
    // Uploaded templates can have up to 30 fields, each with a quote.
    max_tokens: 8192,
    system: dealSystemPrompt(options.callDay),
    messages: [
      {
        role: "user",
        content,
      },
    ],
    tools: [
      {
        name: "record_deal_terms",
        description: "Record the deal terms found in the call transcript.",
        input_schema: {
          type: "object",
          properties: {
            clientName: { type: "string", description: "The client contact's full name" },
            company: { type: "string", description: "The client's company name, if mentioned" },
            email: { type: "string", description: "The client's email address, if mentioned" },
            summary: { type: "string", description: "A neutral 2-3 sentence summary of what was discussed on the call. The context, what the client needs, and any notable concerns raised. Not a restatement of the extracted fields." },
            fields: {
              type: "array",
              description: "One entry per requested field key, in the same order given.",
              items: {
                type: "object",
                properties: {
                  fieldKey: { type: "string", enum: fieldKeys },
                  value: { type: "string", description: "The extracted value, formatted naturally (e.g. fee as '€2,500 / month'). Empty string if not mentioned." },
                  sourceQuote: { type: "string", description: "The exact transcript sentence supporting this value. Empty string if not mentioned." },
                  confidence: { type: "number", description: "0 to 1. How directly the transcript states this value." },
                },
                required: ["fieldKey", "value", "sourceQuote", "confidence"],
              },
            },
          },
          required: ["clientName", "fields"],
        },
      },
    ],
    tool_choice: { type: "tool", name: "record_deal_terms" },
  });
  recordAiUsage(response);
  // A cut-off answer would read as "nothing was said" for every field it
  // didn't reach.
  if (response.stop_reason === "max_tokens") throw new Error("Claude's deal terms were cut off");

  const toolUse = response.content.find((b) => b.type === "tool_use");
  if (!toolUse || toolUse.type !== "tool_use") {
    throw new Error("Claude didn't return structured deal terms");
  }

  const input = toolUse.input as {
    clientName: string;
    company?: string;
    email?: string;
    summary?: string;
    fields: { fieldKey: string; value: string; sourceQuote: string; confidence: number }[];
  };

  return {
    clientName: input.clientName,
    company: input.company?.trim() || null,
    email: input.email?.trim() || null,
    summary: input.summary?.trim() || null,
    fields: (Array.isArray(input.fields) ? input.fields : []).map((f) => ({
      fieldKey: f.fieldKey,
      value: f.value?.trim() || null,
      sourceQuote: f.sourceQuote?.trim() || null,
      confidence: f.confidence,
    })),
  };
}

export type DealFieldRow = {
  groupLabel: string;
  label: string;
  fieldKey: string;
  value: string | null;
  status: string;
  confidence: number | null;
  sourceQuote: string | null;
  orderIndex: number;
};

export function buildDealFieldRows(
  extracted: ExtractedDeal,
  placeholderKeys: string[]
): { fieldRows: DealFieldRow[]; hasMissing: boolean; service: string; fee: string } {
  const byKey = new Map(extracted.fields.map((f) => [f.fieldKey, f]));

  const fieldRows: DealFieldRow[] = placeholderKeys.map((fieldKey, i) => {
    const meta = fieldMeta(fieldKey);
    const extractedField = byKey.get(fieldKey);
    return {
      groupLabel: meta.groupLabel,
      label: meta.label,
      fieldKey,
      value: extractedField?.value ?? null,
      status: extractedField?.value ? "extracted" : "missing",
      confidence: extractedField?.confidence ?? null,
      sourceQuote: extractedField?.sourceQuote ?? null,
      orderIndex: i,
    };
  });
  if (!fieldRows.some((f) => f.fieldKey === "clientName")) {
    fieldRows.unshift({
      groupLabel: "Client & engagement",
      label: "Client",
      fieldKey: "clientName",
      value: extracted.clientName,
      status: "extracted",
      confidence: 1,
      sourceQuote: null,
      orderIndex: -1,
    });
  }

  return {
    fieldRows,
    hasMissing: fieldRows.some((f) => f.status === "missing"),
    service: byKey.get("service")?.value ?? "",
    fee: byKey.get("fee")?.value ?? "",
  };
}
