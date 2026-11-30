import { after } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import type { currentUserWithRole } from "@/lib/permissions";
import { dealVisibilityFilter } from "@/lib/deal-visibility";
import { leadAccess } from "@/lib/lead-visibility";
import { COUNTED_CALL_STATUSES } from "@/lib/analytics";
import { feeCurrencies, formatMoney, parseFee, sumByCurrency } from "@/lib/money";
import { dayInZone, instantInZone } from "@/lib/viewer-time";
import { dueOnDays, taskInZone, taskOnClock, TASK_TYPE_LABEL } from "@/lib/tasks";
import { clockIn, planDay, type DayPlan, type TodoTask } from "@/lib/todo";
import { meetingPeople, startCallFor, type MeetingLead, type MeetingPerson } from "@/lib/meeting-person";
import { CALL_MINUTES, minutesOf, sameName } from "@/lib/meetings-ahead";
import { dashboardData, type NeedsYouData } from "@/lib/dashboard-data";
import { phoneCallsEnabled } from "@/lib/phone-calls";
import { syncCalendarIfDue } from "@/lib/google-calendar";
import { reportError } from "@/lib/error-report";
import type { GetStartedStep } from "@/lib/get-started";

// The Dashboard in one read: four numbers for the last 30 days, calls per
// day, a month of meetings, and the viewer's next steps, ranked. Everything
// is worked out and formatted here, on the viewer's clock, so the cards
// (some of them client components) only lay it out and never format a date
// themselves.

type UserWithRole = Awaited<ReturnType<typeof currentUserWithRole>>;

export type MetricVisual =
  | { kind: "bars"; values: number[] } // calls per day, the last 7 days, oldest first
  | { kind: "line"; values: number[] } // cumulative value signed per day over the 30 days, oldest first
  | { kind: "icon"; icon: "proposal" | "signed" };
export type MetricDelta = { label: string; dir: "up" | "down" | "flat" | "new" }; // "+12%", "-8%", "0%", "New"
export type Metric = {
  key: "calls" | "proposals" | "signed" | "value";
  label: string; // "Calls", "Proposals sent", "Contracts signed", "Value signed"
  value: string; // formatted: "128", "$12.4K"
  delta: MetricDelta | null; // vs the previous 30 days; null when both periods are 0 or not comparable
  sub: string | null; // e.g. "+ EUR 2K" when other currencies were signed too; null otherwise
  visual: MetricVisual;
  highlight: boolean; // true only for "value": drawn as the one inverted card
};
export type ChartPoint = { day: string; label: string; calls: number }; // day = YYYY-MM-DD on the viewer's clock, label "Nov 14"
export type ChartRate = { label: string; value: string; delta: { label: string; dir: "up" | "down" | "flat" } | null; hint: string };
export type ActivityChart = { points: ChartPoint[]; total: number; rates: ChartRate[] }; // 30 points; rates = [Opened, Win rate]
export type CalendarItem = {
  key: string;
  time: string | null; // "14:00" on the viewer's clock, null for an untimed sales call
  title: string;
  who: string | null; // lead name, else the meeting's name or email
  leadHref: string | null; // "/leads/<id>" when SealMe knows the person
  meetingUrl: string | null;
  startCall: { leadId?: string; who?: string; name?: string }; // = startCallFor(person) from src/lib/meeting-person.ts
  running: boolean; // happening now
  over: boolean; // already ended (shown faded)
};
export type CalendarDay = { day: string; date: number; inMonth: boolean; isToday: boolean; count: number };
export type CalendarMonth = {
  month: string; // "2026-11"
  label: string; // "November 2026"
  today: string; // YYYY-MM-DD on the viewer's clock
  prevHref: string; // "/dashboard?cal=2026-10"
  nextHref: string; // "/dashboard?cal=2026-12"
  days: CalendarDay[]; // 42 cells (6 weeks), weeks start on SUNDAY (US audience)
  items: Record<string, CalendarItem[]>; // by YYYY-MM-DD, for days in the grid, sorted by time (untimed last)
  selected: string; // the day opened first: today when it's in the grid, else the 1st of the month
};
export type NextStepTone = "urgent" | "due" | "normal" | "setup";
export type NextStep = {
  key: string;
  tone: NextStepTone;
  title: string; // "Approve the contract for Acme", "Follow up with Jane Doe"
  detail: string | null; // one short line: "Late, due Nov 28 · Acme", "Quiet for 6 days · Opened"
  when: string | null; // a short tag on the right: "14:00", "Late", "Today"; null when nothing fits
  href: string;
  remind?: { dealId: string; contractId: string; to: string | null }; // proposal reminder rows: one-tap Send reminder
};
export type DashboardOverview = {
  metrics: Metric[]; // always 4, in the order calls, proposals, signed, value
  chart: ActivityChart;
  calendar: CalendarMonth;
  nextSteps: { rows: NextStep[]; total: number }; // rows ranked, capped at 50; total = all of them
  sentence: string; // the viewer's day: "3 to-dos left today, 1 late, 2 meetings today" / "Nothing left today"
};

