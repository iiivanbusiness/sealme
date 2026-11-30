import { prisma } from "@/lib/db";
import { dayInZone, startOfDayInZone } from "@/lib/viewer-time";
import { formatPhone } from "@/lib/phone";
import { dueOnDays, TASK_PRIORITY_CHIP, TASK_PRIORITY_LABEL, TASK_TYPE_LABEL, taskInZone, taskOnClock, widenForZones } from "@/lib/tasks";
import { CALL_OUTCOME_CHIP, CALL_OUTCOME_LABEL } from "@/lib/call-outcomes";
import { clockIn, planDay, type TodoTask } from "@/lib/todo";
import { COUNTED_CALL_STATUSES } from "@/lib/analytics";
import { isSameCall, meetingsAhead } from "@/lib/meetings-ahead";
import TodoList, { type TodoRow, type TodoView } from "@/components/dashboard/TodoList";
import { createTodo, quickAssignLeads, searchTodoLeads, setTaskStatus } from "@/app/(app)/leads/task-actions";
import { startLeadCall } from "@/app/(app)/leads/phone-actions";
import { phoneCallsEnabled } from "@/lib/phone-calls";
import { setTaskDigestEmail } from "@/app/(app)/preferences-actions";

const DAY = 24 * 60 * 60 * 1000;
// What an opened group (late, done, a day) lists at most; the rest is a count.
const LIST_CAP = 50;
const n = (v: number) => v.toLocaleString("en-US");
const plural = (v: number, one: string, many: string) => `${n(v)} ${v === 1 ? one : many}`;
const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

const taskSelect = {
  id: true,
  type: true,
  status: true,
  dueDate: true,
  dueTime: true,
  timezone: true,
  priority: true,
  note: true,
  completedAt: true,
  createdAt: true,
  assignee: { select: { id: true, name: true } },
  createdBy: { select: { id: true, name: true } },
  lead: { select: { id: true, name: true, company: true, campaign: true, phone: true, email: true } },
} as const;

type Me = { id: string; name: string; taskDigestEmail: boolean };
type DueGroup = { dueDate: Date; dueTime: string | null; timezone: string; _count: { _all: number } };

