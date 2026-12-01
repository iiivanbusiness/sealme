import crypto from "crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { prisma, visibility, leadForCall } = vi.hoisted(() => ({
  prisma: {
    contractTemplate: { findFirst: vi.fn(), groupBy: vi.fn() },
    phoneCall: { create: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() },
    localCaptureToken: { create: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
    lead: { update: vi.fn(), deleteMany: vi.fn() },
    workspace: { update: vi.fn() },
    deal: { findMany: vi.fn(), updateMany: vi.fn() },
    reviewStep: { deleteMany: vi.fn() },
    contract: { updateMany: vi.fn() },
    $transaction: vi.fn(async (ops: unknown[]) => ops),
  },
  visibility: { where: { OR: [{ ownerId: "u1" }, { ownerId: null }] }, canViewAll: false, userId: "u1" },
  leadForCall: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/prospecting", () => ({ requireProspecting: async () => ({ id: "w1" }) }));
vi.mock("@/lib/lead-visibility", () => ({ leadAccess: async () => visibility }));
vi.mock("@/lib/call-lead", () => ({ leadForCall }));
vi.mock("@/lib/cold-call", () => ({
  NEW_LEAD_NAME: "New lead from a call",
  LEAD_FROM_NAME: "leadFromName",
  leadFromName: (extracted: unknown, leadId: string) => (extracted as { leadFromName?: string } | null)?.leadFromName === leadId,
}));
vi.mock("@/lib/live-call", () => ({ startLiveDeal: vi.fn(), refreshLiveDeals: vi.fn() }));
vi.mock("@/lib/lead-pipeline", () => ({ refreshLeadPipeline: vi.fn(), wentOutWhere: { sentAt: "went out" } }));
vi.mock("@/lib/error-report", () => ({ reportError: vi.fn() }));

import { discardLiveCall, liveCallState, startLiveCall } from "./live-actions";

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
};

beforeEach(() => {
  vi.clearAllMocks();
  prisma.contractTemplate.findFirst.mockResolvedValue(null);
  prisma.phoneCall.create.mockResolvedValue({ id: "pc1" });
});

describe("Starting a live call in the desktop app", () => {
  it("marks a lead made from a typed name, so the call can still land on someone on file", async () => {
    leadForCall.mockResolvedValue({ id: "l-typed", fresh: false, fromName: true });

    expect(await startLiveCall(form({ who: "Dana Reyes" }))).toMatchObject({ phoneCallId: "pc1", leadId: "l-typed" });

    expect(leadForCall).toHaveBeenCalledWith("w1", "u1", "new", "Dana Reyes", visibility.where, "");
    expect(prisma.phoneCall.create.mock.calls[0][0].data).toMatchObject({ leadId: "l-typed", status: "recording", extracted: { leadFromName: "l-typed" } });
  });

  it("adds nothing to the workspace's extra minutes: minutes used are counted from the calls", async () => {
    leadForCall.mockResolvedValue({ id: "l1", fresh: false, fromName: false });
    await startLiveCall(form({ leadId: "l1" }));
    expect(prisma.workspace.update).not.toHaveBeenCalled();
  });

  it("leaves a lead picked, found by email, or left to the call unmarked", async () => {
    for (const lead of [
      { id: "l1", fresh: false, fromName: false },
      { id: "l-new", fresh: true, fromName: false },
    ]) {
      vi.clearAllMocks();
      prisma.phoneCall.create.mockResolvedValue({ id: "pc1" });
      leadForCall.mockResolvedValue(lead);
      await startLiveCall(form({ leadId: lead.id }));
      expect(prisma.phoneCall.create.mock.calls[0][0].data).not.toHaveProperty("extracted");
    }
  });
});

describe("Discarding a live call", () => {
  const tokenHash = crypto.createHash("sha256").update("tok").digest("hex");

  beforeEach(() => {
    prisma.phoneCall.findFirst.mockResolvedValue({ id: "pc1", workspaceId: "w1", status: "recording", startedAt: new Date(), transcript: "Hi", leadId: "l1", lead: { name: "Dana" } });
    prisma.localCaptureToken.findFirst.mockResolvedValue({ id: "t1" });
    prisma.phoneCall.updateMany.mockResolvedValue({ count: 1 });
    prisma.deal.findMany.mockResolvedValue([{ id: "d1", contract: { id: "k1" } }, { id: "d2", contract: null }]);
  });

  it("trashes only what never went out, checked again in the write itself", async () => {
    await discardLiveCall("pc1", "tok");

    expect(prisma.localCaptureToken.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { phoneCallId: "pc1", workspaceId: "w1", tokenHash } }));
    const notSent = [{ contract: null }, { contract: { NOT: { sentAt: "went out" } } }];
    expect(prisma.deal.findMany.mock.calls[0][0].where).toMatchObject({ phoneCallId: "pc1", trashedAt: null, OR: notSent });
    // A send that lands between the read and the write keeps its document.
    const trash = prisma.deal.updateMany.mock.calls[0][0];
    expect(trash.where).toEqual({ id: { in: ["d1", "d2"] }, trashedAt: null, OR: notSent });
    expect(trash.data.trashedAt).toBeInstanceOf(Date);
  });

  it("removes the call's own lead: the blank one by name, the typed one by its marker", async () => {
    await discardLiveCall("pc1", "tok");
    expect(prisma.lead.deleteMany.mock.calls[0][0].where).toMatchObject({ id: "l1", name: "New lead from a call", tasks: { none: {} } });

    vi.clearAllMocks();
    prisma.phoneCall.findFirst.mockResolvedValue({ id: "pc1", workspaceId: "w1", status: "recording", startedAt: new Date(), transcript: "Hi", leadId: "l1", extracted: { leadFromName: "l1" }, lead: { name: "Dana" } });
    prisma.localCaptureToken.findFirst.mockResolvedValue({ id: "t1" });
    prisma.phoneCall.updateMany.mockResolvedValue({ count: 1 });
    prisma.deal.findMany.mockResolvedValue([]);
    await discardLiveCall("pc1", "tok");
    const where = prisma.lead.deleteMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ id: "l1", tasks: { none: {} }, callIntents: { none: {} } });
    expect(where).not.toHaveProperty("name");
  });

  it("leaves a call that's already being written up alone", async () => {
    prisma.phoneCall.updateMany.mockResolvedValue({ count: 0 });
    await discardLiveCall("pc1", "tok");
    expect(prisma.deal.updateMany).not.toHaveBeenCalled();
  });
});

