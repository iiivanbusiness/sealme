import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { db, reportError } = vi.hoisted(() => ({
  db: {
    contract: { findMany: vi.fn(), update: vi.fn() },
    reviewStep: { findMany: vi.fn(), update: vi.fn() },
    workspace: { findMany: vi.fn(), updateMany: vi.fn() },
    webhookDelivery: { deleteMany: vi.fn() },
  },
  reportError: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/error-report", () => ({ reportError }));
vi.mock("@/lib/email", () => ({ sendAdminAlertEmail: vi.fn(), sendRenewalReminderEmail: vi.fn(), sendReviewOverdueEmail: vi.fn() }));
vi.mock("@/lib/call-inbox", () => ({ discardStaleCalls: vi.fn(async () => 0), fillTelnyxCosts: vi.fn(async () => 0) }));
vi.mock("@/lib/live-call", () => ({ finishAbandonedLiveCalls: vi.fn(async () => 0) }));
vi.mock("@/lib/docusign-sync", () => ({ syncPendingDocusignContracts: vi.fn(async () => 0) }));
vi.mock("@/lib/docusign", () => ({ keepDocusignConnectionsAlive: vi.fn(async () => 0) }));
vi.mock("@/lib/notifications", () => ({ createNotification: vi.fn() }));
vi.mock("@/lib/stale-deals", () => ({ runStaleDealsDigest: vi.fn(async () => ({ checked: 0, sent: 0 })) }));
vi.mock("@/lib/task-digest", () => ({ runTaskDigest: vi.fn(async () => ({ checked: 0, sent: 0 })) }));
vi.mock("@/lib/crm-lead-autosync", () => ({ syncCrmLeadsIfDue: vi.fn() }));
vi.mock("@/lib/rate-limit-cleanup", () => ({ cleanupRateLimitHits: vi.fn(async () => ({ deleted: 0 })) }));
vi.mock("@/lib/webhooks", () => ({ retryDueWebhookDeliveries: vi.fn(async () => ({ attempted: 0 })) }));
vi.mock("@/lib/contract-snapshot", () => ({ parseContractSnapshot: vi.fn(() => null) }));

import { GET } from "./route";

const cron = () => new Request("https://app.test/api/cron/renewals", { headers: { authorization: "Bearer secret" } });

describe("The monthly usage reset", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("CRON_SECRET", "secret");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.contract.findMany.mockResolvedValue([]);
    db.reviewStep.findMany.mockResolvedValue([]);
    db.workspace.findMany.mockResolvedValue([]);
    db.workspace.updateMany.mockResolvedValue({ count: 3 });
    db.webhookDelivery.deleteMany.mockResolvedValue({ count: 0 });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("zeroes added minutes and the AI chat allowance on the 1st, before anything else runs", async () => {
    vi.setSystemTime(new Date("2026-12-01T09:40:00Z"));

    const res = await GET(cron());

    expect((await res.json()).monthlyReset).toEqual({ workspaces: 3 });
    expect(db.workspace.updateMany).toHaveBeenCalledWith({ data: { bonusMinutes: 0, aiChatMessagesUsedThisMonth: 0 } });
    // A slow step ahead of it could push it past 10:00 UTC, when an admin
    // may already be adding minutes for the new month.
    const resetAt = db.workspace.updateMany.mock.invocationCallOrder[0];
    for (const work of [db.contract.findMany, db.reviewStep.findMany, db.workspace.findMany, db.webhookDelivery.deleteMany]) {
      expect(work.mock.invocationCallOrder[0]).toBeGreaterThan(resetAt);
    }
  });

  it("is done even when the job crashes right after it", async () => {
    vi.setSystemTime(new Date("2026-12-01T09:05:00Z"));
    db.contract.findMany.mockRejectedValue(new Error("connection reset"));

    const res = await GET(cron());

    expect(res.status).toBe(500);
    expect(db.workspace.updateMany).toHaveBeenCalledTimes(1);
  });

  it("is reported when it fails, and the rest of the job still runs", async () => {
    vi.setSystemTime(new Date("2026-12-01T09:05:00Z"));
    const err = new Error("timeout");
    db.workspace.updateMany.mockRejectedValue(err);

    const res = await GET(cron());

    expect(res.status).toBe(200);
    expect((await res.json()).monthlyReset).toEqual({ workspaces: 0 });
    expect(reportError).toHaveBeenCalledWith(err, "Monthly usage reset");
    expect(db.contract.findMany).toHaveBeenCalled();
  });

  it("leaves every other day of the month alone", async () => {
    vi.setSystemTime(new Date("2026-12-02T09:05:00Z"));

    const res = await GET(cron());

    expect((await res.json()).monthlyReset).toEqual({ workspaces: 0 });
    expect(db.workspace.updateMany).not.toHaveBeenCalled();
  });

  it("turns away a call without the cron secret", async () => {
    vi.setSystemTime(new Date("2026-12-01T09:05:00Z"));

    const res = await GET(new Request("https://app.test/api/cron/renewals"));

    expect(res.status).toBe(401);
    expect(db.workspace.updateMany).not.toHaveBeenCalled();
  });
});