const DAY = 24 * 60 * 60 * 1000;
// The numbers cover this many days on the viewer's calendar, today
// included, like Analytics' "Last 30 days", and compare with as many before.
const WINDOW_DAYS = 30;
// The Calls card's bars: the last week.
const BAR_DAYS = 7;
// Next steps hands over at most this many rows (the card shows a few, the
// count says how many there are in all).
const STEPS_SHOWN = 50;
// Upper bounds on what the Dashboard reads. Meetings and sales calls for
// the six weeks on the calendar, today's to-dos (a dialer's queue can be
// long; the counts come from a groupBy, so they stay right past this), the
// oldest late to-dos (only the first few are ever shown), and contracts
// signed in a window (a team signs far fewer).
const EVENTS_LOADED = 500;
const SALES_CALLS_LOADED = 300;
const TODAY_LOADED = 1000;
const LATE_LOADED = STEPS_SHOWN + 10;
const SIGNED_LOADED = 5000;

const n = (v: number) => v.toLocaleString("en-US");
const plural = (v: number, one: string, many: string) => `${n(v)} ${v === 1 ? one : many}`;
const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

// Calendar days as YYYY-MM-DD and months as YYYY-MM, moved without caring
// about time zones.
export const shiftDay = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const shiftMonth = (month: string, months: number) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + months, 1)).toISOString().slice(0, 7);
};
const dateOf = (day: string) => new Date(`${day}T00:00:00Z`);
const dayOf = (date: Date) => date.toISOString().slice(0, 10);
// "Nov 14". The day is already the viewer's, so it's read in UTC.
const shortDay = (day: string) => dateOf(day).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });


// The change from the previous window, in whole percent. From nothing to
// something is "New" (there's no percent of zero), and nothing in both
// says nothing at all.
export function delta(cur: number, prev: number): MetricDelta | null {
  if (cur === 0 && prev === 0) return null;
  if (prev === 0) return { label: "New", dir: "new" };
  const pct = Math.round(((cur - prev) / prev) * 100);
  if (pct > 0) return { label: `+${n(pct)}%`, dir: "up" };
  if (pct < 0) return { label: `${n(pct)}%`, dir: "down" };
  return { label: "0%", dir: "flat" };
}

// A share in whole percent, never over 100 (a contract signed in the window
// can have gone out before it), or null when there's nothing to share out.
export function percentOf(part: number, whole: number): number | null {
  return whole > 0 ? Math.min(100, Math.round((part / whole) * 100)) : null;
}

// How far a rate moved, in percentage points: "+5 pts". Null when either
// window had nothing to measure.
export function pointsDelta(cur: number | null, prev: number | null): ChartRate["delta"] {
  if (cur === null || prev === null) return null;
  const d = cur - prev;
  const unit = Math.abs(d) === 1 ? "pt" : "pts";
  if (d > 0) return { label: `+${d} ${unit}`, dir: "up" };
  if (d < 0) return { label: `${d} ${unit}`, dir: "down" };
  return { label: "0 pts", dir: "flat" };
}

// Calls per day for the window's days. A call stamped a little ahead (a
// clock off on the rep's computer) counts on the last day, like Analytics'
// last bucket; one before the first day (see callsPerDay's fallback) on the
// first.
export function chartPoints(perDay: Map<string, number>, days: string[]): ChartPoint[] {
  const points = days.map((day) => ({ day, label: shortDay(day), calls: 0 }));
  const at = new Map(days.map((day, i) => [day, i]));
  for (const [day, calls] of perDay) {
    const i = at.get(day) ?? (day < days[0] ? 0 : days.length - 1);
    points[i].calls += calls;
  }
  return points;
}

// The value signed in one currency, added up day by day over the window,
// for the Value card's line. A fee counts in the currency it's added up in
// with the others (feeCurrencies), the same as the card's total, so the
// line ends where the number on the card is.
export function cumulativeValue(signed: { signedAt: Date | null; fee: string }[], currency: string, days: string[], tz: string): number[] {
  const currencies = feeCurrencies(signed.map((s) => s.fee));
  const at = new Map(days.map((day, i) => [day, i]));
  const perDay = days.map(() => 0);
  signed.forEach((s, i) => {
    if (currencies[i] !== currency || !s.signedAt) return;
    const day = dayInZone(s.signedAt, tz);
    perDay[at.get(day) ?? (day < days[0] ? 0 : days.length - 1)] += parseFee(s.fee);
  });
  let sum = 0;
  return perDay.map((v) => (sum += v));
}