describe("What the Recording popover shows of a live call", () => {
  const field = (fieldKey: string, label: string, value: string | null, status = value ? "extracted" : "missing") => ({ fieldKey, label, value, status });

  beforeEach(() => {
    prisma.phoneCall.findFirst.mockResolvedValue({
      id: "pc1",
      workspaceId: "w1",
      status: "recording",
      startedAt: new Date("2026-11-30T10:00:00Z"),
      transcript: "Client: Hi there\nYou: Hello\nClient: Net 45 works",
      leadId: "l1",
      extracted: null,
      lead: { name: "Priya Shah", company: "  Northwind Labs " },
    });
    prisma.contractTemplate.groupBy.mockResolvedValue([{ kind: "proposal", _count: 1 }, { kind: "contract", _count: 2 }]);
  });

  it("names the lead's company and keeps every field it had before", async () => {
    prisma.deal.findMany.mockResolvedValue([]);
    const state = await liveCallState("pc1");
    expect(state).toMatchObject({ status: "recording", leadId: "l1", leadName: "Priya Shah", leadCompany: "Northwind Labs", heard: "Client: Hi there\nYou: Hello\nClient: Net 45 works", words: 9, docs: [], filledFields: [], canMake: { proposal: true, contract: true } });
    // Still only calls on leads this rep can see.
    expect(prisma.phoneCall.findFirst.mock.calls[0][0].where).toEqual({ id: "pc1", workspaceId: "w1", lead: visibility.where });
  });

  it("has no company for a lead without one", async () => {
    prisma.phoneCall.findFirst.mockResolvedValue({ id: "pc1", workspaceId: "w1", status: "recording", startedAt: new Date(), transcript: null, leadId: "l1", extracted: null, lead: { name: "New lead from a call", company: null } });
    prisma.deal.findMany.mockResolvedValue([]);
    expect(await liveCallState("pc1")).toMatchObject({ leadName: null, leadCompany: null, words: 0 });
  });

  it("chips: up to four filled terms of the newest document, in its order, without who the call is with", async () => {
    prisma.deal.findMany.mockResolvedValue([
      { id: "d-old", kind: "proposal", status: "draft", template: { name: "Proposal" }, fields: [field("clientName", "Client", "Priya Shah"), field("fee", "Fee", "$4,000")] },
      {
        id: "d-new",
        kind: "contract",
        status: "draft",
        template: { name: "Order form" },
        fields: [
          field("clientName", "Client", "Priya Shah"),
          field("payment", "Payment", "Net 45"),
          field("seats", "Seats", null),
          field("start", "Start", "  Jan   5 "),
          field("term", "Term", "12 months", "confirmed"),
          field("scope", "Scope", "Onboarding, training and a quarterly review of every team's account setup"),
          field("notes", "Notes", "Fifth filled term"),
        ],
      },
    ]);
    const state = await liveCallState("pc1");
    expect(state?.filledFields).toEqual([
      { label: "Payment", value: "Net 45" },
      { label: "Start", value: "Jan 5" },
      { label: "Term", value: "12 months" },
      { label: "Scope", value: "Onboarding, training and a quarterly re\u2026" },
    ]);
    expect(state?.filledFields[3].value.length).toBeLessThanOrEqual(40);
    expect(state?.docs.map((d) => [d.dealId, d.template, d.filled, d.total, d.missing])).toEqual([
      ["d-old", "Proposal", 2, 2, []],
      ["d-new", "Order form", 6, 7, ["Seats"]],
    ]);
    expect(state?.canMake).toEqual({ proposal: false, contract: false });
    expect(prisma.deal.findMany.mock.calls[0][0].select.fields.select).toMatchObject({ label: true, status: true, value: true });
  });

  it("returns nothing for a call this rep can't see", async () => {
    prisma.phoneCall.findFirst.mockResolvedValue(null);
    expect(await liveCallState("pc1")).toBeNull();
    expect(prisma.deal.findMany).not.toHaveBeenCalled();
  });
});
