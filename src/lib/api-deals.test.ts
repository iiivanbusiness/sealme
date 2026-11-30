import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { prisma, extractDealFromTranscript } = vi.hoisted(() => ({
  prisma: {
    call: { findUnique: vi.fn() },
    deal: { update: vi.fn(async () => ({})), findUnique: vi.fn(async () => null) },
    client: { update: vi.fn(async () => ({})) },
    $transaction: vi.fn(async () => []),
  },
  extractDealFromTranscript: vi.fn(async () => ({ clientName: "Dana Lee", company: "Acme", email: null, summary: null, fields: [] })),
}));
vi.mock("@/lib/db", () => ({ prisma }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/extract-deal", () => ({
  extractDealFromTranscript,
  buildDealFieldRows: () => ({ fieldRows: [], hasMissing: false, service: "Retainer", fee: "$5,000" }),
}));
vi.mock("@/lib/contract", () => ({ extractPlaceholderKeys: () => ["startDate"] }));
vi.mock("@/lib/extract-action-items", () => ({ extractActionItems: vi.fn(async () => {}) }));
vi.mock("@/lib/extract-call-highlights", () => ({ extractCallHighlights: vi.fn(async () => {}) }));
vi.mock("@/lib/webhooks", () => ({ dispatchDealCreated: vi.fn() }));
vi.mock("@/lib/slack", () => ({ notifySlack: vi.fn() }));
vi.mock("@/lib/hubspot", () => ({ syncDealToHubspot: vi.fn() }));
vi.mock("@/lib/salesforce", () => ({ syncDealToSalesforce: vi.fn() }));
vi.mock("@/lib/error-report", () => ({ reportError: vi.fn() }));
vi.mock("@/lib/client-lead", () => ({ leadForClient: vi.fn() }));

import { finishTranscriptDeal } from "./api-deals";

const base = {
  workspaceId: "w1",
  dealId: "d1",
  callId: "c1",
  clientId: "cl1",
  transcript: "Dana: We start Monday.",
  templateClauses: "Starts {startDate}.",
  clientGiven: { name: true, company: true, email: true },
};
const callDaySent = () => (extractDealFromTranscript.mock.calls[0] as unknown[])[2];

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-14T15:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("The terms of a deal sent through the API", () => {
  it("count \"we start Monday\" from the call's day on the deal owner's clock", async () => {
    // 5:30 PM on Friday Nov 6 in Los Angeles is already Saturday in UTC.
    prisma.call.findUnique.mockResolvedValue({ startedAt: new Date("2026-11-07T01:30:00Z"), deal: { owner: { timezone: "America/Los_Angeles" } } });
    await finishTranscriptDeal(base);
    expect(prisma.call.findUnique).toHaveBeenCalledWith({ where: { id: "c1" }, select: { startedAt: true, deal: { select: { owner: { select: { timezone: true } } } } } });
    expect(extractDealFromTranscript).toHaveBeenCalledWith("Dana: We start Monday.", ["startDate"], { callDay: "2026-11-06" });
  });

  it("use UTC for a deal with no owner", async () => {
    prisma.call.findUnique.mockResolvedValue({ startedAt: new Date("2026-11-07T01:30:00Z"), deal: { owner: null } });
    await finishTranscriptDeal(base);
    expect(callDaySent()).toEqual({ callDay: "2026-11-07" });
  });

  it("count from today when the call can't be found", async () => {
    prisma.call.findUnique.mockResolvedValue(null);
    await finishTranscriptDeal(base);
    expect(callDaySent()).toEqual({ callDay: "2026-11-14" });
  });
});