// Calls per day on the viewer's clock, counted in the database: a team
// whose dialer logs every dial has tens of thousands a month. startedAt is
// stored as UTC without a zone, hence the two AT TIME ZONEs. A zone the
// browser knows and Postgres doesn't (their lists can differ by a release)
// falls back to UTC days rather than taking the Dashboard down.
async function callsPerDay(o: { workspaceId: string; userId: string | null; since: Date; tz: string }): Promise<Map<string, number>> {
  const run = (tz: string) => prisma.$queryRaw<{ day: string; calls: number }[]>`
    SELECT to_char((pc."startedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz}, 'YYYY-MM-DD') AS "day", COUNT(*)::int AS "calls"
      FROM "PhoneCall" pc
     WHERE pc."workspaceId" = ${o.workspaceId}
       AND pc."status" IN (${Prisma.join(COUNTED_CALL_STATUSES)})
       AND pc."startedAt" >= ${o.since}
       ${o.userId ? Prisma.sql`AND pc."userId" = ${o.userId}` : Prisma.empty}
     GROUP BY 1
  `;
  let rows: { day: string; calls: number }[];
  try {
    rows = await run(o.tz);
  } catch (err) {
    if (o.tz === "UTC") throw err;
    void reportError(err, "Dashboard calls per day", { workspaceId: o.workspaceId, tz: o.tz });
    rows = await run("UTC");
  }
  return new Map(rows.map((r) => [r.day, Number(r.calls)]));
}

// The four numbers and the chart. Scoped like Analytics: whoever sees every
// deal sees the team, everyone else strictly their own (calls they made,
// deals they own). Imported deals are old contracts brought in from a
// spreadsheet, so they're left out, as are trashed ones.
async function loadNumbers(o: { workspaceId: string; me: UserWithRole; canViewAll: boolean; tz: string; today: string }) {
  const { workspaceId, me, canViewAll, tz, today } = o;
  const firstDay = shiftDay(today, -(WINDOW_DAYS - 1));
  const days = Array.from({ length: WINDOW_DAYS }, (_, i) => shiftDay(firstDay, i));
  // Midnight on the viewer's clock, the offset taken at that midnight, so a
  // window across a clock change still starts at 00:00.
  const start = instantInZone(firstDay, "00:00", tz);
  const prevStart = instantInZone(shiftDay(firstDay, -WINDOW_DAYS), "00:00", tz);
  const cur = { gte: start };
  const prev = { gte: prevStart, lt: start };

  const dealScope: Prisma.DealWhereInput = { workspaceId, trashedAt: null, source: { not: "import" }, ...(canViewAll ? {} : { ownerId: me.id }) };
  const proposals: Prisma.DealWhereInput = { ...dealScope, kind: "proposal" };
  const contracts: Prisma.DealWhereInput = { ...dealScope, kind: { not: "proposal" } };
  const callScope: Prisma.PhoneCallWhereInput = { workspaceId, ...(canViewAll ? {} : { userId: me.id }), status: { in: COUNTED_CALL_STATUSES } };
  // Signed means fully signed: signedAt alone is set as soon as the client
  // signs, while a countersignature can still be missing.
  const signedIn = (signedAt: { gte: Date; lt?: Date }) =>
    prisma.contract.findMany({ where: { status: "signed", signedAt, deal: contracts }, select: { signedAt: true, deal: { select: { feeDisplay: true } } }, take: SIGNED_LOADED });

  const [perDay, callsPrev, proposalsCur, proposalsPrev, contractsCur, contractsPrev, openedCur, openedPrev, signedCur, signedPrev] = await Promise.all([
    callsPerDay({ workspaceId, userId: canViewAll ? null : me.id, since: start, tz }),
    prisma.phoneCall.count({ where: { ...callScope, startedAt: prev } }),
    // A proposal or contract counts once, on the last day it went out.
    prisma.contract.count({ where: { sentAt: cur, deal: proposals } }),
    prisma.contract.count({ where: { sentAt: prev, deal: proposals } }),
    prisma.contract.count({ where: { sentAt: cur, deal: contracts } }),
    prisma.contract.count({ where: { sentAt: prev, deal: contracts } }),
    prisma.contract.count({ where: { sentAt: cur, viewedAt: { not: null }, deal: dealScope } }),
    prisma.contract.count({ where: { sentAt: prev, viewedAt: { not: null }, deal: dealScope } }),
    signedIn(cur),
    signedIn(prev),
  ]);

  const points = chartPoints(perDay, days);
  const calls = points.reduce((s, p) => s + p.calls, 0);

  // Value signed: the currency most fees are in (as on Analytics), the rest
  // said under it. Compared with the same currency before. With nothing
  // signed now, the currency from before, so the drop still shows.
  const signed = signedCur.map((c) => ({ signedAt: c.signedAt, fee: c.deal.feeDisplay }));
  const groups = sumByCurrency(signed.map((s) => s.fee));
  const prevGroups = sumByCurrency(signedPrev.map((c) => c.deal.feeDisplay));
  const currency = (groups[0] ?? prevGroups[0])?.currency ?? "USD";
  const valueNow = groups.find((g) => g.currency === currency)?.total ?? 0;
  const valueBefore = prevGroups.find((g) => g.currency === currency)?.total ?? 0;
  const others = groups.filter((g) => g.currency !== currency);

  const metrics: Metric[] = [
    { key: "calls", label: "Calls", value: n(calls), delta: delta(calls, callsPrev), sub: null, visual: { kind: "bars", values: points.slice(-BAR_DAYS).map((p) => p.calls) }, highlight: false },
    { key: "proposals", label: "Proposals sent", value: n(proposalsCur), delta: delta(proposalsCur, proposalsPrev), sub: null, visual: { kind: "icon", icon: "proposal" }, highlight: false },
    { key: "signed", label: "Contracts signed", value: n(signedCur.length), delta: delta(signedCur.length, signedPrev.length), sub: null, visual: { kind: "icon", icon: "signed" }, highlight: false },
    {
      key: "value",
      label: "Value signed",
      value: formatMoney(valueNow, currency, { short: true }),
      delta: delta(valueNow, valueBefore),
      sub: others.length ? `+ ${others.map((g) => formatMoney(g.total, g.currency, { short: true })).join(", ")}` : null,
      visual: { kind: "line", values: cumulativeValue(signed, currency, days, tz) },
      highlight: true,
    },
  ];

  // Opened: of everything sent in the window, how much the client opened.
  // Win rate: contracts signed in the window out of contracts sent in it.
  const opened = percentOf(openedCur, proposalsCur + contractsCur);
  const openedBefore = percentOf(openedPrev, proposalsPrev + contractsPrev);
  const won = percentOf(signedCur.length, contractsCur);
  const wonBefore = percentOf(signedPrev.length, contractsPrev);
  const rates: ChartRate[] = [
    { label: "Opened", value: opened === null ? "-" : `${opened}%`, delta: pointsDelta(opened, openedBefore), hint: "Proposals and contracts sent in the last 30 days that the client opened." },
    { label: "Win rate", value: won === null ? "-" : `${won}%`, delta: pointsDelta(won, wonBefore), hint: "Contracts signed in the last 30 days, out of the contracts sent in the same days." },
  ];

  return { metrics, chart: { points, total: calls, rates } satisfies ActivityChart };
}


