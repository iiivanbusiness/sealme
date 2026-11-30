import crypto from "crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { prisma, visibility, leadForCall } = vi.hoisted(() => ({
  prisma: {
    contractTemplate: { findFirst: vi.fn() },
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

import { discardLiveCall, startLiveCall } from "./live-actions";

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
