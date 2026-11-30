import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { prisma, notifyTasksMoved } = vi.hoisted(() => ({
  prisma: {
    user: { findFirst: vi.fn() },
    task: { findMany: vi.fn(), updateMany: vi.fn() },
    lead: { findMany: vi.fn(), updateMany: vi.fn() },
    $transaction: vi.fn(async (ops: unknown[]) => Promise.all(ops)),
  },
  notifyTasksMoved: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/prospecting", () => ({ requireProspecting: async () => ({ id: "w1" }) }));
vi.mock("@/lib/lead-visibility", () => ({ leadAccess: async () => ({ canAssign: true, canViewAll: true, userId: "u1", where: {} }) }));
vi.mock("@/lib/permissions", () => ({ currentUserWithRole: async () => ({ id: "u1", name: "Ana" }) }));
vi.mock("@/lib/task-notify", () => ({ notifyTasksMoved }));
vi.mock("@/lib/webhook-events", () => ({ dispatchLeadsUpdated: vi.fn() }));
// The manager is in Belgrade; everything else about days and clocks is real.
vi.mock("@/lib/viewer-time", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/viewer-time")>()), cookieTimeZone: async () => "Europe/Belgrade" }));

import { moveTasks } from "./actions";

const task = (id: string, dueDate: string, dueTime: string | null = null, timezone = "Europe/Belgrade") => ({ id, leadId: null, dueDate: new Date(`${dueDate}T00:00:00Z`), dueTime, timezone });

describe("Moving someone's due tasks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // 11:00 on Saturday, November 21 in Belgrade.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-21T10:00:00Z"));
    prisma.user.findFirst.mockImplementation(async ({ where }: { where: { id: string } }) => ({ id: where.id, name: where.id === "u2" ? "Marko" : "Jelena" }));
    prisma.task.updateMany.mockResolvedValue({ count: 0 });
  });
  afterEach(() => vi.useRealTimers());

  it("takes what's overdue or due today on the manager's clock", async () => {
    prisma.task.findMany.mockResolvedValue([
      task("late", "2026-11-19"),
      task("today", "2026-11-21"),
      // 23:30 in Los Angeles is tomorrow morning in Belgrade.
      task("la-evening", "2026-11-21", "23:30", "America/Los_Angeles"),
      // 01:00 tomorrow in Tokyo is this afternoon in Belgrade.
      task("tokyo-night", "2026-11-22", "01:00", "Asia/Tokyo"),
    ]);
    expect(await moveTasks({ fromUserId: "u2", toUserId: "u3", scope: "due", makeOwner: false })).toEqual({ moved: 3 });
    expect(prisma.task.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["late", "today", "tokyo-night"] } }, data: { assigneeId: "u3" } });
    // Timed tasks are read two days wider, so one from tomorrow can land today.
    expect(prisma.task.findMany.mock.calls[0][0].where.OR).toEqual([
      { dueTime: null, dueDate: { lt: new Date("2026-11-22T00:00:00Z") } },
      { dueTime: { not: null }, dueDate: { lt: new Date("2026-11-24T00:00:00Z") } },
    ]);
  });

  it("takes everything for scope all", async () => {
    prisma.task.findMany.mockResolvedValue([task("late", "2026-11-19"), task("later", "2026-12-01", "23:30", "America/Los_Angeles")]);
    expect(await moveTasks({ fromUserId: "u2", toUserId: "u3", scope: "all", makeOwner: false })).toEqual({ moved: 2 });
    expect(prisma.task.findMany.mock.calls[0][0].where).not.toHaveProperty("OR");
  });

  it("moves nothing when nothing is due yet", async () => {
    prisma.task.findMany.mockResolvedValue([task("la-evening", "2026-11-21", "23:30", "America/Los_Angeles")]);
    expect(await moveTasks({ fromUserId: "u2", toUserId: "u3", scope: "due", makeOwner: false })).toEqual({ moved: 0 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