// The month the calendar opens on: ?cal=YYYY-MM when it's a real month,
// else the viewer's current one.
export function calendarMonthOf(cal: string | undefined, today: string): string {
  const m = cal?.match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  return m && Number(m[1]) >= 2000 && Number(m[1]) <= 2100 ? m[0] : today.slice(0, 7);
}

// Six weeks from the Sunday on or before the 1st, so every month fits and
// the card never changes height.
export function calendarGrid(month: string, today: string): CalendarDay[] {
  const first = `${month}-01`;
  const start = shiftDay(first, -dateOf(first).getUTCDay());
  return Array.from({ length: 42 }, (_, i) => {
    const day = shiftDay(start, i);
    return { day, date: Number(day.slice(8)), inMonth: day.slice(0, 7) === month, isToday: day === today, count: 0 };
  });
}

export type CalendarEventRow = { id: string; title: string; clientName: string | null; attendeeEmail: string | null; startTime: Date; durationMinutes: number; meetingUrl: string | null };
// timezone: the zone dueTime was set in (see taskInZone).
export type SalesCallRow = { id: string; dueDate: Date; dueTime: string | null; timezone: string; note: string | null; lead: MeetingLead | null };

function calendarItem(o: { key: string; time: string | null; title: string; person: MeetingPerson | undefined; meetingUrl: string | null; running: boolean; over: boolean }): CalendarItem {
  const p = o.person;
  return {
    key: o.key,
    time: o.time,
    title: o.title,
    who: p?.lead?.name ?? p?.name ?? p?.email ?? null,
    leadHref: p?.lead ? `/leads/${p.lead.id}` : null,
    meetingUrl: o.meetingUrl,
    startCall: startCallFor(p),
    running: o.running,
    over: o.over,
  };
}

