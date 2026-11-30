import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A tiny in-memory workspace: the to-dos, meetings and people todaySection
// asks the database for, filtered the way its queries say.
type Task = { id: string; assigneeId: string; type: string; status: string; dueDate: Date; dueTime: string | null; timezone: string; lead: { id: string; name: string; email: string | null; phone?: string | null } | null };
type Range = Date | { lt?: Date; gte?: Date } | undefined;
type Where = { assigneeId?: string; status?: string | { in: string[] }; type?: string; dueDate?: Range; dueTime?: null | { not: null }; OR?: Where[] };
const { prisma, db } = vi.hoisted(() => {
  const db = {
    members: [] as { id: string; name: string }[],
    tasks: [] as Task[],
    events: [] as { id: string; title: string; clientName: string | null; attendeeEmail: string | null; startTime: Date; durationMinutes: number }[],
  };
  const inRange = (v: Date, r: Range) =>
    !r || (r instanceof Date ? v.getTime() === r.getTime() : (!r.gte || v >= r.gte) && (!r.lt || v < r.lt));
  const matches = (t: Task, w: Where): boolean =>
    (!w.assigneeId || t.assigneeId === w.assigneeId) &&
    (!w.status || (typeof w.status === "string" ? t.status === w.status : w.status.in.includes(t.status))) &&
    (!w.type || t.type === w.type) &&
    inRange(t.dueDate, w.dueDate) &&
    (w.dueTime === undefined || (w.dueTime === null ? t.dueTime === null : t.dueTime !== null)) &&
    (!w.OR || w.OR.some((o) => matches(t, o)));
  const full = (t: Task) => ({ ...t, priority: "normal", note: null, completedAt: null, createdAt: new Date("2026-11-01T00:00:00Z"), assignee: { id: t.assigneeId, name: "X" }, createdBy: null, lead: t.lead && { company: null, campaign: null, phone: null, ...t.lead } });
  return {
    db,
    prisma: {
      user: { findMany: vi.fn(async () => db.members) },
      lead: { count: vi.fn(async () => 0) },
      phoneCall: { findMany: vi.fn(async () => []) },
      calendarEvent: { findMany: vi.fn(async ({ where }) => db.events.filter((e) => inRange(e.startTime, where.startTime))) },
      task: {
        findMany: vi.fn(async ({ where }) => db.tasks.filter((t) => matches(t, where)).map(full)),
        findFirst: vi.fn(async ({ where }) => db.tasks.filter((t) => matches(t, where)).map(full)[0] ?? null),
        count: vi.fn(async ({ where }) => db.tasks.filter((t) => matches(t, where)).length),
        groupBy: vi.fn(async ({ by, where }: { by: string[]; where: Where }) => {
          const groups = new Map<string, { fields: Record<string, unknown>; n: number }>();
          for (const t of db.tasks.filter((t) => matches(t, where))) {
            const fields = Object.fromEntries(by.map((f) => [f, (t as Record<string, unknown>)[f]]));
            const id = by.map((f) => (fields[f] instanceof Date ? (fields[f] as Date).toISOString() : String(fields[f]))).join("|");
            groups.set(id, { fields, n: (groups.get(id)?.n ?? 0) + 1 });
          }
          return [...groups.values()].map((g) => ({ ...g.fields, _count: { _all: g.n } }));
        }),
      },
    },
  };
});
vi.mock("@/lib/db", () => ({ prisma }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/components/dashboard/TodoList", () => ({ default: () => null }));
vi.mock("@/app/(app)/leads/task-actions", () => ({ createTodo: vi.fn(), quickAssignLeads: vi.fn(), searchTodoLeads: vi.fn(), setTaskStatus: vi.fn() }));
vi.mock("@/app/(app)/leads/phone-actions", () => ({ startLeadCall: vi.fn() }));
vi.mock("@/app/(app)/preferences-actions", () => ({ setTaskDigestEmail: vi.fn() }));

import { todaySection } from "./today";

const me = { id: "u1", name: "Ana Smith", taskDigestEmail: false };
const day = (d: string) => new Date(`${d}T00:00:00Z`);
let n = 0;
const task = (o: Partial<Task>): Task => ({ id: `t${++n}`, assigneeId: "u1", type: "follow_up", status: "open", dueDate: day("2026-11-14"), dueTime: null, timezone: "UTC", lead: { id: "l1", name: "Dana Lee", email: "dana@northgate.io" }, ...o });
type Row = { time: string | null; title: string; call?: { leadId: string } | null };
type View = {
  kind: string;
  next?: Row | null;
  scheduled?: Row[];
  late?: { count: number; rows: Row[] };
  days?: { key: string; count: number; items: { time: string; title: string }[] }[];
  people?: { id: string; total: number; late: number; next: string | null }[];
};
const run = async (o: { view?: string; canAssign: boolean; tz?: string }) => {
  const out = await todaySection({ workspaceId: "w1", me, tz: o.tz ?? "UTC", view: o.view, queue: false, canAssign: o.canAssign });
  return { sentence: out.sentence, props: out.block.props as { view: View; canAssign: boolean } };
};

describe("Reminders and the day's sentence", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // Saturday, 15:00.
    vi.setSystemTime(new Date("2026-11-14T15:00:00Z"));
    vi.clearAllMocks();
    db.members = [{ id: "u1", name: "Ana Smith" }];
    db.tasks = [];
    db.events = [];
  });
  afterEach(() => vi.useRealTimers());

  it("shows someone alone in the workspace their own list, with no team view or handing out", async () => {
    for (const view of [undefined, "team"]) {
      const { props } = await run({ view, canAssign: true });
      expect(props.view.kind).toBe("list");
      expect(props.canAssign).toBe(false);
    }
  });

  it("opens on the team for whoever hands out work to others", async () => {
    db.members = [{ id: "u1", name: "Ana Smith" }, { id: "u2", name: "Bo Diaz" }];
    const { props } = await run({ canAssign: true });
    expect(props.view.kind).toBe("team");
    expect(props.canAssign).toBe(true);
  });

  it("counts the late to-do that's next in the late chip, like the sentence", async () => {
    db.tasks = [task({ dueDate: day("2026-11-12") }), task({ dueDate: day("2026-11-13") }), task({})];
    const { sentence, props } = await run({ canAssign: false });
    expect(sentence).toContain("2 late");
    expect(props.view.late?.count).toBe(2);
  });

  it("counts the calendar's meetings and sales calls over the next 7 days, the same call once", async () => {
    db.events = [
      // Monday: also Dana's sales call to-do, at the same time.
      { id: "e1", title: "Discovery", clientName: "dana lee", attendeeEmail: null, startTime: new Date("2026-11-16T10:00:00Z"), durationMinutes: 30 },
      // Friday: still inside the 7 days on a Saturday.
      { id: "e2", title: "Demo", clientName: "Kim Park", attendeeEmail: null, startTime: new Date("2026-11-20T09:00:00Z"), durationMinutes: 30 },
      // Next Saturday: the 8th day.
      { id: "e3", title: "Review", clientName: "Lou", attendeeEmail: null, startTime: new Date("2026-11-21T09:00:00Z"), durationMinutes: 30 },
    ];
    db.tasks = [task({ type: "sales_call", dueDate: day("2026-11-16"), dueTime: "10:00" })];
    const { sentence } = await run({ canAssign: true });
    expect(sentence).toContain("2 meetings in the next 7 days");
  });

  it("counts the same way while looking at the team", async () => {
    db.members = [{ id: "u1", name: "Ana Smith" }, { id: "u2", name: "Bo Diaz" }];
    db.events = [{ id: "e1", title: "Discovery", clientName: "Someone", attendeeEmail: "DANA@northgate.io", startTime: new Date("2026-11-16T10:00:00Z"), durationMinutes: 30 }];
    db.tasks = [task({ type: "sales_call", dueDate: day("2026-11-16"), dueTime: "10:00" }), task({ type: "sales_call", dueDate: day("2026-11-17"), dueTime: null })];
    const { sentence, props } = await run({ canAssign: true });
    expect(props.view.kind).toBe("team");
    expect(sentence).toContain("2 meetings in the next 7 days");
  });

  describe("to-dos set in another timezone", () => {
    // 15:00 UTC is 07:00 in Los Angeles, still Saturday the 14th there.
    const tz = "America/Los_Angeles";

    it("shows them at the viewer's time and on the viewer's day", async () => {
      db.tasks = [
        // 14:00 in New York is 11:00 in Los Angeles.
        task({ type: "sales_call", dueTime: "14:00", timezone: "America/New_York" }),
        // 01:00 on the 15th in Tokyo is 08:00 on the 14th in Los Angeles.
        task({ dueDate: day("2026-11-15"), dueTime: "01:00", timezone: "Asia/Tokyo", lead: { id: "l2", name: "Kim Park", email: null } }),
        // One with no time stays on its own day.
        task({ dueDate: day("2026-11-15"), lead: { id: "l3", name: "Sam Ortiz", email: null } }),
      ];
      const { sentence, props } = await run({ canAssign: false, tz });
      expect(sentence).toContain("2 to-dos left today");
      expect(props.view.next).toMatchObject({ time: "08:00", title: "Follow up with Kim Park" });
      expect(props.view.scheduled?.map((r) => r.time)).toEqual(["11:00"]);
      expect(props.view.days?.map((d) => [d.key, d.count])).toEqual([["2026-11-15", 1]]);
    });

    it("counts one as late by the viewer's day, though it was set for today", async () => {
      // 01:00 on the 14th in Tokyo is 08:00 on the 13th in Los Angeles.
      db.tasks = [task({ dueTime: "01:00", timezone: "Asia/Tokyo" })];
      const { sentence, props } = await run({ canAssign: false, tz });
      expect(sentence).toContain("1 late");
      expect(sentence).toContain("Nothing left today");
      expect(props.view.late?.rows.map((r) => r.time)).toEqual(["Yesterday 08:00"]);
    });

    it("gives the team view and the viewer's sentence the same days and times", async () => {
      db.members = [{ id: "u1", name: "Ana Smith" }, { id: "u2", name: "Bo Diaz" }];
      db.tasks = [
        task({ assigneeId: "u2", type: "sales_call", dueTime: "14:00", timezone: "America/New_York" }),
        task({ assigneeId: "u2", type: "sales_call", dueTime: "01:00", timezone: "Asia/Tokyo" }),
        task({ assigneeId: "u1", dueDate: day("2026-11-15"), dueTime: "01:00", timezone: "Asia/Tokyo" }),
      ];
      const { sentence, props } = await run({ canAssign: true, tz });
      expect(props.view.kind).toBe("team");
      expect(props.view.people?.find((p) => p.id === "u2")).toMatchObject({ total: 1, late: 1, next: "11:00 Sales call: Dana Lee" });
      expect(sentence).toContain("1 to-do left today");
    });
  });

  it("gives a call to-do a Call button only while calls through SealMe are on", async () => {
    db.tasks = [task({ type: "cold_call", lead: { id: "l1", name: "Dana Lee", email: null, phone: "+15125550100" } })];
    const callRow = async () => {
      const { view } = (await run({ canAssign: false })).props;
      return [view.next, ...(view.scheduled ?? []), ...(view.late?.rows ?? [])].find((r) => r?.title === "Call Dana Lee");
    };
    try {
      // The Telnyx keys are set in production; the switch is what decides.
      vi.stubEnv("TELNYX_API_KEY", "KEY_test");
      vi.stubEnv("TELNYX_PUBLIC_KEY", "pub_test");
      vi.stubEnv("PHONE_CALLS_ENABLED", undefined);
      expect(await callRow()).toMatchObject({ call: null });
      vi.stubEnv("PHONE_CALLS_ENABLED", "1");
      expect(await callRow()).toMatchObject({ call: { leadId: "l1" } });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("gives a rep their sales calls, without reading the workspace calendar", async () => {
    db.events = [{ id: "e1", title: "Board", clientName: null, attendeeEmail: null, startTime: new Date("2026-11-16T10:00:00Z"), durationMinutes: 30 }];
    db.tasks = [task({ type: "sales_call", dueDate: day("2026-11-17"), dueTime: "11:00" })];
    const { sentence } = await run({ canAssign: false });
    expect(sentence).toContain("1 meeting in the next 7 days");
    expect(prisma.calendarEvent.findMany).not.toHaveBeenCalled();
  });
});