// The day in one sentence, and the to-do list (Reminders, under Needs you
// on Next steps, /today) that stays short however much there is. The day's
// numbers are on the Dashboard and Analytics, what else waits on the viewer
// (approvals, contracts, calls) is in Needs you, and the meetings are on the
// Dashboard's calendar.
// Every to-do's day and time is read on the viewer's clock (taskOnClock):
// a call set for 14:00 in New York is at 11:00 for a rep in Los Angeles.
//   view  "me", "team", or a teammate's id; whoever hands out work starts on
//         the team, everyone else (and anyone alone in the workspace) only
//         has their own
//   queue working through one's own cold calls, one after another
export async function todaySection(o: { workspaceId: string; me: Me; tz: string; view: string | undefined; queue: boolean; canAssign: boolean }) {
  const { workspaceId, me, tz, canAssign } = o;
  const now = new Date();
  const today = dayInZone(now, tz);
  const todayDate = new Date(`${today}T00:00:00Z`);
  const tomorrowDate = new Date(todayDate.getTime() + DAY);
  const horizon = new Date(todayDate.getTime() + 8 * DAY);
  const dayStart = startOfDayInZone(now, tz);
  // "N meetings in the next 7 days": today and the six after it.
  const WEEK_DAYS = 7;
  const weekEnd = new Date(todayDate.getTime() + WEEK_DAYS * DAY);
  const key = (d: Date) => d.toISOString().slice(0, 10);
  const onClock = <T extends TodoTask>(t: T) => taskOnClock(t, tz);
  // Counts from a groupBy on the due day, time and zone, by the day each
  // group falls on for the viewer.
  const byDay = (groups: DueGroup[]) => {
    const counts = new Map<string, number>();
    for (const g of groups) {
      const { day } = taskInZone(g, tz);
      counts.set(day, (counts.get(day) ?? 0) + g._count._all);
    }
    return counts;
  };

  const [members, freeLeads] = await Promise.all([
    prisma.user.findMany({ where: { workspaceId, deactivatedAt: null }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    // Leads nobody is working on, for Hand out leads.
    canAssign ? prisma.lead.count({ where: { workspaceId, ownerId: null, stage: { notIn: ["converted", "lost"] }, isClient: false, deals: { none: { trashedAt: null } }, tasks: { none: { status: "open" } } } }) : 0,
  ]);
  // Alone in the workspace there's nobody to hand work to: no team view, no
  // Mine/Team switch and no Hand out leads, just the person's own list.
  const handsOut = canAssign && members.length > 1;
  const person = handsOut && o.view && o.view !== "me" && o.view !== "team" ? members.find((m) => m.id === o.view) : undefined;
  const team = handsOut && !person && o.view !== "me";
  const subject = team ? null : (person ?? { id: me.id, name: me.name });
  const isMe = subject?.id === me.id;
  const queueMode = isMe && o.queue;

  // How a to-do reads.
  const who = (p: { id: string; name: string } | null) => (p ? (p.id === me.id ? "you" : firstName(p.name)) : "nobody");
  const from = (t: TodoTask) => (t.createdBy && t.assignee && t.createdBy.id !== t.assignee.id ? `from ${who(t.createdBy)}` : null);
  const title = (t: TodoTask) => {
    const done = t.status === "done";
    if (!t.lead) return t.note ?? TASK_TYPE_LABEL[t.type] ?? "To-do";
    if (t.type === "cold_call") return `${done ? "Called" : "Call"} ${t.lead.name}`;
    if (t.type === "sales_call") return `${done ? "Sales call with" : "Sales call:"} ${t.lead.name}`;
    if (t.type === "follow_up") return `${done ? "Followed up with" : "Follow up with"} ${t.lead.name}`;
    return `${TASK_TYPE_LABEL[t.type] ?? "To-do"}: ${t.lead.name}`;
  };
  const shortDay = (d: Date) => (d.getTime() === todayDate.getTime() - DAY ? "Yesterday" : d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }));
  const nowClock = clockIn(now, tz);
  // A call to-do gets a Call button only while calls through SealMe are on.
  const canCall = phoneCallsEnabled();
  const row = (t: TodoTask, opts: { time?: string | null; outcome?: string | null } = {}): TodoRow => {
    const finished = t.status !== "open";
    const late = !finished && (t.dueDate < todayDate || (t.dueDate.getTime() === todayDate.getTime() && Boolean(t.dueTime) && t.dueTime! < nowClock));
    const outcome = opts.outcome ? { label: CALL_OUTCOME_LABEL[opts.outcome] ?? opts.outcome, cls: CALL_OUTCOME_CHIP[opts.outcome] ?? "chip-neutral" } : null;
    const priority = !finished && TASK_PRIORITY_CHIP[t.priority] ? { label: TASK_PRIORITY_LABEL[t.priority], cls: TASK_PRIORITY_CHIP[t.priority]! } : null;
    return {
      key: `t-${t.id}`,
      time: opts.time !== undefined ? opts.time : t.dueDate < todayDate ? `${shortDay(t.dueDate)}${t.dueTime ? ` ${t.dueTime}` : ""}` : t.dueTime,
      late,
      title: title(t),
      href: t.lead ? `/leads/${t.lead.id}` : null,
      detail: [t.lead?.campaign ? `For ${t.lead.campaign}` : null, t.lead?.company, t.lead ? t.note : null, from(t)].filter(Boolean).join(" · "),
      status: finished ? (t.status as "done" | "skipped") : "open",
      chip: finished ? (outcome ?? { label: t.status === "done" ? "Done" : "Skipped", cls: t.status === "done" ? "chip-success" : "chip-neutral" }) : priority,
      taskId: t.id,
      call: canCall && !finished && isMe && t.lead?.phone && t.type !== "other" ? { leadId: t.lead.id, leadName: t.lead.name, phone: formatPhone(t.lead.phone) } : null,
      icon: "task",
    };
  };

  let view: TodoView;
  let mine = { left: 0, late: 0, meetings: 0 };

  if (subject) {
    const [savedOpen, doneTasks, doneCount, calls, upcomingGroups, savedUpcoming, events] = await Promise.all([
      prisma.task.findMany({ where: { workspaceId, assigneeId: subject.id, status: "open", ...dueOnDays({ lt: tomorrowDate }) }, select: taskSelect, take: 5000 }),
      prisma.task.findMany({ where: { workspaceId, assigneeId: subject.id, status: { in: ["done", "skipped"] }, completedAt: { gte: dayStart } }, select: taskSelect, orderBy: { completedAt: "desc" }, take: LIST_CAP }),
      prisma.task.count({ where: { workspaceId, assigneeId: subject.id, status: { in: ["done", "skipped"] }, completedAt: { gte: dayStart } } }),
      prisma.phoneCall.findMany({
        where: { workspaceId, userId: subject.id, startedAt: { gte: dayStart }, status: { in: COUNTED_CALL_STATUSES }, leadId: { not: null } },
        select: { id: true, mode: true, outcome: true, startedAt: true, dealId: true, lead: { select: { id: true, name: true, company: true } } },
        orderBy: { startedAt: "desc" },
        take: 300,
      }),
      prisma.task.groupBy({ by: ["dueDate", "dueTime", "timezone"], where: { workspaceId, assigneeId: subject.id, status: "open", ...dueOnDays({ gte: tomorrowDate, lt: horizon }) }, _count: { _all: true } }),
      prisma.task.findMany({ where: { workspaceId, assigneeId: subject.id, status: "open", ...dueOnDays({ gte: tomorrowDate, lt: horizon }) }, select: taskSelect, orderBy: [{ dueDate: "asc" }, { dueTime: "asc" }], take: 300 }),
      // The workspace calendar is the managers' to read; reps get their
      // meetings as sales call to-dos. Only the coming days get a chip
      // (today's meetings are on the Dashboard's calendar); the sentence
      // counts today too.
      isMe && canAssign
        ? prisma.calendarEvent.findMany({ where: { workspaceId, startTime: { gte: dayStart, lt: new Date(dayStart.getTime() + 8 * DAY) } }, select: { id: true, title: true, clientName: true, attendeeEmail: true, startTime: true, durationMinutes: true }, orderBy: { startTime: "asc" } })
        : [],
    ]);

    // The queries read timed to-dos a little wider (dueOnDays); here each
    // lands on its day for the viewer.
    const open = savedOpen.map(onClock).filter((t) => t.dueDate < tomorrowDate);
    const upcomingTasks = savedUpcoming.map(onClock).filter((t) => t.dueDate >= tomorrowDate && t.dueDate < horizon);
    const plan = planDay({ open, now, today, tz, queueMode });
    // A meeting that's also a sales call to-do shows once, as the to-do.
    const allTasks = [...open, ...upcomingTasks];
    const salesCalls = allTasks.filter((t) => t.type === "sales_call");
    const isTodo = (e: (typeof events)[number]) => salesCalls.some((t) => isSameCall(e, t, tz));

    // Done today: the to-dos, with how each call went, and calls made
    // without one.
    const sameWork = (t: TodoTask, c: (typeof calls)[number]) => Boolean(t.lead && c.lead && t.lead.id === c.lead.id);
    const extraCalls = calls.filter((c) => !doneTasks.some((t) => sameWork(t, c)));
    const doneRows: TodoRow[] = [
      ...doneTasks.map((t) => row(t, { time: t.completedAt ? clockIn(t.completedAt, tz) : null, outcome: calls.find((c) => sameWork(t, c))?.outcome ?? null })),
      ...extraCalls.slice(0, LIST_CAP).map((c) => ({
        key: `c-${c.id}`,
        time: clockIn(c.startedAt, tz),
        late: false,
        title: `Called ${c.lead?.name ?? "a lead"}`,
        href: c.mode === "sales" && c.dealId ? `/deals/${c.dealId}` : c.lead ? `/leads/${c.lead.id}` : "/calls",
        detail: c.lead?.company ?? "",
        status: "done" as const,
        chip: c.mode === "sales" ? { label: "Deal created", cls: "chip-success" } : c.outcome ? { label: CALL_OUTCOME_LABEL[c.outcome] ?? c.outcome, cls: CALL_OUTCOME_CHIP[c.outcome] ?? "chip-neutral" } : null,
        taskId: null,
        call: null,
        icon: "call" as const,
      })),
    ].sort((a, b) => (b.time ?? "").localeCompare(a.time ?? ""));

    // The next week, one chip per day, opened on demand.
    const countByDay = new Map([...byDay(upcomingGroups)].filter(([day]) => day >= key(tomorrowDate) && day < key(horizon)));
    const itemsByDay = new Map<string, { time: string; title: string }[]>();
    for (const t of upcomingTasks) {
      const day = key(t.dueDate);
      itemsByDay.set(day, [...(itemsByDay.get(day) ?? []), { time: t.dueTime ?? "", title: title(t) }]);
    }
    for (const e of events) {
      const day = dayInZone(e.startTime, tz);
      if (day <= today || isTodo(e)) continue;
      itemsByDay.set(day, [...(itemsByDay.get(day) ?? []), { time: clockIn(e.startTime, tz), title: e.title }]);
      countByDay.set(day, (countByDay.get(day) ?? 0) + 1);
    }
    const days = [...countByDay.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([day, count]) => ({
        key: day,
        label: day === key(tomorrowDate) ? "Tomorrow" : `${new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" })} ${Number(day.slice(8))}`,
        count,
        items: (itemsByDay.get(day) ?? []).sort((a, b) => (a.time || "99:99").localeCompare(b.time || "99:99")).slice(0, 20),
      }));

    const nextIsQueued = Boolean(plan.next && plan.next.type === "cold_call" && !plan.next.dueTime && plan.next.dueDate.getTime() === todayDate.getTime());
    // The late chip counts everything from before today, like the sentence,
    // so a late to-do that's the next row is in it too (and in its list).
    const lateTasks = plan.next && plan.next.dueDate < todayDate ? [plan.next, ...plan.late] : plan.late;
    view = {
      kind: "list",
      subject: { id: subject.id, name: subject.name, isMe },
      progress: { done: doneCount, total: doneCount + open.length },
      next: plan.next ? row(plan.next) : null,
      queueMode,
      scheduled: plan.scheduled.map((t) => row(t)),
      queue: { left: plan.queue.length + (nextIsQueued ? 1 : 0), names: plan.queue.slice(0, 2).map((t) => t.lead?.name ?? "") },
      other: plan.other.map((t) => row(t)),
      late: { count: lateTasks.length, rows: lateTasks.slice(0, LIST_CAP).map((t) => row(t)) },
      done: { count: doneCount + extraCalls.length, rows: doneRows.slice(0, LIST_CAP) },
      days,
    };
    if (isMe) {
      const lateCount = open.filter((t) => t.dueDate < todayDate).length;
      mine = { left: open.length - lateCount, late: lateCount, meetings: meetingsAhead({ events, calls: salesCalls, now, tz, days: WEEK_DAYS }) };
    }
  } else {
    // The team: one line per person, never one per to-do.
    const [openGroups, doneToday, nexts] = await Promise.all([
      prisma.task.groupBy({ by: ["assigneeId", "dueDate", "dueTime", "timezone"], where: { workspaceId, status: "open", ...dueOnDays({ lt: tomorrowDate }) }, _count: { _all: true } }),
      prisma.task.groupBy({ by: ["assigneeId"], where: { workspaceId, status: { in: ["done", "skipped"] }, completedAt: { gte: dayStart } }, _count: { _all: true } }),
      // Each person's next: their first to-do set for a time today on the
      // viewer's clock, else the first one with no time.
      Promise.all(
        members.map(async (m) => {
          const [timed, untimed] = await Promise.all([
            prisma.task.findMany({
              where: { workspaceId, assigneeId: m.id, status: "open", dueTime: { not: null }, dueDate: widenForZones({ gte: todayDate, lt: tomorrowDate }) },
              select: taskSelect,
              orderBy: [{ dueDate: "asc" }, { dueTime: "asc" }],
              take: 200,
            }),
            prisma.task.findFirst({ where: { workspaceId, assigneeId: m.id, status: "open", dueTime: null, dueDate: todayDate }, select: taskSelect, orderBy: { createdAt: "asc" } }),
          ]);
          const onToday = timed.map(onClock).filter((t) => t.dueDate.getTime() === todayDate.getTime());
          return onToday.sort((a, b) => a.dueTime!.localeCompare(b.dueTime!) || a.createdAt.getTime() - b.createdAt.getTime())[0] ?? untimed;
        }),
      ),
    ]);
    // Open to-dos per person: late (from a day before today for the
    // viewer) and today's.
    const late = new Map<string, number>();
    const openToday = new Map<string, number>();
    for (const g of openGroups) {
      if (!g.assigneeId) continue;
      const { day } = taskInZone(g, tz);
      const into = day < today ? late : day === today ? openToday : null;
      into?.set(g.assigneeId, (into.get(g.assigneeId) ?? 0) + g._count._all);
    }
    const count = (rows: { assigneeId: string | null; _count: { _all: number } }[], id: string) => rows.find((r) => r.assigneeId === id)?._count._all ?? 0;
    const people = members
      .map((m, i) => {
        const done = count(doneToday, m.id);
        const left = openToday.get(m.id) ?? 0;
        const next = nexts[i];
        return { id: m.id, name: m.id === me.id ? "You" : m.name, done, total: done + left, late: late.get(m.id) ?? 0, next: next ? `${next.dueTime ? `${next.dueTime} ` : ""}${title(next)}` : null };
      })
      .filter((p) => p.total > 0 || p.late > 0 || p.id !== me.id)
      .sort((a, b) => b.late - a.late || b.total - a.total || a.name.localeCompare(b.name));
    const totals = people.reduce((s, p) => ({ done: s.done + p.done, total: s.total + p.total }), { done: 0, total: 0 });
    view = { kind: "team", people, progress: totals };
  }

  // Looking at the team or a teammate, the sentence is still the viewer's.
  if (!isMe) {
    const [myGroups, myCalls, myEvents] = await Promise.all([
      prisma.task.groupBy({ by: ["dueDate", "dueTime", "timezone"], where: { workspaceId, assigneeId: me.id, status: "open", ...dueOnDays({ lt: tomorrowDate }) }, _count: { _all: true } }),
      // meetingsAhead reads each call on the viewer's clock.
      prisma.task.findMany({ where: { workspaceId, assigneeId: me.id, status: "open", type: "sales_call", ...dueOnDays({ gte: todayDate, lt: weekEnd }) }, select: { id: true, dueDate: true, dueTime: true, timezone: true, lead: { select: { name: true, email: true } } }, take: 300 }),
      // Whoever hands out work reads the workspace calendar (see above).
      canAssign
        ? prisma.calendarEvent.findMany({ where: { workspaceId, startTime: { gte: dayStart, lt: new Date(dayStart.getTime() + 8 * DAY) } }, select: { id: true, clientName: true, attendeeEmail: true, startTime: true, durationMinutes: true }, orderBy: { startTime: "asc" }, take: 300 })
        : [],
    ]);
    const myDays = [...byDay(myGroups)];
    mine = {
      left: myDays.filter(([day]) => day === today).reduce((s, [, c]) => s + c, 0),
      late: myDays.filter(([day]) => day < today).reduce((s, [, c]) => s + c, 0),
      meetings: meetingsAhead({ events: myEvents, calls: myCalls, now, tz, days: WEEK_DAYS }),
    };
  }

  // The day in one sentence, always the viewer's own.
  const sentence = [
    mine.left > 0 ? `${plural(mine.left, "to-do", "to-dos")} left today` : "Nothing left today",
    mine.late > 0 ? `${n(mine.late)} late` : null,
    mine.meetings > 0 ? `${plural(mine.meetings, "meeting", "meetings")} in the next ${WEEK_DAYS} days` : null,
  ].filter(Boolean) as string[];

  return {
    sentence: sentence.join(", "),
    block: (
      <TodoList
        title="Reminders"
        view={view}
        canAssign={handsOut}
        members={members.map((m) => ({ id: m.id, name: m.id === me.id ? `${m.name} (you)` : m.name }))}
        meId={me.id}
        freeLeads={freeLeads}
        digestEnabled={me.taskDigestEmail}
        statusAction={setTaskStatus}
        callAction={startLeadCall}
        createAction={createTodo}
        searchAction={searchTodoLeads}
        assignAction={quickAssignLeads}
        digestAction={setTaskDigestEmail}
      />
    ),
  };
}