// The workspace's meetings (one Google account feeds the whole workspace,
// so everyone sees them) and the viewer's own sales calls, by day on the
// viewer's clock. A meeting that's also one of those calls shows once, as
// the meeting (it has the link to join), with the call's lead if the
// calendar didn't name one: the same time, and the same lead, or the name
// or email the calendar gives being the call lead's (like isSameCall, so
// it holds even when meetingPeople didn't find that lead). A sales call has
// no length, so it runs for CALL_MINUTES; one with no time is the whole
// day, never running, and over once the day is.
export function calendarItems(o: { events: CalendarEventRow[]; calls: SalesCallRow[]; people: Map<string, MeetingPerson>; now: Date; tz: string }): Record<string, CalendarItem[]> {
  const { now, tz } = o;
  const today = dayInZone(now, tz);
  const nowMinutes = minutesOf(clockIn(now, tz));
  const calls = o.calls.map((t) => taskOnClock(t, tz)).map((t) => ({ ...t, day: dayOf(t.dueDate) }));
  const claimed = new Set<string>();
  const byDay: Record<string, CalendarItem[]> = {};
  const add = (day: string, item: CalendarItem) => (byDay[day] ??= []).push(item);

  for (const e of o.events) {
    const day = dayInZone(e.startTime, tz);
    const time = clockIn(e.startTime, tz);
    let person = o.people.get(e.id);
    const call = calls.find(
      (t) =>
        t.lead &&
        t.day === day &&
        t.dueTime === time &&
        !claimed.has(t.id) &&
        (person?.lead?.id === t.lead.id || sameName(e.clientName, t.lead.name) || sameName(e.attendeeEmail, t.lead.email)),
    );
    if (call?.lead) {
      claimed.add(call.id);
      if (!person?.lead) person = { lead: call.lead, name: person?.name ?? null, email: person?.email ?? null };
    }
    const end = e.startTime.getTime() + e.durationMinutes * 60_000;
    const over = end <= now.getTime();
    add(day, calendarItem({ key: `e-${e.id}`, time, title: e.title, person, meetingUrl: e.meetingUrl, running: !over && e.startTime.getTime() <= now.getTime(), over }));
  }
  for (const t of calls) {
    if (claimed.has(t.id)) continue;
    const at = t.dueTime ? minutesOf(t.dueTime) : null;
    const over = t.day < today || (t.day === today && at !== null && at + CALL_MINUTES <= nowMinutes);
    const running = !over && t.day === today && at !== null && at <= nowMinutes;
    add(
      t.day,
      calendarItem({ key: `t-${t.id}`, time: t.dueTime, title: t.note?.trim() || "Sales call", person: t.lead ? { lead: t.lead, name: null, email: null } : undefined, meetingUrl: null, running, over }),
    );
  }
  // By the clock, the sales calls with no time last.
  for (const items of Object.values(byDay)) items.sort((a, b) => (a.time ?? "99:99").localeCompare(b.time ?? "99:99"));
  return byDay;
}

// The calendar card's month: its six weeks, each day's meetings (an empty
// list when there's nothing on it), and the day it opens on, today when
// it's in the grid.
function calendarOf(o: { month: string; grid: CalendarDay[]; today: string; items: Record<string, CalendarItem[]> }): CalendarMonth {
  const { month, grid, today, items } = o;
  return {
    month,
    label: dateOf(`${month}-01`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }),
    today,
    prevHref: `/dashboard?cal=${shiftMonth(month, -1)}`,
    nextHref: `/dashboard?cal=${shiftMonth(month, 1)}`,
    days: grid.map((d) => ({ ...d, count: items[d.day]?.length ?? 0 })),
    items: Object.fromEntries(grid.map((d) => [d.day, items[d.day] ?? []])),
    selected: grid.some((d) => d.day === today) ? today : `${month}-01`,
  };
}

// One month of the calendar on its own, for the card's arrows
// (loadCalendarMonth in dashboard/actions.ts): the rest of the Dashboard
// isn't read again, so going through the months is quick. Same reads as
// the Dashboard's: the workspace's meetings, the viewer's sales calls, and
// who each one is with from the leads the viewer can see.
export async function dashboardCalendar(o: { workspaceId: string; me: UserWithRole; tz: string; now: Date; cal: string | undefined }): Promise<CalendarMonth> {
  const today = dayInZone(o.now, o.tz);
  const month = calendarMonthOf(o.cal, today);
  const grid = calendarGrid(month, today);
  const access = await leadAccess(o.me);
  const items = await loadCalendarItems({
    workspaceId: o.workspaceId,
    meId: o.me.id,
    visibleLeads: access.where,
    tz: o.tz,
    now: o.now,
    ranges: [[grid[0].day, shiftDay(grid[grid.length - 1].day, 1)]],
  });
  return calendarOf({ month, grid, today, items });
}

