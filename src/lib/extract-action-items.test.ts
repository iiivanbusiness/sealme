import { beforeEach, describe, expect, it, vi } from "vitest";

const { call, actionItem, create } = vi.hoisted(() => ({
  call: { findUnique: vi.fn() },
  actionItem: { createMany: vi.fn() },
  create: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: { call, actionItem } }));
vi.mock("@/lib/ai-usage", () => ({ recordAiUsage: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { create };
  },
}));

import { extractActionItems } from "./extract-action-items";

function savedCall(timezone: string | null | undefined) {
  return {
    id: "call1",
    dealId: "d1",
    transcript: "Rep: I'll send the proposal by Friday.",
    // 6:30 PM on Thursday Nov 19 in Los Angeles is already Friday Nov 20 in UTC.
    startedAt: new Date("2026-11-20T02:30:00Z"),
    // Ended after midnight in Los Angeles too: the deadline still counts
    // from the day the call started.
    endedAt: new Date("2026-11-20T08:30:00Z"),
    deal: { owner: timezone === undefined ? null : { timezone } },
  };
}

async function promptSent(timezone: string | null | undefined): Promise<string> {
  call.findUnique.mockResolvedValue(savedCall(timezone));
  await extractActionItems("call1");
  return create.mock.calls[0][0].messages[0].content;
}

describe("action items", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    create.mockResolvedValue({ content: [] });
  });

  it("reads deadlines from the call's day on the deal owner's clock", async () => {
    const prompt = await promptSent("America/Los_Angeles");
    expect(prompt).toContain("Today is Thursday 2026-11-19.");
    expect(prompt).toContain("means the first such day after today: Friday 2026-11-20,");
    expect(prompt).not.toContain("Today is Friday");
    // The calendar comes before the transcript, which stays last.
    expect(prompt.endsWith("Call transcript:\n\nRep: I'll send the proposal by Friday.")).toBe(true);
  });

  it("falls back to UTC without a usable owner zone", async () => {
    for (const timezone of [undefined, null, "Not/AZone"]) {
      create.mockClear();
      expect(await promptSent(timezone)).toContain("Today is Friday 2026-11-20.");
    }
  });

  it("saves the deadline the model gives", async () => {
    create.mockResolvedValue({
      content: [
        {
          type: "tool_use",
          input: { items: [{ description: "Send the proposal", ownerType: "team", dueDate: "2026-11-20", sourceQuote: "I'll send the proposal by Friday." }] },
        },
      ],
    });
    await promptSent("America/Los_Angeles");
    expect(actionItem.createMany).toHaveBeenCalledWith({
      data: [
        {
          dealId: "d1",
          callId: "call1",
          description: "Send the proposal",
          ownerType: "team",
          dueDate: new Date("2026-11-20"),
          sourceQuote: "I'll send the proposal by Friday.",
        },
      ],
    });
  });
});
