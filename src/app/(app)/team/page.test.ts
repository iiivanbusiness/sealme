import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Group = { assigneeId: string | null; dueDate: Date; dueTime: string | null; timezone: string; _count: { _all: number } };
const { prisma, TeamTable, db } = vi.hoisted(() => {
  const db = { open: [] as { assigneeId: string | null; _count: { _all: number } }[], due: [] as Group[] };
  return {
    db,
    TeamTable: vi.fn(() => null),
    prisma: {
      user: { findMany: vi.fn(async () => [{ id: "u2", name: "Marko", deactivatedAt: null, role: { name: "Rep" } }]) },
      // The open count, the per-day groups for overdue and due, and done.
      task: { groupBy: vi.fn(async ({ by, where }: { by: string[]; where: { status: string } }) => (by.includes("dueDate") ? db.due : where.status === "open" ? db.open : [])) },
      phoneCall: { groupBy: vi.fn(async () => []) },
      lead: { groupBy: vi.fn(async () => []) },
    },
  };
});
vi.mock("@/lib/db", () => ({ prisma }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/link", () => ({ default: () => null }));
vi.mock("@/components/TeamTable", () => ({ default: TeamTable }));
vi.mock("./actions", () => ({ moveTasks: vi.fn() }));
vi.mock("@/lib/prospecting", () => ({ requireProspecting: async () => ({ id: "w1" }) }));
vi.mock("@/lib/lead-visibility", () => ({ leadAccess: async () => ({ canAssign: true }) }));
// The manager is in Belgrade; everything else about days and clocks is real.
vi.mock("@/lib/viewer-time", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/viewer-time")>()), cookieTimeZone: async () => "Europe/Belgrade" }));

import TeamPage from "./page";

type Row = { id: string; open: number; overdue: number; due: number };
// The rows the page hands the table.
async function rows(): Promise<Row[]> {
  const page = (await TeamPage({ searchParams: Promise.resolve({}) })) as { props: { children: { type: unknown; props: { rows?: Row[] } }[] } };
  return page.props.children.find((c) => c?.type === TeamTable)!.props.rows!;
}
const group = (assigneeId: string | null, dueDate: string, dueTime: string | null, timezone: string, n: number): Group => ({ assigneeId, dueDate: new Date(`${dueDate}T00:00:00Z`), dueTime, timezone, _count: { _all: n } });

describe("The Team page's overdue and due counts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // 11:00 on Saturday, November 21 in Belgrade.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-21T10:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("counts each task on the day it falls on for the viewer", async () => {
    db.open = [{ assigneeId: "u2", _count: { _all: 9 } }];
    db.due = [
      group("u2", "2026-11-19", null, "UTC", 2),
      group("u2", "2026-11-21", null, "UTC", 1),
      // 23:30 tonight in Los Angeles is tomorrow morning in Belgrade: not due yet.
      group("u2", "2026-11-21", "23:30", "America/Los_Angeles", 3),
      // 01:00 tomorrow in Tokyo is this afternoon in Belgrade: due today.
      group("u2", "2026-11-22", "01:00", "Asia/Tokyo", 1),
      // 23:30 on the 20th in Belgrade's own zone was yesterday: overdue.
      group("u2", "2026-11-20", "23:30", "Europe/Belgrade", 1),
    ];
    expect(await rows()).toEqual([expect.objectContaining({ id: "u2", open: 9, overdue: 3, due: 5 })]);
    // Timed tasks are read two days wider, so one from tomorrow can land today.
    const dueQuery = prisma.task.groupBy.mock.calls.map((c) => c[0]).find((q) => q.by.includes("dueDate"))!;
    expect(dueQuery.where).toMatchObject({
      OR: [
        { dueTime: null, dueDate: { lt: new Date("2026-11-22T00:00:00Z") } },
        { dueTime: { not: null }, dueDate: { lt: new Date("2026-11-24T00:00:00Z") } },
      ],
    });
  });

  it("puts tasks whose assignee was removed on the Unassigned row", async () => {
    db.open = [{ assigneeId: null, _count: { _all: 2 } }];
    db.due = [group(null, "2026-11-18", null, "UTC", 2)];
    expect((await rows()).find((r) => r.id === "unassigned")).toMatchObject({ open: 2, overdue: 2, due: 2 });
  });
});