// Meetings and the viewer's sales calls for each [from, to) range of days
// (the grid, and today when the grid is another month), with who each one
// is with, from the leads the viewer can see.
async function loadCalendarItems(o: { workspaceId: string; meId: string; visibleLeads: Prisma.LeadWhereInput; tz: string; now: Date; ranges: [string, string][] }) {
  const { workspaceId, tz } = o;
  const reads = await Promise.all(
    o.ranges.map(([from, to]) =>
      Promise.all([
        prisma.calendarEvent.findMany({
          where: { workspaceId, startTime: { gte: instantInZone(from, "00:00", tz), lt: instantInZone(to, "00:00", tz) } },
          select: { id: true, title: true, clientName: true, attendeeEmail: true, startTime: true, durationMinutes: true, meetingUrl: true },
          orderBy: { startTime: "asc" },
          take: EVENTS_LOADED,
        }),
        // A call set in another timezone can land on another day here, so
        // timed ones are read a little wider (dueOnDays) and calendarItems
        // puts each on its day for the viewer.
        prisma.task.findMany({
          where: { workspaceId, assigneeId: o.meId, status: "open", type: "sales_call", ...dueOnDays({ gte: dateOf(from), lt: dateOf(to) }) },
          select: { id: true, dueDate: true, dueTime: true, timezone: true, note: true, lead: { select: { id: true, name: true, company: true, email: true, isClient: true } } },
          orderBy: [{ dueDate: "asc" }, { dueTime: "asc" }],
          take: SALES_CALLS_LOADED,
        }),
      ]),
    ),
  );
  const events = reads.flatMap(([e]) => e);
  // The wider read can bring a call in twice when the ranges sit close.
  const calls = [...new Map(reads.flatMap(([, c]) => c).map((t) => [t.id, t])).values()];
  const people = await meetingPeople(workspaceId, o.visibleLeads, events);
  return calendarItems({ events, calls, people, now: o.now, tz });
}


const TASK_SELECT = {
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
  lead: { select: { id: true, name: true, company: true, campaign: true, phone: true } },
} as const;

// How an open to-do reads, the same words as the to-do list (today.tsx).
export function todoTitle(t: Pick<TodoTask, "type" | "note" | "lead">): string {
  if (!t.lead) return t.note ?? TASK_TYPE_LABEL[t.type] ?? "To-do";
  if (t.type === "cold_call") return `Call ${t.lead.name}`;
  if (t.type === "sales_call") return `Sales call: ${t.lead.name}`;
  if (t.type === "follow_up") return `Follow up with ${t.lead.name}`;
  return `${TASK_TYPE_LABEL[t.type] ?? "To-do"}: ${t.lead.name}`;
}

function todoDetail(t: TodoTask, meId: string): string | null {
  const by = t.createdBy && t.assignee && t.createdBy.id !== t.assignee.id ? `from ${t.createdBy.id === meId ? "you" : firstName(t.createdBy.name)}` : null;
  return [t.lead?.campaign ? `For ${t.lead.campaign}` : null, t.lead?.company, t.lead ? t.note : null, by].filter(Boolean).join(" · ") || null;
}

// A to-do opens its lead; one with no lead opens the viewer's own to-do
// list (todo=me: whoever hands out work would land on the team otherwise,
// one line per person, without this to-do in it).
const todoHref = (t: TodoTask) => (t.lead ? `/leads/${t.lead.id}` : "/today?todo=me#todo");

