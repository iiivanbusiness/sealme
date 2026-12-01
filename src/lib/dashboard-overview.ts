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
import { dashboardData, whoName, type NeedsYouData } from "@/lib/dashboard-data";
import { phoneCallsEnabled } from "@/lib/phone-calls";
import { syncCalendarIfDue } from "@/lib/google-calendar";
import { reportError } from "@/lib/error-report";
import type { GetStartedStep } from "@/lib/get-started";
import { PHONE_CALL_MINUTES } from "@/lib/plan-usage";
import { avatarOf } from "@/lib/avatar";
import { docStatus } from "@/lib/doc-status";
import { docDate } from "@/lib/call-docs";
import { dayLabel } from "@/lib/day-label";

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
  foot: string | null; // the folder's small line: "vs 33 before" (calls, proposals, signed), "from 7 contracts" (value); null when nothing fits
  reps: { shown: MetricRep[]; more: number }; // who brought this window's number, most first, up to 3 shown; empty when none
};
// A teammate in a metric's avatar stack. initials/color from avatarOf(name, id) in src/lib/avatar.ts.
export type MetricRep = { id: string; name: string; initials: string; color: string };
export type ChartPoint = { day: string; label: string; calls: number; minutes: number }; // day = YYYY-MM-DD on the viewer's clock, label "Nov 14"; minutes = processed call minutes that day (plan-usage rule)
export type ChartRate = {
  label: string;
  value: string;
  delta: { label: string; dir: "up" | "down" | "flat" } | null;
  hint: string;
  note: string | null; // small chip text when there's no delta to show, e.g. Win rate "7 of 17"; null otherwise
};
export type ActivityChart = {
  points: ChartPoint[]; // 30 points
  total: number; // calls in the window
  minutesTotal: number; // minutes in the window
  averageCall: string | null; // "16 min": minutes / calls that have minutes; null when none
  rates: ChartRate[]; // exactly [Opened, Win rate]
};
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
// Which Next steps tab a row also shows under (every row shows under All):
// late = late-*; papers = approve-*, send-*, remind-*; calls = check-calls, unnamed.
export type NextStepGroup = "late" | "papers" | "calls";
export type NextStepIcon = "todo" | "phone" | "shield" | "doc" | "send" | "wave" | "gear";
export type NextStep = {
  key: string;
  tone: NextStepTone;
  title: string; // "Approve the contract for Acme", "Follow up with Jane Doe"
  detail: string | null; // one short line: "Late, due Nov 28 · Acme", "Quiet for 6 days · Opened"
  when: string | null; // a short tag on the right: "14:00", "Late", "Today"; null when nothing fits
  href: string;
  remind?: { dealId: string; contractId: string; to: string | null }; // proposal reminder rows: one-tap Send reminder
  group: NextStepGroup | null; // null = only under All (today's to-dos, queue, setup, phone)
  icon: NextStepIcon; // cold/sales call -> phone, follow-up/other to-do -> todo, approve -> shield, send -> doc, remind -> send, check-calls/unnamed -> wave, setup/phone -> gear
  taskId: string | null; // set only on to-do rows (todo-*, late-*): the only rows that can be ticked and marked done
  lead: { name: string; initials: string; color: string; href: string | null } | null; // who it's about; null for queue, check-calls, setup
  due: { label: string; tone: "urgent" | "due" | "quiet" } | null; // late: "Nov 28" urgent; today: "14:00"/"Today" due; approvals with dueAt: "Dec 2" quiet; else null
  action: string; // the row button: "Review", "Open", "Check", the send row's cta, "Remind", "Name", "Start", the setup step's cta
};
// The last few proposals and contracts, drawn as paper on the Dashboard.
export type PaperCard = {
  id: string; // deal id
  href: string; // "/deals/<id>"
  kind: "Proposal" | "Contract";
  title: string; // contract template name, else deal template name, else the service
  client: string; // lead or client company, else the person's name
  amount: string | null; // Deal.feeDisplay, null when empty
  status: { label: string; tone: "good" | "new" | "due" | "urgent" | "quiet" }; // from docStatus (src/lib/doc-status.ts)
  when: string | null; // from docDate (src/lib/call-docs.ts), e.g. "Sent Nov 28"
  opened: boolean; // the client opened it (Contract.viewedAt)
  validUntil: string | null; // "Valid until Dec 12": only when Contract.expiresAt is set
  signers: { client: string | null; us: string | null }; // names written on the signature lines once that side signed; null = blank line
  sealed: boolean; // signed
  signHere: boolean; // a sent contract (never a proposal) waiting on the client, while its link works
  draft: boolean; // no contract yet, contract still a draft, or the deal is processing / missing_info / ready
};
export type DashboardOverview = {
  metrics: Metric[]; // always 4, in the order calls, proposals, signed, value
  chart: ActivityChart;
  calendar: CalendarMonth;
  papers: PaperCard[]; // up to 5, most recently updated first; same visibility as the numbers
  nextSteps: {
    rows: NextStep[]; // ranked, capped at 50
    total: number; // all of them
    counts: { late: number; papers: number; calls: number }; // per tab, real counts (late = todos.late; papers = approvals + to send + reminders incl. "more"; calls = rows in the calls group)
  };
  sentence: string; // the viewer's day: "3 to-dos left today, 1 late, 2 meetings today" / "Nothing left today"
  sentenceParts: { meetings: number; late: number; left: number }; // the same numbers, so the header can bold them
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
// The avatars on a number's card: this many, then "+N".
const REPS_SHOWN = 3;
// The proposals and contracts drawn as paper.
const PAPERS_SHOWN = 5;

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

// What one day of calls adds up to: how many, their minutes (the plan's
// rule, see plan-usage.ts), and how many had minutes at all (written-up
// calls with a transcript), for the average call.
export type DayCalls = { calls: number; minutes: number; timed: number };

// Calls and minutes per day for the window's days. A call stamped a little
// ahead (a clock off on the rep's computer) counts on the last day, like
// Analytics' last bucket; one before the first day (see callsPerDay's
// fallback) on the first.
export function chartPoints(perDay: Map<string, Pick<DayCalls, "calls" | "minutes">>, days: string[]): ChartPoint[] {
  const points = days.map((day) => ({ day, label: shortDay(day), calls: 0, minutes: 0 }));
  const at = new Map(days.map((day, i) => [day, i]));
  for (const [day, d] of perDay) {
    const i = at.get(day) ?? (day < days[0] ? 0 : days.length - 1);
    points[i].calls += d.calls;
    points[i].minutes += d.minutes;
  }
  return points;
}

// "16 min": the minutes over the calls that had any, rounded. Null when no
// call had minutes (none written up yet, or only outcomes logged by another
// dialer).
export function averageCall(minutes: number, timed: number): string | null {
  return timed > 0 && minutes > 0 ? `${n(Math.max(1, Math.round(minutes / timed)))} min` : null;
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
// Minutes go by the plan's rule (minutesUsedThisMonth): only a written-up
// call with a transcript uses any. They're counted on the day the call
// started, so the chart's total can differ a little from the plan's meter,
// which counts a call in the month it was written up.
async function callsPerDay(o: { workspaceId: string; userId: string | null; since: Date; tz: string }): Promise<Map<string, DayCalls>> {
  const run = (tz: string) => prisma.$queryRaw<{ day: string; calls: number; minutes: number; timed: number }[]>`
    SELECT to_char((pc."startedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz}, 'YYYY-MM-DD') AS "day", COUNT(*)::int AS "calls",
           COALESCE(SUM(CASE WHEN pc."status" = 'processed' AND length(pc."transcript") > 0 THEN ${PHONE_CALL_MINUTES} ELSE 0 END), 0)::int AS "minutes",
           COUNT(*) FILTER (WHERE pc."status" = 'processed' AND length(pc."transcript") > 0)::int AS "timed"
      FROM "PhoneCall" pc
     WHERE pc."workspaceId" = ${o.workspaceId}
       AND pc."status" IN (${Prisma.join(COUNTED_CALL_STATUSES)})
       AND pc."startedAt" >= ${o.since}
       ${o.userId ? Prisma.sql`AND pc."userId" = ${o.userId}` : Prisma.empty}
     GROUP BY 1
  `;
  let rows: { day: string; calls: number; minutes?: number | null; timed?: number | null }[];
  try {
    rows = await run(o.tz);
  } catch (err) {
    if (o.tz === "UTC") throw err;
    void reportError(err, "Dashboard calls per day", { workspaceId: o.workspaceId, tz: o.tz });
    rows = await run("UTC");
  }
  return new Map(rows.map((r) => [r.day, { calls: Number(r.calls), minutes: Number(r.minutes ?? 0), timed: Number(r.timed ?? 0) }]));
}

// What the numbers and the paper strip count: the workspace's deals, not
// trashed, not imported (old contracts brought in from a spreadsheet), and
// for whoever doesn't see every deal, only the ones they own.
function dealScopeOf(workspaceId: string, meId: string, canViewAll: boolean): Prisma.DealWhereInput {
  return { workspaceId, trashedAt: null, source: { not: "import" }, ...(canViewAll ? {} : { ownerId: meId }) };
}

// The people behind a number, most first, as the card's avatar stack: up to
// REPS_SHOWN, then how many more. Each person's scores are compared in turn
// (the Value card: value in its currency, then contracts), a tie by name.
// No one (a call another dialer logged, a deal with no owner) adds to the
// number but not to the stack.
export function repStack(scores: Map<string, number[]>, names: Map<string, string>): Metric["reps"] {
  const ranked = [...scores]
    .filter(([id, score]) => names.has(id) && score.some((v) => v > 0))
    .sort(([a, x], [b, y]) => {
      for (let i = 0; i < Math.max(x.length, y.length); i++) if ((y[i] ?? 0) !== (x[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0);
      return names.get(a)!.localeCompare(names.get(b)!);
    });
  return {
    shown: ranked.slice(0, REPS_SHOWN).map(([id]) => {
      const name = names.get(id)!;
      return { id, name, ...avatarOf(name, id) };
    }),
    more: Math.max(0, ranked.length - REPS_SHOWN),
  };
}

// One score per person from rows that each belong to someone (or no one).
function tally<T>(rows: T[], idOf: (row: T) => string | null | undefined, score: (row: T) => number[]): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (const row of rows) {
    const id = idOf(row);
    if (!id) continue;
    const add = score(row);
    const sum = out.get(id) ?? [];
    out.set(id, add.map((v, i) => v + (sum[i] ?? 0)));
  }
  return out;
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

  const dealScope = dealScopeOf(workspaceId, me.id, canViewAll);
  const proposals: Prisma.DealWhereInput = { ...dealScope, kind: "proposal" };
  const contracts: Prisma.DealWhereInput = { ...dealScope, kind: { not: "proposal" } };
  const callScope: Prisma.PhoneCallWhereInput = { workspaceId, ...(canViewAll ? {} : { userId: me.id }), status: { in: COUNTED_CALL_STATUSES } };
  // Signed means fully signed: signedAt alone is set as soon as the client
  // signs, while a countersignature can still be missing.
  const signedIn = (signedAt: { gte: Date; lt?: Date }) =>
    prisma.contract.findMany({ where: { status: "signed", signedAt, deal: contracts }, select: { signedAt: true, deal: { select: { feeDisplay: true, ownerId: true } } }, take: SIGNED_LOADED });

  // Who brought each number, for the cards' avatars. Only a team needs
  // asking: everyone else sees just their own calls and deals, so the one
  // face is theirs. Names include people who left, their calls still count.
  const [perDay, callsPrev, proposalsCur, proposalsPrev, contractsCur, contractsPrev, openedCur, openedPrev, signedCur, signedPrev, callsBy, proposalsBy, people] = await Promise.all([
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
    canViewAll ? prisma.phoneCall.groupBy({ by: ["userId"], where: { ...callScope, startedAt: cur }, _count: { _all: true } }) : null,
    // The same proposals as the count above, by who owns them.
    canViewAll ? prisma.deal.groupBy({ by: ["ownerId"], where: { ...proposals, contract: { is: { sentAt: cur } } }, _count: { _all: true } }) : null,
    canViewAll ? prisma.user.findMany({ where: { workspaceId }, select: { id: true, name: true } }) : [{ id: me.id, name: me.name }],
  ]);

  const points = chartPoints(perDay, days);
  const calls = points.reduce((s, p) => s + p.calls, 0);
  const minutesTotal = points.reduce((s, p) => s + p.minutes, 0);
  const timed = [...perDay.values()].reduce((s, d) => s + d.timed, 0);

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

  // The avatars: calls by who made them, proposals and contracts by who
  // owns the deal, the value by how much each signed in the card's currency
  // (then how many contracts, for one signed only in another currency).
  const names = new Map(people.map((u) => [u.id, u.name]));
  const own = (count: number) => new Map(count > 0 ? [[me.id, [count]]] : []);
  const feeCurrency = feeCurrencies(signed.map((s) => s.fee));
  const reps = {
    calls: repStack(callsBy ? tally(callsBy, (g) => g.userId, (g) => [g._count._all]) : own(calls), names),
    proposals: repStack(proposalsBy ? tally(proposalsBy, (g) => g.ownerId, (g) => [g._count._all]) : own(proposalsCur), names),
    signed: repStack(tally(signedCur, (c) => c.deal.ownerId, () => [1]), names),
    value: repStack(tally(signedCur.map((c, i) => ({ c, i })), ({ c }) => c.deal.ownerId, ({ c, i }) => [feeCurrency[i] === currency ? parseFee(c.deal.feeDisplay) : 0, 1]), names),
  };
  // The card's foot: the number it's compared with, said plainly (nothing
  // when both are nothing), and for the value how many contracts make it.
  const before = (now: number, then: number) => (now === 0 && then === 0 ? null : `vs ${n(then)} before`);

  const metrics: Metric[] = [
    {
      key: "calls",
      label: "Calls",
      value: n(calls),
      delta: delta(calls, callsPrev),
      sub: null,
      visual: { kind: "bars", values: points.slice(-BAR_DAYS).map((p) => p.calls) },
      highlight: false,
      foot: before(calls, callsPrev),
      reps: reps.calls,
    },
    {
      key: "proposals",
      label: "Proposals sent",
      value: n(proposalsCur),
      delta: delta(proposalsCur, proposalsPrev),
      sub: null,
      visual: { kind: "icon", icon: "proposal" },
      highlight: false,
      foot: before(proposalsCur, proposalsPrev),
      reps: reps.proposals,
    },
    {
      key: "signed",
      label: "Contracts signed",
      value: n(signedCur.length),
      delta: delta(signedCur.length, signedPrev.length),
      sub: null,
      visual: { kind: "icon", icon: "signed" },
      highlight: false,
      foot: before(signedCur.length, signedPrev.length),
      reps: reps.signed,
    },
    {
      key: "value",
      label: "Value signed",
      value: formatMoney(valueNow, currency, { short: true }),
      delta: delta(valueNow, valueBefore),
      sub: others.length ? `+ ${others.map((g) => formatMoney(g.total, g.currency, { short: true })).join(", ")}` : null,
      visual: { kind: "line", values: cumulativeValue(signed, currency, days, tz) },
      highlight: true,
      foot: signedCur.length > 0 ? `from ${plural(signedCur.length, "contract", "contracts")}` : null,
      reps: reps.value,
    },
  ];

  // Opened: of everything sent in the window, how much the client opened.
  // Win rate: contracts signed in the window out of contracts sent in it,
  // with both numbers said beside it ("7 of 17") unless the rate was capped
  // at 100% (more signed than went out in the window: the numbers would
  // say something else than the rate).
  const opened = percentOf(openedCur, proposalsCur + contractsCur);
  const openedBefore = percentOf(openedPrev, proposalsPrev + contractsPrev);
  const won = percentOf(signedCur.length, contractsCur);
  const wonBefore = percentOf(signedPrev.length, contractsPrev);
  const rates: ChartRate[] = [
    { label: "Opened", value: opened === null ? "-" : `${opened}%`, delta: pointsDelta(opened, openedBefore), hint: "Proposals and contracts sent in the last 30 days that the client opened.", note: null },
    {
      label: "Win rate",
      value: won === null ? "-" : `${won}%`,
      delta: pointsDelta(won, wonBefore),
      hint: "Contracts signed in the last 30 days, out of the contracts sent in the same days.",
      note: contractsCur > 0 && signedCur.length <= contractsCur ? `${n(signedCur.length)} of ${n(contractsCur)}` : null,
    },
  ];

  return { metrics, chart: { points, total: calls, minutesTotal, averageCall: averageCall(minutesTotal, timed), rates } satisfies ActivityChart };
}

// The paper strip: the last few proposals and contracts anyone touched,
// counted the same as the numbers (dealScopeOf). Only what the cards show
// is read: never the contract's snapshot or a transcript.
const PAPER_SELECT = {
  id: true,
  kind: true,
  service: true,
  feeDisplay: true,
  status: true,
  createdAt: true,
  client: { select: { name: true, company: true } },
  lead: { select: { name: true, company: true } },
  template: { select: { name: true } },
  contract: {
    select: {
      status: true,
      sentAt: true,
      signedAt: true,
      viewedAt: true,
      expiresAt: true,
      signerName: true,
      template: { select: { name: true } },
      // Our side's first signature, once it's in.
      signers: { where: { status: "signed" }, orderBy: { order: "asc" }, take: 1, select: { name: true } },
    },
  },
} satisfies Prisma.DealSelect;

export type PaperDeal = Prisma.DealGetPayload<{ select: typeof PAPER_SELECT }>;

function loadPapers(where: Prisma.DealWhereInput) {
  return prisma.deal.findMany({ where, orderBy: { updatedAt: "desc" }, take: PAPERS_SHOWN, select: PAPER_SELECT });
}

const PAPER_TONE: Record<string, PaperCard["status"]["tone"]> = {
  "chip-success": "good",
  "chip-active": "new",
  "chip-warn": "due",
  "chip-danger": "urgent",
  "chip-neutral": "quiet",
};

// When the paper got where it is, on the viewer's clock, from docDate. The
// chip already names the moment for a signed, opened, sent or run-out one,
// so the day says it alone ("Nov 29"); otherwise the day says what it is
// ("Sent Nov 27" for one partly signed, "Created Nov 30" for a draft).
// Today and yesterday by name.
export function paperWhen(deal: Pick<PaperDeal, "status" | "createdAt" | "contract">, tz: string, now: Date): string {
  const date = docDate(deal);
  const day = dayInZone(date, tz);
  const today = dayInZone(now, tz);
  const named = day === today ? "today" : day === shiftDay(today, -1) ? "yesterday" : null;
  const said = (verb: string | null) => (verb ? `${verb} ${named ?? dayLabel(date, tz, now)}` : named ? named[0].toUpperCase() + named.slice(1) : dayLabel(date, tz, now));
  const c = deal.contract;
  if (!c || deal.status === "processing" || deal.status === "extraction_failed") return said("Created");
  if (["signed", "sent", "expired"].includes(c.status)) return said(null);
  if (c.sentAt && date.getTime() === c.sentAt.getTime()) return said("Sent");
  return said("Created");
}

// One proposal or contract as the strip draws it.
export function paperCard(deal: PaperDeal, tz: string, now: Date): PaperCard {
  const c = deal.contract;
  const status = docStatus(deal);
  const real = (v: string | null | undefined) => v?.trim() || null;
  return {
    id: deal.id,
    href: `/deals/${deal.id}`,
    kind: deal.kind === "proposal" ? "Proposal" : "Contract",
    title: real(c?.template?.name) ?? real(deal.template?.name) ?? real(deal.service) ?? (deal.kind === "proposal" ? "Proposal" : "Contract"),
    client: real(deal.lead?.company) ?? real(deal.client.company) ?? whoName(deal.lead?.name, deal.client.name),
    amount: real(deal.feeDisplay),
    status: { label: status.label, tone: PAPER_TONE[status.chip] ?? "quiet" },
    when: paperWhen(deal, tz, now),
    opened: Boolean(c?.viewedAt),
    // Only while the link can still be signed: a partly signed contract
    // stays open for our side past it, and a signed one is done.
    validUntil: c?.status === "sent" && c.expiresAt && c.expiresAt.getTime() > now.getTime() ? `Valid until ${dayLabel(c.expiresAt, tz, now)}` : null,
    signers: {
      client: c?.signedAt ? real(c.signerName) : null,
      us: real(c?.signers[0]?.name),
    },
    sealed: c?.status === "signed",
    // Only while the client's line is still blank and the link still works:
    // a partly signed contract has the client's name on that line already.
    signHere: deal.kind !== "proposal" && c?.status === "sent" && (!c.expiresAt || c.expiresAt.getTime() > now.getTime()),
    draft: !c || c.status === "draft" || ["processing", "missing_info", "ready"].includes(deal.status),
  };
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

// Who a row is about, with their avatar: a lead's colour stays the lead's
// (seeded by its id), a document with no lead goes by its name.
const leadOf = (name: string, leadId: string | null): NextStep["lead"] => ({ name, ...avatarOf(name, leadId ?? name), href: leadId ? `/leads/${leadId}` : null });
const taskLead = (t: TodoTask) => (t.lead ? leadOf(t.lead.name, t.lead.id) : null);
const taskIcon = (t: TodoTask): NextStepIcon => (t.type === "cold_call" || t.type === "sales_call" ? "phone" : "todo");

// Everything waiting on the viewer, most pressing first: what holds up a
// teammate or is already late, then today's work, then documents to move,
// then setting up. Each source only when it applies.
//   plan        today's to-dos (planDay); its late list may be only the
//               oldest ones, lateCount says how many there are
//   queueCount  today's cold calls with no time, all of them, for the one
//               queue row
//   phoneNotice ask for the phone number (the setup steps don't already)
//   tz          the viewer's zone, for the day an approval is due
// Only to-do rows (todo-*, late-*) carry a taskId: they're the only ones
// that can be ticked off. An approval can send the contract, a reminder
// sends an email, and the others need a choice made on their own page.
export function rankNextSteps(o: {
  needs: NeedsYouData;
  plan: DayPlan;
  today: string;
  tz: string;
  lateCount: number;
  queueCount: number;
  meId: string;
  phoneNotice: boolean;
  setup: GetStartedStep[];
}): DashboardOverview["nextSteps"] {
  const { needs, plan, today } = o;
  const steps: NextStep[] = [];
  const none = { group: null, taskId: null, lead: null, due: null } as const;
  const todo = (t: TodoTask): NextStep => ({
    key: `todo-${t.id}`,
    tone: "due",
    title: todoTitle(t),
    detail: todoDetail(t, o.meId),
    when: t.dueTime ?? "Today",
    href: todoHref(t),
    group: null,
    icon: taskIcon(t),
    taskId: t.id,
    lead: taskLead(t),
    due: { label: t.dueTime ?? "Today", tone: "due" },
    action: "Open",
  });
  // An approval's deadline, when one was set: late is urgent, today due.
  const approvalDue = (at: Date | null): NextStep["due"] => {
    if (!at) return null;
    const day = dayInZone(at, o.tz);
    return { label: day === today ? "Today" : shortDay(day), tone: day < today ? "urgent" : day === today ? "due" : "quiet" };
  };

  // 1. A teammate is waiting on the viewer's approval.
  for (const a of needs.approvals)
    steps.push({
      key: `approve-${a.dealId}`,
      tone: "urgent",
      title: `Approve the contract for ${a.name}`,
      detail: a.service || null,
      when: null,
      href: `/deals/${a.dealId}`,
      group: "papers",
      icon: "shield",
      taskId: null,
      lead: leadOf(a.name, a.leadId),
      due: approvalDue(a.dueAt),
      action: "Review",
    });

  // 2. Late to-dos, oldest first (planDay may have picked the oldest as next).
  const late = plan.next && dayOf(plan.next.dueDate) < today ? [plan.next, ...plan.late] : plan.late;
  for (const t of late) {
    const dueDay = shortDay(dayOf(t.dueDate));
    const due = `Late, due ${dueDay}${t.dueTime ? ` ${t.dueTime}` : ""}`;
    steps.push({
      key: `late-${t.id}`,
      tone: "urgent",
      title: todoTitle(t),
      detail: [due, todoDetail(t, o.meId)].filter(Boolean).join(" · "),
      when: "Late",
      href: todoHref(t),
      group: "late",
      icon: taskIcon(t),
      taskId: t.id,
      lead: taskLead(t),
      due: { label: dueDay, tone: "urgent" },
      action: "Open",
    });
  }

  // 3. Calls waiting to be told who they were with, or tried again.
  if (needs.callsToCheck > 0)
    steps.push({ key: "check-calls", tone: "due", title: `Check ${plural(needs.callsToCheck, "call", "calls")}`, detail: "Pick who it was with, or try again", when: null, href: "/calls", ...none, group: "calls", icon: "wave", action: "Check" });

  // 4. Today: the next thing, what's set for a time, the other to-dos, and
  // the cold calls as one queue row however many there are (first when the
  // next thing is the top of the queue).
  const next = plan.next && dayOf(plan.next.dueDate) === today ? plan.next : null;
  const nextQueued = Boolean(next && next.type === "cold_call" && !next.dueTime);
  const queued = [...(nextQueued && next ? [next] : []), ...plan.queue];
  const queueLeft = Math.max(o.queueCount, queued.length);
  const names = queued.slice(0, 2).flatMap((t) => (t.lead ? [t.lead.name] : []));
  const queue: NextStep | null =
    queueLeft > 0
      ? {
          key: "queue",
          tone: "due",
          title: `${plural(queueLeft, "call", "calls")} in your queue`,
          detail: names.length ? `Next: ${names.join(", ")}` : null,
          when: "Today",
          href: "/today?todo=me&queue=1",
          ...none,
          icon: "phone",
          due: { label: "Today", tone: "due" },
          action: "Start",
        }
      : null;
  if (nextQueued && queue) steps.push(queue);
  else if (next) steps.push(todo(next));
  steps.push(...plan.scheduled.map(todo), ...plan.other.map(todo));
  if (!nextQueued && queue) steps.push(queue);

  // 5. Contracts to fill in or send.
  for (const d of needs.toSend.rows) {
    const fill = d.cta === "Fill in details";
    steps.push({
      key: `send-${d.dealId}`,
      tone: "normal",
      title: fill ? `Fill in the contract for ${d.name}` : `Send the contract to ${d.name}`,
      detail: [d.label, d.service].filter(Boolean).join(" · "),
      when: null,
      href: d.href,
      ...none,
      group: "papers",
      icon: "doc",
      lead: leadOf(d.name, d.leadId),
      action: d.cta,
    });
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
      ...none,
      group: "papers",
      icon: "send",
      lead: leadOf(p.name, p.leadId),
      action: "Remind",
    });
  }

  // 7. Calls whose lead still has no name (so no one to show yet).
  if (needs.unnamed)
    steps.push({
      key: "unnamed",
      tone: "normal",
      title: `Name ${plural(needs.unnamed.count, "call", "calls")}`,
      detail: `SealMe didn't hear who ${needs.unnamed.count === 1 ? "it was" : "they were"} with`,
      when: null,
      href: needs.unnamed.href,
      ...none,
      group: "calls",
      icon: "wave",
      action: "Name",
    });

  // 8. The phone number, when calls go through SealMe.
  if (o.phoneNotice)
    steps.push({
      key: "phone",
      tone: "setup",
      title: "Add your phone number",
      detail: "One time, takes a minute. Then a tap on Call rings you and connects your client.",
      when: null,
      href: "/settings#phone",
      ...none,
      icon: "gear",
      action: "Add number",
    });

  // 9. What's left of the setup guide. "Look at this" steps (seenDone) only
  // tick off in the browser, so they'd never leave this list; optional ones
  // aren't for every team.
  for (const s of o.setup)
    if (!s.done && !s.optional && !s.seenDone) steps.push({ key: `setup-${s.id}`, tone: "setup", title: s.title, detail: s.hint || null, when: null, href: s.href, ...none, icon: "gear", action: s.cta });

  // Counted past what was read: the late to-dos beyond the oldest few, and
  // the proposals and contracts past what dashboardData lists. The tabs
  // count the same way: every late to-do, every document waiting on the
  // viewer, and the call rows.
  const unread = Math.max(0, o.lateCount - late.length) + needs.reminders.more + needs.toSend.more;
  const counts = {
    late: Math.max(o.lateCount, late.length),
    papers: needs.approvals.length + needs.toSend.rows.length + needs.toSend.more + needs.reminders.rows.length + needs.reminders.more,
    calls: steps.filter((s) => s.group === "calls").length,
  };
  return { rows: steps.slice(0, STEPS_SHOWN), total: steps.length + unread, counts };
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

  const [numbers, items, todos, data, papers] = await Promise.all([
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
    // Proposals and contracts stay on the computer (see phone-app.ts): the
    // iPhone app doesn't show the strip, so it isn't read there.
    phone ? [] : loadPapers(dealScopeOf(workspaceId, me.id, canViewAll)),
  ]);

  // The setup guide stays on the computer, like contracts (see phone-app.ts).
  const setup = phone ? [] : o.setup;
  // The guide already asks for the phone number when it's one of its steps; once is enough.
  const phoneNotice = phoneCallsEnabled() && !me.phoneVerifiedAt && !setup.some((s) => s.id === "phone" && !s.done);
  const nextSteps = rankNextSteps({ needs: data.needs, plan: todos.plan, today, tz, lateCount: todos.late, queueCount: todos.queue, meId: me.id, phoneNotice, setup });
  const sentenceParts = { meetings: (items[today] ?? []).filter((i) => !i.over).length, late: todos.late, left: todos.left };

  return {
    metrics: numbers.metrics,
    chart: numbers.chart,
    calendar: calendarOf({ month, grid, today, items }),
    papers: papers.map((d) => paperCard(d, tz, now)),
    nextSteps,
    sentence: daySentence(sentenceParts),
    sentenceParts,
  };
}
