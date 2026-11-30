import { beforeEach, describe, expect, it, vi } from "vitest";

const { db, permissions, email, usage, rateLimit, workspace } = vi.hoisted(() => ({
  db: { upgradeRequest: { findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn() } },
  permissions: { requirePermission: vi.fn() },
  email: { sendPlanRequestEmail: vi.fn() },
  usage: { minutesUsedThisMonth: vi.fn() },
  rateLimit: { checkRateLimit: vi.fn() },
  workspace: { id: "w1", name: "Acme Sales", plan: "Growth", customMinutes: 15, bonusMinutes: 0 },
}));

// Like Next's own redirect: it ends the action there.
class Redirected extends Error {
  constructor(public url: string) {
    super(`redirect ${url}`);
  }
}
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Redirected(url);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/workspace", () => ({ requireWorkspace: async () => workspace }));
vi.mock("@/lib/permissions", () => ({ ...permissions, canActOnRole: vi.fn(), ROLE_ESCALATION_ERROR: "" }));
vi.mock("@/lib/sender-domain", () => ({}));
vi.mock("@/lib/email", () => ({ ...email, sendTeammateInviteEmail: vi.fn(), sendVerificationEmail: vi.fn() }));
vi.mock("@/lib/rate-limit", () => rateLimit);
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/domain-verification", () => ({}));
vi.mock("@/lib/plan-usage", () => usage);

import { requestPlanChange } from "./actions";

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
};

async function redirectOf(promise: Promise<unknown>): Promise<string> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  if (!(err instanceof Redirected)) throw err ?? new Error("No redirect");
  return err.url;
}

beforeEach(() => {
  vi.resetAllMocks();
  permissions.requirePermission.mockResolvedValue({ id: "u1", name: "Dana Reyes", email: "dana@acme.test" });
  db.upgradeRequest.findFirst.mockResolvedValue(null);
  db.upgradeRequest.updateMany.mockResolvedValue({ count: 1 });
  usage.minutesUsedThisMonth.mockResolvedValue(212);
  email.sendPlanRequestEmail.mockResolvedValue(undefined);
  rateLimit.checkRateLimit.mockResolvedValue(true);
});

