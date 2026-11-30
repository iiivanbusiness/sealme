import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { db, logAudit, revalidatePath } = vi.hoisted(() => ({
  db: { workspace: { update: vi.fn() }, upgradeRequest: { updateMany: vi.fn() }, $transaction: vi.fn() },
  logAudit: vi.fn(),
  revalidatePath: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/admin", () => ({ requireAdmin: async () => ({ user: { email: "ivan@sealme.test" } }) }));
vi.mock("@/lib/audit", () => ({ logAudit }));

import { applyPlanChange, dismissUpgradeRequest } from "./actions";

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
};

beforeEach(() => {
  vi.resetAllMocks();
  // The transaction runs on the same mocked client.
  db.$transaction.mockImplementation((run: (tx: typeof db) => unknown) => run(db));
  db.upgradeRequest.updateMany.mockResolvedValue({ count: 1 });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-26T12:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

// The note the /admin form was filled from, bound with the request.
const NOTE = "Pro plan: 1,000 minutes, $89.99/month; Extra minutes: 500, $45.00, this month";
const RESOLVE_R1 = { where: { id: "r1", workspaceId: "w1", status: "pending", note: NOTE }, data: { status: "resolved", resolvedAt: expect.any(Date) } };
const RESOLVE_R1_BY_ID = { where: { id: "r1", status: "pending", note: NOTE }, data: { status: "resolved", resolvedAt: expect.any(Date) } };

describe("Applying a plan on /admin", () => {
  it("sets Pro, leaves the custom minutes alone and resolves the request", async () => {
    await applyPlanChange("w1", "r1", NOTE, form({ plan: "Pro", customMinutes: "300", addMinutes: "0" }));

    expect(db.workspace.update).toHaveBeenCalledWith({ where: { id: "w1" }, data: { plan: "Pro" } });
    expect(db.upgradeRequest.updateMany).toHaveBeenCalledWith(RESOLVE_R1);
    expect(logAudit).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: "w1", action: "admin.plan_changed", metadata: { plan: "Pro", addedMinutes: 0, requestId: "r1" } }));
  });

  it("adds bought minutes to this month on top of what's there", async () => {
    await applyPlanChange("w1", "r1", NOTE, form({ plan: "Starter", customMinutes: "300", addMinutes: "500" }));

    expect(db.workspace.update).toHaveBeenCalledWith({ where: { id: "w1" }, data: { plan: "Starter", bonusMinutes: { increment: 500 } } });
    expect(logAudit.mock.calls[0][0].metadata).toEqual({ plan: "Starter", addedMinutes: 500, requestId: "r1" });
  });

  it("gives a Custom plan its minutes per month", async () => {
    await applyPlanChange("w1", null, null, form({ plan: "Custom", customMinutes: "5000", addMinutes: "" }));

    expect(db.workspace.update).toHaveBeenCalledWith({ where: { id: "w1" }, data: { plan: "Custom", customMinutes: 5000 } });
    expect(db.upgradeRequest.updateMany).not.toHaveBeenCalled();
    expect(logAudit.mock.calls[0][0].metadata).toEqual({ plan: "Custom", customMinutes: 5000, addedMinutes: 0 });
  });

  it("changes nothing for a request that's already been applied, so minutes aren't added twice", async () => {
    db.upgradeRequest.updateMany.mockResolvedValue({ count: 0 });

    await applyPlanChange("w1", "r1", NOTE, form({ plan: "Starter", addMinutes: "500" }));

    expect(db.upgradeRequest.updateMany).toHaveBeenCalledWith(RESOLVE_R1);
    expect(db.workspace.update).not.toHaveBeenCalled();
    expect(logAudit).not.toHaveBeenCalled();
  });

  it("changes nothing when the workspace asked for something else after the form was shown", async () => {
    db.upgradeRequest.updateMany.mockResolvedValue({ count: 0 });

    await applyPlanChange("w1", "r1", "Pro plan: 1,000 minutes, $89.99/month", form({ plan: "Pro", addMinutes: "0" }));

    expect(db.upgradeRequest.updateMany).toHaveBeenCalledWith({
      where: { id: "r1", workspaceId: "w1", status: "pending", note: "Pro plan: 1,000 minutes, $89.99/month" },
      data: { status: "resolved", resolvedAt: expect.any(Date) },
    });
    expect(db.workspace.update).not.toHaveBeenCalled();
    expect(logAudit).not.toHaveBeenCalled();
  });

  it("claims a request with no note by its empty note", async () => {
    await applyPlanChange("w1", "r1", null, form({ plan: "Starter", addMinutes: "0" }));

    expect(db.upgradeRequest.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "r1", workspaceId: "w1", status: "pending", note: null } }));
    expect(db.workspace.update).toHaveBeenCalledWith({ where: { id: "w1" }, data: { plan: "Starter" } });
  });

  it("won't add minutes on the 1st before the monthly reset has surely run, but changes the plan", async () => {
    vi.setSystemTime(new Date("2026-12-01T09:30:00Z"));
    await expect(applyPlanChange("w1", "r1", NOTE, form({ plan: "Starter", addMinutes: "500" }))).rejects.toThrow("10:00 UTC");
    expect(db.workspace.update).not.toHaveBeenCalled();
    expect(db.upgradeRequest.updateMany).not.toHaveBeenCalled();

    await applyPlanChange("w1", "r1", NOTE, form({ plan: "Pro", addMinutes: "0" }));
    expect(db.workspace.update).toHaveBeenCalledWith({ where: { id: "w1" }, data: { plan: "Pro" } });

    vi.setSystemTime(new Date("2026-12-01T10:00:00Z"));
    await applyPlanChange("w1", "r2", NOTE, form({ plan: "Starter", addMinutes: "500" }));
    expect(db.workspace.update).toHaveBeenLastCalledWith({ where: { id: "w1" }, data: { plan: "Starter", bonusMinutes: { increment: 500 } } });
  });

  it("turns down an unknown plan, a Custom plan with no minutes, or minutes that aren't whole", async () => {
    await expect(applyPlanChange("w1", "r1", NOTE, form({ plan: "Growth", addMinutes: "0" }))).rejects.toThrow();
    await expect(applyPlanChange("w1", "r1", NOTE, form({ plan: "Custom", customMinutes: "0", addMinutes: "0" }))).rejects.toThrow();
    await expect(applyPlanChange("w1", "r1", NOTE, form({ plan: "Pro", addMinutes: "-5" }))).rejects.toThrow();
    await expect(applyPlanChange("w1", "r1", NOTE, form({ plan: "Pro", addMinutes: "2.5" }))).rejects.toThrow();
    expect(db.workspace.update).not.toHaveBeenCalled();
    expect(db.upgradeRequest.updateMany).not.toHaveBeenCalled();
  });
});

describe("Dismissing a request on /admin", () => {
  it("resolves the request the card showed", async () => {
    await dismissUpgradeRequest("r1", NOTE);

    expect(db.upgradeRequest.updateMany).toHaveBeenCalledWith(RESOLVE_R1_BY_ID);
    expect(revalidatePath).toHaveBeenCalledWith("/admin");
  });

  it("leaves a request the workspace added to after the card was shown, and shows it again", async () => {
    db.upgradeRequest.updateMany.mockResolvedValue({ count: 0 });

    await dismissUpgradeRequest("r1", "Pro plan: 1,000 minutes, $89.99/month");

    expect(db.upgradeRequest.updateMany).toHaveBeenCalledWith({
      where: { id: "r1", status: "pending", note: "Pro plan: 1,000 minutes, $89.99/month" },
      data: { status: "resolved", resolvedAt: expect.any(Date) },
    });
    expect(revalidatePath).toHaveBeenCalledWith("/admin");
  });

  it("dismisses a request with no note by its empty note", async () => {
    await dismissUpgradeRequest("r1", null);

    expect(db.upgradeRequest.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "r1", status: "pending", note: null } }));
  });
});
