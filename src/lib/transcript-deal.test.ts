import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { prisma, tx, extractDealFromTranscript } = vi.hoisted(() => {
  const tx = {
    client: { create: vi.fn(async () => ({ id: "cl1" })) },
    deal: { create: vi.fn<(args: { data: Record<string, unknown> }) => Promise<{ id: string; clientId: string; calls: { id: string }[] }>>(async () => ({ id: "d1", clientId: "cl1", calls: [{ id: "c1" }] })) },
    workspace: { update: vi.fn() },
  };
  return {
    tx,
    prisma: {
      contractTemplate: { findFirst: vi.fn(async () => ({ id: "t1", clauses: "{service} for {fee}" })) },
      client: { findFirst: vi.fn(async () => null) },
      user: { findFirst: vi.fn<() => Promise<{ timezone: string | null } | null>>(async () => null) },
      $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    },
    extractDealFromTranscript: vi.fn(async () => ({ clientName: "Dana Lee", company: "Acme", email: null, summary: "Retainer", fields: [] })),
  };
});
vi.mock("@/lib/db", () => ({ prisma }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/extract-deal", () => ({
  extractDealFromTranscript,
  buildDealFieldRows: () => ({ fieldRows: [], hasMissing: false, service: "Retainer", fee: "$5,000" }),
  fieldMeta: () => ({ groupLabel: "Client", label: "Client email" }),
}));
vi.mock("@/lib/contract", () => ({ extractPlaceholderKeys: () => [] }));
vi.mock("@/lib/extract-action-items", () => ({ extractActionItems: vi.fn() }));
vi.mock("@/lib/extract-call-highlights", () => ({ extractCallHighlights: vi.fn() }));
vi.mock("@/lib/api-deals", () => ({ announceNewDeal: vi.fn() }));
vi.mock("@/lib/error-report", () => ({ reportError: vi.fn() }));

import { createDealFromTranscriptText } from "./transcript-deal";

const NOW = new Date("2026-11-14T15:00:00Z");
const base = { workspaceId: "w1", ownerId: "u1", teamId: null, templateId: "t1", transcript: "Rep: By Friday?\nDana: Yes.", callSource: "recording", dealSource: "upload" };

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("The call a deal from a transcript keeps", () => {
  it("is dated when the call happened, so its deadlines count from that day", async () => {
    const startedAt = new Date("2026-11-06T16:00:00Z");
    const endedAt = new Date("2026-11-06T16:10:00Z");
    await createDealFromTranscriptText({ ...base, callTime: { startedAt, endedAt } });
    expect(tx.deal.create.mock.calls[0][0].data.calls).toEqual({ create: { transcript: base.transcript, source: "recording", startedAt, endedAt } });
  });

  it("is now when nobody says when the call was", async () => {
    await createDealFromTranscriptText(base);
    expect(tx.deal.create.mock.calls[0][0].data.calls).toEqual({ create: { transcript: base.transcript, source: "recording", startedAt: NOW, endedAt: NOW } });
  });

  it("adds nothing to the workspace's extra minutes: minutes used are counted from the calls", async () => {
    await createDealFromTranscriptText(base);
    expect(tx.workspace.update).not.toHaveBeenCalled();
  });
});

describe("The terms a deal from a transcript reads", () => {
  const callDaySent = () => (extractDealFromTranscript.mock.calls[0] as unknown[])[2];

  it("count \"we start Monday\" from the call's day on the owner's clock", async () => {
    prisma.user.findFirst.mockResolvedValueOnce({ timezone: "America/Los_Angeles" });
    // 5:30 PM on Friday Nov 6 in Los Angeles is already Saturday in UTC.
    const startedAt = new Date("2026-11-07T01:30:00Z");
    await createDealFromTranscriptText({ ...base, callTime: { startedAt, endedAt: startedAt } });
    expect(prisma.user.findFirst).toHaveBeenCalledWith({ where: { id: "u1", workspaceId: "w1" }, select: { timezone: true } });
    expect(callDaySent()).toEqual({ callDay: "2026-11-06" });
  });

  it("count from today when nobody says when the call was", async () => {
    prisma.user.findFirst.mockResolvedValueOnce({ timezone: "Pacific/Auckland" });
    await createDealFromTranscriptText(base);
    expect(callDaySent()).toEqual({ callDay: "2026-11-15" });
  });

  it("use UTC when there's no owner or their zone isn't known", async () => {
    await createDealFromTranscriptText({ ...base, ownerId: null });
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
    expect(callDaySent()).toEqual({ callDay: "2026-11-14" });

    extractDealFromTranscript.mockClear();
    prisma.user.findFirst.mockResolvedValueOnce({ timezone: "Mars/Olympus" });
    await createDealFromTranscriptText(base);
    expect(callDaySent()).toEqual({ callDay: "2026-11-14" });
  });
});