describe("Asking for a plan", () => {
  it("files a request for the admin and emails them, then says it was sent", async () => {
    expect(await redirectOf(requestPlanChange(form({ kind: "Pro" })))).toBe("/settings?plan_requested=1#plan");

    expect(permissions.requirePermission).toHaveBeenCalledWith("canManageWorkspace");
    expect(db.upgradeRequest.create).toHaveBeenCalledWith({ data: { workspaceId: "w1", note: "Pro plan: 1,000 minutes, $89.99/month" } });
    expect(email.sendPlanRequestEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceName: "Acme Sales",
        requesterName: "Dana Reyes",
        requesterEmail: "dana@acme.test",
        request: "Pro plan: 1,000 minutes, $89.99/month",
        plan: "Free",
        minutesUsed: 212,
        allowance: 300,
      }),
    );
  });

  it("asks for extra minutes with their price", async () => {
    await redirectOf(requestPlanChange(form({ kind: "minutes", minutes: "500" })));
    expect(db.upgradeRequest.create).toHaveBeenCalledWith({ data: { workspaceId: "w1", note: "Extra minutes: 500, $45.00, this month" } });
  });

  it("replaces what a request still waiting asks for, instead of piling up a second one", async () => {
    db.upgradeRequest.findFirst.mockResolvedValue({ id: "r1", note: "Pro plan: 1,000 minutes, $89.99/month" });

    await redirectOf(requestPlanChange(form({ kind: "Starter" })));

    expect(db.upgradeRequest.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { workspaceId: "w1", status: "pending" }, orderBy: { createdAt: "desc" } }));
    expect(db.upgradeRequest.updateMany).toHaveBeenCalledWith({
      where: { id: "r1", status: "pending", note: "Pro plan: 1,000 minutes, $89.99/month" },
      data: { note: "Starter plan: 300 minutes, $27.99/month" },
    });
    expect(db.upgradeRequest.create).not.toHaveBeenCalled();
  });

  it("keeps a plan that's still waiting when extra minutes are asked for, and emails the whole request", async () => {
    db.upgradeRequest.findFirst.mockResolvedValue({ id: "r1", note: "Pro plan: 1,000 minutes, $89.99/month" });
    const both = "Pro plan: 1,000 minutes, $89.99/month; Extra minutes: 200, $18.00, this month";

    expect(await redirectOf(requestPlanChange(form({ kind: "minutes", minutes: "200" })))).toBe("/settings?plan_requested=1#plan");

    expect(db.upgradeRequest.updateMany).toHaveBeenCalledWith({ where: { id: "r1", status: "pending", note: "Pro plan: 1,000 minutes, $89.99/month" }, data: { note: both } });
    expect(db.upgradeRequest.create).not.toHaveBeenCalled();
    expect(email.sendPlanRequestEmail).toHaveBeenCalledWith(expect.objectContaining({ request: both }));
  });

  it("starts a new request with just what was asked now when the admin resolved the old one meanwhile", async () => {
    // Read while pending, resolved before the save, then nothing pending.
    db.upgradeRequest.findFirst.mockResolvedValueOnce({ id: "r1", note: "Pro plan: 1,000 minutes, $89.99/month" });
    db.upgradeRequest.updateMany.mockResolvedValue({ count: 0 });

    await redirectOf(requestPlanChange(form({ kind: "minutes", minutes: "200" })));

    expect(db.upgradeRequest.updateMany).toHaveBeenCalledTimes(1);
    expect(db.upgradeRequest.create).toHaveBeenCalledWith({ data: { workspaceId: "w1", note: "Extra minutes: 200, $18.00, this month" } });
    expect(email.sendPlanRequestEmail).toHaveBeenCalledWith(expect.objectContaining({ request: "Extra minutes: 200, $18.00, this month" }));
  });

  it("merges into what someone else in the workspace saved a moment before, instead of overwriting it", async () => {
    const theirs = "Pro plan: 1,000 minutes, $89.99/month; Extra minutes: 200, $18.00, this month";
    db.upgradeRequest.findFirst
      .mockResolvedValueOnce({ id: "r1", note: "Pro plan: 1,000 minutes, $89.99/month" })
      .mockResolvedValueOnce({ id: "r1", note: theirs });
    db.upgradeRequest.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
    const both = "Starter plan: 300 minutes, $27.99/month; Extra minutes: 200, $18.00, this month";

    await redirectOf(requestPlanChange(form({ kind: "Starter" })));

    expect(db.upgradeRequest.updateMany).toHaveBeenLastCalledWith({ where: { id: "r1", status: "pending", note: theirs }, data: { note: both } });
    expect(db.upgradeRequest.create).not.toHaveBeenCalled();
    expect(email.sendPlanRequestEmail).toHaveBeenCalledWith(expect.objectContaining({ request: both }));
  });

  it("files the ask on its own rather than dropping it when the request keeps changing under it", async () => {
    db.upgradeRequest.findFirst.mockResolvedValue({ id: "r1", note: "Pro plan: 1,000 minutes, $89.99/month" });
    db.upgradeRequest.updateMany.mockResolvedValue({ count: 0 });

    await redirectOf(requestPlanChange(form({ kind: "minutes", minutes: "200" })));

    expect(db.upgradeRequest.updateMany).toHaveBeenCalledTimes(3);
    expect(db.upgradeRequest.create).toHaveBeenCalledWith({ data: { workspaceId: "w1", note: "Extra minutes: 200, $18.00, this month" } });
  });

  it("keeps the request when the email doesn't go out", async () => {
    email.sendPlanRequestEmail.mockRejectedValue(new Error("Resend is down"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(await redirectOf(requestPlanChange(form({ kind: "Pro" })))).toBe("/settings?plan_requested=1#plan");

    expect(db.upgradeRequest.create).toHaveBeenCalled();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it("saves the request but doesn't email again once a workspace has asked a few times this hour", async () => {
    rateLimit.checkRateLimit.mockResolvedValue(false);

    expect(await redirectOf(requestPlanChange(form({ kind: "Pro" })))).toBe("/settings?plan_requested=1#plan");

    expect(rateLimit.checkRateLimit).toHaveBeenCalledWith("plan-request:w1", 5, 60 * 60 * 1000);
    expect(db.upgradeRequest.create).toHaveBeenCalled();
    expect(email.sendPlanRequestEmail).not.toHaveBeenCalled();
  });

  it("still emails when the minutes can't be counted, without the number", async () => {
    usage.minutesUsedThisMonth.mockRejectedValue(new Error("Neon timed out"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(await redirectOf(requestPlanChange(form({ kind: "Pro" })))).toBe("/settings?plan_requested=1#plan");

    expect(email.sendPlanRequestEmail).toHaveBeenCalledWith(expect.objectContaining({ minutesUsed: null, allowance: 300 }));
    log.mockRestore();
  });

  it("turns down minutes out of range, saving and sending nothing", async () => {
    for (const minutes of ["10", "100001", "2.5", "lots"]) {
      const url = await redirectOf(requestPlanChange(form({ kind: "minutes", minutes })));
      expect(url).toMatch(/^\/settings\?plan_error=.+#plan$/);
    }
    expect(await redirectOf(requestPlanChange(form({ kind: "Enterprise" })))).toMatch(/^\/settings\?plan_error=/);
    expect(db.upgradeRequest.create).not.toHaveBeenCalled();
    expect(db.upgradeRequest.updateMany).not.toHaveBeenCalled();
    expect(email.sendPlanRequestEmail).not.toHaveBeenCalled();
  });

  it("is only for people who can manage the workspace", async () => {
    permissions.requirePermission.mockRejectedValue(new Error("You don't have permission to do that"));
    await expect(requestPlanChange(form({ kind: "Pro" }))).rejects.toThrow("permission");
    expect(db.upgradeRequest.create).not.toHaveBeenCalled();
    expect(email.sendPlanRequestEmail).not.toHaveBeenCalled();
  });
});
