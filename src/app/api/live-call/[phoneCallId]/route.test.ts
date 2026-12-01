import { beforeEach, describe, expect, it, vi } from "vitest";

const { prisma, auth, currentUserWithRole, reportError } = vi.hoisted(() => ({
  prisma: {
    phoneCall: { findFirst: vi.fn() },
    deal: { findMany: vi.fn() },
    contractTemplate: { groupBy: vi.fn() },
  },
  auth: vi.fn(),
  currentUserWithRole: vi.fn(),
  reportError: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma }));
vi.mock("@/lib/auth", () => ({ auth }));
vi.mock("@/lib/permissions", () => ({ currentUserWithRole }));
vi.mock("@/lib/error-report", () => ({ reportError }));
vi.mock("@/lib/cold-call", () => ({ NEW_LEAD_NAME: "New lead from a call" }));

import { GET } from "./route";

const rep = { id: "u1", workspaceId: "w1", role: { canViewAllDeals: false } };
const call = {
  id: "pc1",
  workspaceId: "w1",
  status: "recording",
  startedAt: new Date("2026-11-30T10:00:00Z"),
  transcript: "Client: Net 45 works",
  leadId: "l1",
  lead: { name: "Priya Shah", company: "Northwind Labs" },
};

const check = (id = "pc1") => GET(new Request(`https://app.test/api/live-call/${id}`), { params: Promise.resolve({ phoneCallId: id }) });

beforeEach(() => {
  vi.clearAllMocks();
  auth.mockResolvedValue({ user: { workspaceId: "w1", email: "rep@agency.test" } });
  currentUserWithRole.mockResolvedValue(rep);
  prisma.phoneCall.findFirst.mockResolvedValue(call);
  prisma.deal.findMany.mockResolvedValue([]);
  prisma.contractTemplate.groupBy.mockResolvedValue([{ kind: "proposal", _count: 1 }]);
});

describe("GET /api/live-call/[phoneCallId], the Recording pill's poll", () => {
  it("answers with what SealMe has of the call, never cached", async () => {
    const res = await check();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toMatchObject({ status: "recording", leadId: "l1", leadName: "Priya Shah", leadCompany: "Northwind Labs", startedAt: "2026-11-30T10:00:00.000Z", docs: [], canMake: { proposal: true, contract: false } });
  });

  it("only looks at calls in the rep's workspace, on leads the rep can see", async () => {
    await check();
    expect(prisma.phoneCall.findFirst.mock.calls[0][0].where).toEqual({ id: "pc1", workspaceId: "w1", lead: { OR: [{ ownerId: "u1" }, { tasks: { some: { assigneeId: "u1" } } }] } });
  });

  it("lets a rep who sees every deal check any call in the workspace", async () => {
    currentUserWithRole.mockResolvedValue({ ...rep, role: { canViewAllDeals: true } });
    await check();
    expect(prisma.phoneCall.findFirst.mock.calls[0][0].where).toEqual({ id: "pc1", workspaceId: "w1", lead: {} });
  });

  it("is a 404 for a call the rep can't see (or that isn't there)", async () => {
    prisma.phoneCall.findFirst.mockResolvedValue(null);
    const res = await check();
    expect(res.status).toBe(404);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(prisma.deal.findMany).not.toHaveBeenCalled();
  });

  it("is a 401 without a session, or for a user outside the session's workspace", async () => {
    auth.mockResolvedValue(null);
    expect((await check()).status).toBe(401);

    auth.mockResolvedValue({ user: { workspaceId: "w1", email: "rep@agency.test" } });
    currentUserWithRole.mockResolvedValue({ ...rep, workspaceId: "w2" });
    expect((await check()).status).toBe(401);

    currentUserWithRole.mockRejectedValue(new Error("Not signed in"));
    expect((await check()).status).toBe(401);
    expect(prisma.phoneCall.findFirst).not.toHaveBeenCalled();
  });

  it("reports a failed read and says so, so the client waits for the next check", async () => {
    prisma.deal.findMany.mockRejectedValue(new Error("db down"));
    const res = await check();
    expect(res.status).toBe(500);
    expect(reportError).toHaveBeenCalledWith(expect.any(Error), "Live call state", { workspaceId: "w1", phoneCallId: "pc1" });
  });
});
