import { beforeEach, describe, expect, it, vi } from "vitest";

const { prisma, createNotification } = vi.hoisted(() => ({
  prisma: { user: { findUnique: vi.fn() } },
  createNotification: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma }));
vi.mock("@/lib/notifications", () => ({ createNotification }));

import { notifyTasksAssigned } from "./task-notify";

// Thursday, Nov 12, 2026: 14:00 in New York.
const base = { workspaceId: "w1", assigneeId: "u2", actorName: "Ana", count: 1, type: "sales_call", dueDate: new Date("2026-11-12T00:00:00Z"), dueTime: "14:00" as string | null, timezone: "America/New_York", lead: { id: "l1", name: "Dana Lee" } };
const body = () => createNotification.mock.calls[0][0].body as string;

describe("notifyTasksAssigned", () => {
  beforeEach(() => vi.clearAllMocks());

  it("gives the time on the assignee's clock when their timezone is known", async () => {
    prisma.user.findUnique.mockResolvedValue({ timezone: "America/Los_Angeles" });
    await notifyTasksAssigned(base);
    expect(body()).toBe("Ana gave you a sales call for Thu, Nov 12 · 11:00.");
    expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { id: "u2" }, select: { timezone: true } });
  });

  it("names the zone when the assignee's timezone isn't known", async () => {
    prisma.user.findUnique.mockResolvedValue({ timezone: null });
    await notifyTasksAssigned(base);
    expect(body()).toBe("Ana gave you a sales call for Thu, Nov 12 · 14:00 EST.");
  });

  it("still goes out when the lookup fails", async () => {
    prisma.user.findUnique.mockRejectedValue(new Error("db down"));
    await notifyTasksAssigned(base);
    expect(body()).toBe("Ana gave you a sales call for Thu, Nov 12 · 14:00 EST.");
  });

  it("gives just the day for a task with no time, without looking anyone up", async () => {
    await notifyTasksAssigned({ ...base, dueTime: null, count: 3, type: "cold_call", lead: undefined });
    expect(body()).toBe("Ana gave you 3 cold calls for Thu, Nov 12.");
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });
});
