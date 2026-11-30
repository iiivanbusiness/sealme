import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { prisma, email } = vi.hoisted(() => ({
  prisma: { user: { findMany: vi.fn(), update: vi.fn() }, task: { findMany: vi.fn() } },
  email: { sendTaskDigestEmail: vi.fn(), taskDigestEmail: vi.fn((o: unknown) => o) },
}));
vi.mock("@/lib/db", () => ({ prisma }));
vi.mock("@/lib/email", () => email);
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

import { runTaskDigest } from "./task-digest";

const day = (d: string) => new Date(`${d}T00:00:00Z`);
const task = (o: Record<string, unknown>) => ({ type: "cold_call", dueDate: day("2026-11-14"), dueTime: null, timezone: "UTC", priority: "normal", lead: { name: "Dana Lee", company: null }, ...o });

describe("the morning task email", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // The cron at 09:00 UTC: 01:00 on Saturday the 14th in Los Angeles.
    vi.setSystemTime(new Date("2026-11-14T09:00:00Z"));
    vi.clearAllMocks();
    prisma.user.findMany.mockResolvedValue([{ id: "u1", name: "Bo Diaz", email: "bo@example.com", timezone: "America/Los_Angeles", taskDigestSentOn: null, assignedTasks: [] }]);
  });
  afterEach(() => vi.useRealTimers());

  it("lists days and times on the recipient's clock", async () => {
    prisma.task.findMany.mockResolvedValue([
      // 14:00 in New York is 11:00 in Los Angeles.
      task({ type: "sales_call", dueTime: "14:00", timezone: "America/New_York" }),
      // 01:00 on the 15th in Tokyo is 08:00 on the 14th in Los Angeles.
      task({ type: "follow_up", dueDate: day("2026-11-15"), dueTime: "01:00", timezone: "Asia/Tokyo", lead: { name: "Kim Park", company: null } }),
      // 01:00 on the 14th in Tokyo was the 13th in Los Angeles.
      task({ dueTime: "01:00", timezone: "Asia/Tokyo", lead: { name: "Sam Ortiz", company: null } }),
      // Tomorrow for them: no time, and 23:00 in New York on the 15th.
      task({ dueDate: day("2026-11-15") }),
      task({ dueDate: day("2026-11-15"), dueTime: "23:00", timezone: "America/New_York" }),
    ]);
    expect(await runTaskDigest()).toEqual({ checked: 1, sent: 1 });

    const sent = email.taskDigestEmail.mock.calls[0][0] as { summary: string; overdueCount: number; items: { leadName: string; when: string }[] };
    expect(sent.items.map((i) => [i.leadName, i.when])).toEqual([
      ["Sam Ortiz", "Overdue since Nov 13"],
      ["Kim Park", "08:00"],
      ["Dana Lee", "11:00"],
    ]);
    expect(sent.overdueCount).toBe(1);
    expect(sent.summary).toBe("1 follow-up, 1 sales call");
    expect(prisma.task.findMany.mock.calls[0][0].where).toEqual({
      assigneeId: "u1",
      status: "open",
      OR: [
        { dueTime: null, dueDate: { lt: day("2026-11-15") } },
        { dueTime: { not: null }, dueDate: { lt: day("2026-11-17") } },
      ],
    });
    expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: "u1" }, data: { taskDigestSentOn: "2026-11-14" } });
  });

  it("sends nothing when everything falls on another day for them", async () => {
    prisma.task.findMany.mockResolvedValue([task({ dueDate: day("2026-11-15"), dueTime: "23:00", timezone: "America/New_York" })]);
    expect(await runTaskDigest()).toEqual({ checked: 1, sent: 0 });
    expect(email.sendTaskDigestEmail).not.toHaveBeenCalled();
  });
});