// Everything waiting on the viewer, most pressing first: what holds up a
// teammate or is already late, then today's work, then documents to move,
// then setting up. Each source only when it applies.
//   plan        today's to-dos (planDay); its late list may be only the
//               oldest ones, lateCount says how many there are
//   queueCount  today's cold calls with no time, all of them, for the one
//               queue row
//   phoneNotice ask for the phone number (the setup steps don't already)
export function rankNextSteps(o: {
  needs: NeedsYouData;
  plan: DayPlan;
  today: string;
  lateCount: number;
  queueCount: number;
  meId: string;
  phoneNotice: boolean;
  setup: GetStartedStep[];
}): { rows: NextStep[]; total: number } {
  const { needs, plan, today } = o;
  const steps: NextStep[] = [];
  const todo = (t: TodoTask): NextStep => ({ key: `todo-${t.id}`, tone: "due", title: todoTitle(t), detail: todoDetail(t, o.meId), when: t.dueTime ?? "Today", href: todoHref(t) });

  // 1. A teammate is waiting on the viewer's approval.
  for (const a of needs.approvals) steps.push({ key: `approve-${a.dealId}`, tone: "urgent", title: `Approve the contract for ${a.name}`, detail: a.service || null, when: null, href: `/deals/${a.dealId}` });

  // 2. Late to-dos, oldest first (planDay may have picked the oldest as next).
  const late = plan.next && dayOf(plan.next.dueDate) < today ? [plan.next, ...plan.late] : plan.late;
  for (const t of late) {
    const due = `Late, due ${shortDay(dayOf(t.dueDate))}${t.dueTime ? ` ${t.dueTime}` : ""}`;
    steps.push({ key: `late-${t.id}`, tone: "urgent", title: todoTitle(t), detail: [due, todoDetail(t, o.meId)].filter(Boolean).join(" · "), when: "Late", href: todoHref(t) });
  }

  // 3. Calls waiting to be told who they were with, or tried again.
  if (needs.callsToCheck > 0) steps.push({ key: "check-calls", tone: "due", title: `Check ${plural(needs.callsToCheck, "call", "calls")}`, detail: "Pick who it was with, or try again", when: null, href: "/calls" });

  // 4. Today: the next thing, what's set for a time, the other to-dos, and
  // the cold calls as one queue row however many there are (first when the
  // next thing is the top of the queue).
  const next = plan.next && dayOf(plan.next.dueDate) === today ? plan.next : null;
  const nextQueued = Boolean(next && next.type === "cold_call" && !next.dueTime);
  const queued = [...(nextQueued && next ? [next] : []), ...plan.queue];
  const queueLeft = Math.max(o.queueCount, queued.length);
  const names = queued.slice(0, 2).flatMap((t) => (t.lead ? [t.lead.name] : []));
  const queue: NextStep | null =
    queueLeft > 0 ? { key: "queue", tone: "due", title: `${plural(queueLeft, "call", "calls")} in your queue`, detail: names.length ? `Next: ${names.join(", ")}` : null, when: "Today", href: "/today?todo=me&queue=1" } : null;
  if (nextQueued && queue) steps.push(queue);
  else if (next) steps.push(todo(next));
  steps.push(...plan.scheduled.map(todo), ...plan.other.map(todo));
  if (!nextQueued && queue) steps.push(queue);

  // 5. Contracts to fill in or send.
  for (const d of needs.toSend.rows) {
    const fill = d.cta === "Fill in details";
    steps.push({ key: `send-${d.dealId}`, tone: "normal", title: fill ? `Fill in the contract for ${d.name}` : `Send the contract to ${d.name}`, detail: [d.label, d.service].filter(Boolean).join(" · "), when: null, href: d.href });
  }

  // 6. Proposals with no answer for 5 days, quietest first.
  for (const p of needs.reminders.rows) {
    steps.push({
      key: `remind-${p.dealId}`,
      tone: "normal",
      title: `Remind ${p.name} about the proposal`,
      detail: `Quiet for ${plural(p.quietDays, "day", "days")} · ${p.opened ? "Opened" : "Not opened"}`,
      when: null,
      href: `/deals/${p.dealId}`,
      remind: { dealId: p.dealId, contractId: p.contractId, to: p.to },
    });
  }

  // 7. Calls whose lead still has no name.
  if (needs.unnamed) steps.push({ key: "unnamed", tone: "normal", title: `Name ${plural(needs.unnamed.count, "call", "calls")}`, detail: `SealMe didn't hear who ${needs.unnamed.count === 1 ? "it was" : "they were"} with`, when: null, href: needs.unnamed.href });

  // 8. The phone number, when calls go through SealMe.
  if (o.phoneNotice) steps.push({ key: "phone", tone: "setup", title: "Add your phone number", detail: "One time, takes a minute. Then a tap on Call rings you and connects your client.", when: null, href: "/settings#phone" });

  // 9. What's left of the setup guide. "Look at this" steps (seenDone) only
  // tick off in the browser, so they'd never leave this list; optional ones
  // aren't for every team.
  for (const s of o.setup) if (!s.done && !s.optional && !s.seenDone) steps.push({ key: `setup-${s.id}`, tone: "setup", title: s.title, detail: s.hint || null, when: null, href: s.href });

  // Counted past what was read: the late to-dos beyond the oldest few, and
  // the proposals and contracts past what dashboardData lists.
  const unread = Math.max(0, o.lateCount - late.length) + needs.reminders.more + needs.toSend.more;
  return { rows: steps.slice(0, STEPS_SHOWN), total: steps.length + unread };
}

// The viewer's day in one sentence, the same words as the to-do list's.
export function daySentence(o: { left: number; late: number; meetings: number }): string {
  return [
    o.left > 0 ? `${plural(o.left, "to-do", "to-dos")} left today` : "Nothing left today",
    o.late > 0 ? `${n(o.late)} late` : null,
    o.meetings > 0 ? `${plural(o.meetings, "meeting", "meetings")} today` : null,
  ]
    .filter(Boolean)
    .join(", ");
}

// The viewer's open to-dos up to today, read on their clock: all of today's
// (up to TODAY_LOADED) and the oldest late ones, with how many there are
// of each counted in the database, so a long-forgotten queue of cold calls
// isn't loaded just to say "300 late".
async function loadTodos(o: { workspaceId: string; meId: string; tz: string; now: Date; today: string }) {
  const { tz, today } = o;
  const todayDate = dateOf(today);
  const tomorrowDate = dateOf(shiftDay(today, 1));
  const base = { workspaceId: o.workspaceId, assigneeId: o.meId, status: "open" };
  const [todays, oldest, groups] = await Promise.all([
    // Timed ones first (there are few), so a long queue of cold calls never
    // pushes today's sales call out of what's read; then the oldest.
    prisma.task.findMany({
      where: { ...base, ...dueOnDays({ gte: todayDate, lt: tomorrowDate }) },
      select: TASK_SELECT,
      orderBy: [{ dueTime: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
      take: TODAY_LOADED,
    }),
    prisma.task.findMany({ where: { ...base, ...dueOnDays({ lt: todayDate }) }, select: TASK_SELECT, orderBy: [{ dueDate: "asc" }, { dueTime: "asc" }], take: LATE_LOADED }),
    prisma.task.groupBy({ by: ["dueDate", "dueTime", "timezone", "type"], where: { ...base, ...dueOnDays({ lt: tomorrowDate }) }, _count: { _all: true } }),
  ]);
  // The two reads can overlap (timed to-dos are read a little wider).
  const open = [...new Map([...oldest, ...todays].map((t) => [t.id, t])).values()].map((t) => taskOnClock(t, tz)).filter((t) => t.dueDate < tomorrowDate);
  let late = 0;
  let left = 0;
  let queue = 0;
  for (const g of groups) {
    const { day } = taskInZone(g, tz);
    if (day < today) late += g._count._all;
    else if (day === today) {
      left += g._count._all;
      if (!g.dueTime && g.type === "cold_call") queue += g._count._all;
    }
  }
  return { plan: planDay({ open, now: o.now, today, tz }), late, left, queue };
}


export async function dashboardOverview(o: {
  workspaceId: string;
  me: UserWithRole;
  tz: string;
  now: Date;
  phone: boolean;
  cal?: string; // ?cal=YYYY-MM, validated; anything else means the current month
  setup: GetStartedStep[]; // the setup guide steps this person can do (from getStartedSteps), [] on the phone app
}): Promise<DashboardOverview> {
  const { workspaceId, me, tz, now, phone } = o;
  // Opening the Dashboard also asks Google for new meetings, at most every
  // 10 minutes (syncCalendarIfDue never throws).
  after(() => syncCalendarIfDue(workspaceId));

  const today = dayInZone(now, tz);
  const month = calendarMonthOf(o.cal, today);
  const grid = calendarGrid(month, today);
  const gridEnd = shiftDay(grid[grid.length - 1].day, 1);
  const todayInGrid = today >= grid[0].day && today < gridEnd;
  const [{ canViewAll }, access] = await Promise.all([dealVisibilityFilter(me), leadAccess(me)]);

  const [numbers, items, todos, data] = await Promise.all([
    loadNumbers({ workspaceId, me, canViewAll, tz, today }),
    loadCalendarItems({
      workspaceId,
      meId: me.id,
      visibleLeads: access.where,
      tz,
      now,
      // Today too when another month is open: the sentence counts today's meetings.
      ranges: todayInGrid ? [[grid[0].day, gridEnd]] : [[grid[0].day, gridEnd], [today, shiftDay(today, 1)]],
    }),
    loadTodos({ workspaceId, meId: me.id, tz, now, today }),
    // Waiting on an answer isn't on the Dashboard any more (it's on /today).
    dashboardData({ workspaceId, me, tz, now, phone, waiting: false }),
  ]);

  // The setup guide stays on the computer, like contracts (see phone-app.ts).
  const setup = phone ? [] : o.setup;
  // The guide already asks for the phone number when it's one of its steps; once is enough.
  const phoneNotice = phoneCallsEnabled() && !me.phoneVerifiedAt && !setup.some((s) => s.id === "phone" && !s.done);
  const nextSteps = rankNextSteps({ needs: data.needs, plan: todos.plan, today, lateCount: todos.late, queueCount: todos.queue, meId: me.id, phoneNotice, setup });

  return {
    metrics: numbers.metrics,
    chart: numbers.chart,
    calendar: calendarOf({ month, grid, today, items }),
    nextSteps,
    sentence: daySentence({ left: todos.left, late: todos.late, meetings: (items[today] ?? []).filter((i) => !i.over).length }),
  };
}
