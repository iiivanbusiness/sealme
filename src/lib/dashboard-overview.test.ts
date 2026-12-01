import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@/generated/prisma/client";

const { prisma, view, flags, after, sync, dashboardData } = vi.hoisted(() => ({
  // Whether the viewer sees every deal (an owner or manager) or only their own.
  view: { canViewAll: true },
  flags: { phoneCalls: false },
  after: vi.fn(),
  sync: vi.fn(),
  dashboardData: vi.fn(),
  prisma: {
    $queryRaw: vi.fn(),
    phoneCall: { count: vi.fn(), groupBy: vi.fn() },
    contract: { count: vi.fn(), findMany: vi.fn() },
    deal: { groupBy: vi.fn(), findMany: vi.fn() },
    user: { findMany: vi.fn() },
    calendarEvent: { findMany: vi.fn() },
    task: { findMany: vi.fn(), groupBy: vi.fn() },
    lead: { findMany: vi.fn() },
  },
}));
vi.mock("@/lib/db", () => ({ prisma }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/server", () => ({ after }));
vi.mock("@/lib/google-calendar", () => ({ syncCalendarIfDue: sync }));
vi.mock("@/lib/dashboard-data", async (importOriginal) => ({ ...(await importOriginal<typeof import("./dashboard-data")>()), dashboardData }));
vi.mock("@/lib/deal-visibility", () => ({
  dealVisibilityFilter: async () => (view.canViewAll ? { where: {}, canViewAll: true, userId: "u1" } : { where: { OR: [{ ownerId: "u1" }, { ownerId: null }] }, canViewAll: false, userId: "u1" }),
}));
vi.mock("@/lib/lead-visibility", () => ({
  leadAccess: async () => (view.canViewAll ? { where: {}, canViewAll: true, canAssign: true, userId: "u1" } : { where: { OR: [{ ownerId: "u1" }] }, canViewAll: false, canAssign: false, userId: "u1" }),
}));
vi.mock("@/lib/phone-calls", () => ({ phoneCallsEnabled: () => flags.phoneCalls }));
vi.mock("@/lib/error-report", () => ({ reportError: async () => {} }));
vi.mock("@/lib/cold-call", () => ({ NEW_LEAD_NAME: "New lead from a call", PLACEHOLDER_CLIENT: "New client" }));

import {
  averageCall,
  calendarGrid,
  calendarItems,
  calendarMonthOf,
  chartPoints,
  cumulativeValue,
  dashboardCalendar,
  dashboardOverview,
  daySentence,
  delta,
  percentOf,
  pointsDelta,
  paperCard,
  rankNextSteps,
  repStack,
  shiftDay,
  todoTitle,
  type CalendarEventRow,
  type PaperDeal,
  type SalesCallRow,
} from "./dashboard-overview";
import { avatarOf } from "./avatar";
import { planDay, type TodoTask } from "./todo";
import type { NeedsYouData } from "./dashboard-data";
import type { MeetingPerson } from "./meeting-person";
import type { GetStartedStep } from "./get-started";

// Saturday Nov 14, 12:00 in New York (EST, five hours behind UTC).
const NOW = new Date("2026-11-14T17:00:00Z");
const TZ = "America/New_York";
const TODAY = "2026-11-14";
const me = { id: "u1", name: "Ana Diaz", phoneVerifiedAt: null } as never;

const noNeeds = (): NeedsYouData => ({ reminders: { rows: [], more: 0 }, toSend: { rows: [], more: 0 }, approvals: [], unnamed: null, callsToCheck: 0 });

let ids = 0;
function task(o: Partial<TodoTask> & { day?: string; leadName?: string | null; company?: string | null } = {}): TodoTask {
  const id = o.id ?? `t${++ids}`;
  const leadName = o.leadName === undefined ? `Lead ${id}` : o.leadName;
  return {
    id,
    type: o.type ?? "follow_up",
    status: "open",
    dueDate: new Date(`${o.day ?? TODAY}T00:00:00Z`),
    dueTime: o.dueTime ?? null,
    timezone: o.timezone ?? TZ,
    priority: o.priority ?? "normal",
    note: o.note ?? null,
    completedAt: null,
    createdAt: o.createdAt ?? new Date(`2026-11-01T00:00:00Z`),
    assignee: o.assignee === undefined ? { id: "u1", name: "Ana Diaz" } : o.assignee,
    createdBy: o.createdBy === undefined ? { id: "u1", name: "Ana Diaz" } : o.createdBy,
    lead: leadName === null ? null : { id: `L-${id}`, name: leadName, company: o.company ?? null, campaign: null, phone: null },
  };
}

describe("How a number moved", () => {
  it("says the change in whole percent, New from nothing, and nothing for nothing", () => {
    expect(delta(12, 10)).toEqual({ label: "+20%", dir: "up" });
    expect(delta(8, 10)).toEqual({ label: "-20%", dir: "down" });
    expect(delta(0, 4)).toEqual({ label: "-100%", dir: "down" });
    expect(delta(10, 10)).toEqual({ label: "0%", dir: "flat" });
    // Rounds to 0: no sign, nothing to color.
    expect(delta(1001, 1000)).toEqual({ label: "0%", dir: "flat" });
    expect(delta(999, 1000)).toEqual({ label: "0%", dir: "flat" });
    expect(delta(5, 0)).toEqual({ label: "New", dir: "new" });
    expect(delta(0, 0)).toBeNull();
    expect(delta(150, 10)).toEqual({ label: "+1,400%", dir: "up" });
  });

  it("gives rates in whole percent up to 100, and their moves in points", () => {
    expect(percentOf(3, 4)).toBe(75);
    expect(percentOf(2, 3)).toBe(67);
    // Signed in the window but sent before it.
    expect(percentOf(5, 4)).toBe(100);
    expect(percentOf(0, 0)).toBeNull();
    expect(pointsDelta(64, 59)).toEqual({ label: "+5 pts", dir: "up" });
    expect(pointsDelta(60, 61)).toEqual({ label: "-1 pt", dir: "down" });
    expect(pointsDelta(40, 40)).toEqual({ label: "0 pts", dir: "flat" });
    expect(pointsDelta(null, 40)).toBeNull();
    expect(pointsDelta(40, null)).toBeNull();
  });

  it("counts calls and minutes per day, a call stamped ahead on the last day", () => {
    const days = ["2026-11-12", "2026-11-13", "2026-11-14"];
    const points = chartPoints(
      new Map([
        ["2026-11-13", { calls: 2, minutes: 31 }],
        ["2026-11-14", { calls: 1, minutes: 0 }],
        ["2026-11-15", { calls: 4, minutes: 12 }],
        ["2026-11-01", { calls: 1, minutes: 3 }],
      ]),
      days,
    );
    expect(points).toEqual([
      { day: "2026-11-12", label: "Nov 12", calls: 1, minutes: 3 },
      { day: "2026-11-13", label: "Nov 13", calls: 2, minutes: 31 },
      { day: "2026-11-14", label: "Nov 14", calls: 5, minutes: 12 },
    ]);
  });

  it("says the average call in whole minutes, over the calls that had any", () => {
    expect(averageCall(55, 4)).toBe("14 min");
    expect(averageCall(16, 1)).toBe("16 min");
    expect(averageCall(3, 2)).toBe("2 min");
    expect(averageCall(0, 0)).toBeNull();
    // Only outcomes logged by another dialer: no minutes to average.
    expect(averageCall(0, 3)).toBeNull();
  });

  it("stacks the people behind a number, most first, three and then how many more", () => {
    const names = new Map([
      ["u1", "Ana Diaz"],
      ["u2", "Bo Reyes"],
      ["u3", "Cy Moss"],
      ["u4", "Dee Park"],
    ]);
    const stack = repStack(
      new Map([
        ["u3", [1]],
        ["u2", [4]],
        ["u1", [1]],
        ["u4", [1]],
        // Someone the workspace doesn't know, and someone with nothing.
        ["gone", [9]],
      ]),
      names,
    );
    // A tie goes by name.
    expect(stack.shown.map((r) => r.id)).toEqual(["u2", "u1", "u3"]);
    expect(stack.more).toBe(1);
    expect(stack.shown[0]).toEqual({ id: "u2", name: "Bo Reyes", ...avatarOf("Bo Reyes", "u2") });
    expect(stack.shown[0].initials).toBe("BR");
    // The second score breaks a tie on the first (value, then contracts).
    expect(repStack(new Map([["u1", [0, 2]], ["u2", [500, 1]], ["u3", [0, 1]], ["u4", [0, 0]]]), names).shown.map((r) => r.id)).toEqual(["u2", "u1", "u3"]);
    expect(repStack(new Map(), names)).toEqual({ shown: [], more: 0 });
  });

  it("adds the value up day by day in one currency, ending on the card's total", () => {
    const days = ["2026-11-12", "2026-11-13", "2026-11-14"];
    const signed = [
      // 21:00 on Nov 12 in New York is already Nov 13 in UTC.
      { signedAt: new Date("2026-11-13T02:00:00Z"), fee: "$1,000" },
      { signedAt: new Date("2026-11-14T15:00:00Z"), fee: "€500" },
      // No currency written: dollars, like most of the others.
      { signedAt: new Date("2026-11-14T16:00:00Z"), fee: "2,500" },
      { signedAt: null, fee: "$99" },
    ];
    expect(cumulativeValue(signed, "USD", days, TZ)).toEqual([1000, 1000, 3500]);
    expect(cumulativeValue(signed, "EUR", days, TZ)).toEqual([0, 0, 500]);
  });
});

describe("The calendar's month", () => {
  it("opens on ?cal= when it's a real month, else this month", () => {
    expect(calendarMonthOf("2026-12", TODAY)).toBe("2026-12");
    expect(calendarMonthOf("2027-01", TODAY)).toBe("2027-01");
    for (const bad of [undefined, "", "2026-13", "2026-1", "2026-00", "abc", "1999-05", "2026-11-01", "2026-11&x=1"]) expect(calendarMonthOf(bad, TODAY)).toBe("2026-11");
  });

  it("is six weeks from the Sunday on or before the 1st", () => {
    const nov = calendarGrid("2026-11", TODAY);
    expect(nov).toHaveLength(42);
    // Nov 1 2026 is a Sunday: the grid starts on it.
    expect(nov[0]).toEqual({ day: "2026-11-01", date: 1, inMonth: true, isToday: false, count: 0 });
    expect(nov.filter((d) => d.isToday).map((d) => d.day)).toEqual([TODAY]);
    expect(nov[41]).toMatchObject({ day: "2026-12-12", date: 12, inMonth: false });

    // Dec 1 is a Tuesday: Nov 29 and 30 come first, muted.
    const dec = calendarGrid("2026-12", TODAY);
    expect(dec.slice(0, 3).map((d) => [d.day, d.inMonth])).toEqual([["2026-11-29", false], ["2026-11-30", false], ["2026-12-01", true]]);
    expect(dec.some((d) => d.isToday)).toBe(false);

    // Aug 1 is a Saturday: Aug 31 lands in the sixth week, still inside.
    const aug = calendarGrid("2026-08", TODAY);
    expect(aug[0].day).toBe("2026-07-26");
    expect(aug.find((d) => d.day === "2026-08-31")).toMatchObject({ inMonth: true });
    expect(aug.every((d, i) => new Date(`${d.day}T00:00:00Z`).getUTCDay() === i % 7)).toBe(true);
  });
});

describe("The calendar's days", () => {
  const event = (o: Partial<CalendarEventRow> & { id: string; startTime: Date }): CalendarEventRow => ({ title: o.id, clientName: null, attendeeEmail: null, durationMinutes: 30, meetingUrl: null, ...o });
  const call = (o: Partial<SalesCallRow> & { id: string; day: string }): SalesCallRow => ({
    dueDate: new Date(`${o.day}T00:00:00Z`),
    dueTime: null,
    timezone: TZ,
    note: null,
    lead: null,
    ...o,
  });
  const dana = { id: "L1", name: "Dana Lee", company: "Lee & Co", email: null, isClient: false };

  it("shows a meeting that's also a sales call once, as the meeting, with the call's lead", () => {
    const events = [
      event({ id: "intro", title: "Intro", clientName: "dana lee", startTime: new Date("2026-11-14T16:00:00Z"), meetingUrl: "https://meet.test/a" }),
      event({ id: "demo", title: "Demo", startTime: new Date("2026-11-14T16:45:00Z") }),
      // 22:30 on Nov 14 in New York, already Nov 15 in UTC.
      event({ id: "late", title: "Late call", startTime: new Date("2026-11-15T03:30:00Z"), durationMinutes: 60 }),
      event({ id: "kickoff", title: "Kickoff", startTime: new Date("2026-11-16T19:00:00Z") }),
    ];
    const calls = [
      call({ id: "c-dana", day: TODAY, dueTime: "11:00", lead: dana }),
      call({ id: "c-omar", day: TODAY, note: "  ", lead: { id: "L2", name: "Omar", company: null, email: null, isClient: true } }),
      // Set for 8:00 in Los Angeles: 11:00 in New York.
      call({ id: "c-la", day: "2026-11-16", dueTime: "08:00", timezone: "America/Los_Angeles", note: "Pricing" }),
      call({ id: "c-missed", day: "2026-11-13" }),
    ];
    const people = new Map<string, MeetingPerson>([["demo", { lead: null, name: "Sam Park", email: "sam@park.test" }]]);
    const items = calendarItems({ events, calls, people, now: NOW, tz: TZ });

    expect(items[TODAY].map((i) => [i.key, i.time, i.title, i.who, i.running, i.over])).toEqual([
      ["e-intro", "11:00", "Intro", "Dana Lee", false, true],
      ["e-demo", "11:45", "Demo", "Sam Park", true, false],
      ["e-late", "22:30", "Late call", null, false, false],
      // No time: last, the whole day, never running.
      ["t-c-omar", null, "Sales call", "Omar", false, false],
    ]);
    expect(items[TODAY][0]).toMatchObject({ leadHref: "/leads/L1", startCall: { leadId: "L1" }, meetingUrl: "https://meet.test/a" });
    expect(items[TODAY][1]).toMatchObject({ leadHref: null, startCall: { who: "sam@park.test", name: "Sam Park" } });
    expect(items[TODAY][2].startCall).toEqual({});
    expect(items["2026-11-16"].map((i) => [i.key, i.time, i.title])).toEqual([
      ["t-c-la", "11:00", "Pricing"],
      ["e-kickoff", "14:00", "Kickoff"],
    ]);
    // An open sales call from a day gone by: faded.
    expect(items["2026-11-13"].map((i) => [i.key, i.over])).toEqual([["t-c-missed", true]]);
    expect(items["2026-11-15"]).toBeUndefined();
  });

  it("runs a sales call for half an hour from its time", () => {
    const calls = [call({ id: "a", day: TODAY, dueTime: "11:40" }), call({ id: "b", day: TODAY, dueTime: "11:30" }), call({ id: "c", day: TODAY, dueTime: "12:30" })];
    const items = calendarItems({ events: [], calls, people: new Map(), now: NOW, tz: TZ });
    expect(items[TODAY].map((i) => [i.key, i.running, i.over])).toEqual([
      ["t-b", false, true],
      ["t-a", true, false],
      ["t-c", false, false],
    ]);
  });

  it("knows the meeting is the sales call by the lead's email, even when no lead was found for it", () => {
    // Google gave no name, so the email stands in for one; the lead lookup
    // came back without Dana (or with another lead that has her email).
    const events = [event({ id: "e1", clientName: "dana@acme.test", attendeeEmail: "Dana@Acme.test", startTime: new Date("2026-11-16T19:00:00Z") })];
    const calls = [call({ id: "t1", day: "2026-11-16", dueTime: "14:00", lead: { ...dana, email: "dana@acme.test" } })];
    const people = new Map<string, MeetingPerson>([["e1", { lead: null, name: null, email: "Dana@Acme.test" }]]);
    const items = calendarItems({ events, calls, people, now: NOW, tz: TZ });
    expect(items["2026-11-16"].map((i) => i.key)).toEqual(["e-e1"]);
    expect(items["2026-11-16"][0]).toMatchObject({ who: "Dana Lee", leadHref: "/leads/L1" });
  });

  it("keeps a sales call with another lead at the same time apart from the meeting", () => {
    const events = [event({ id: "e", clientName: "Dana Lee", startTime: new Date("2026-11-16T16:00:00Z") })];
    const calls = [call({ id: "other", day: "2026-11-16", dueTime: "11:00", lead: { ...dana, id: "L9", name: "Someone Else" } })];
    const items = calendarItems({ events, calls, people: new Map(), now: NOW, tz: TZ });
    expect(items["2026-11-16"].map((i) => i.key)).toEqual(["e-e", "t-other"]);
  });
});

describe("Next steps", () => {
  const setup: GetStartedStep[] = [
    { id: "call", title: "Add your first call", hint: "h", cta: "c", href: "/deals/new?guide=notes", done: true },
    { id: "lead", title: "Open the client's file", hint: "h", cta: "c", href: "/leads?guide=lead", done: false, seenDone: true },
    { id: "phone", title: "Add your phone number", hint: "One time.", cta: "Add number", href: "/settings#phone", done: false },
    { id: "contracts", title: "Need contracts too?", hint: "h", cta: "c", href: "/deals/new?guide=contracts", done: false, optional: true },
    { id: "crm", title: "Connect your CRM", hint: "Call notes go to your CRM.", cta: "Connect", href: "/settings#crm", done: false },
  ];

  it("ranks what holds people up first, then today, then documents, then setup", () => {
    const late1 = task({ id: "late1", day: "2026-11-10", leadName: "Jane Doe", company: "Acme" });
    const late2 = task({ id: "late2", type: "other", day: "2026-11-12", leadName: null, note: "Send W-9" });
    const ken = task({ id: "ken", type: "sales_call", dueTime: "15:00", leadName: "Ken" });
    const lia = task({ id: "lia", leadName: "Lia", createdBy: { id: "u2", name: "Marko Petrovic" } });
    const queue = ["A1", "A2", "A3"].map((name, i) => task({ id: `q${i}`, type: "cold_call", leadName: name, createdAt: new Date(Date.UTC(2026, 10, 1, i)) }));
    const plan = planDay({ open: [late1, late2, ken, lia, ...queue], now: NOW, today: TODAY, tz: TZ });
    const needs: NeedsYouData = {
      approvals: [{ dealId: "d1", leadId: "L-acme", name: "Acme", service: "Bookkeeping", dueAt: null }],
      callsToCheck: 2,
      toSend: {
        rows: [
          { dealId: "d2", leadId: "L-bo", name: "Bo", service: "Payroll", label: "Ready to send", chip: "chip-active", href: "/deals/d2", cta: "Review and send" },
          { dealId: "d3", leadId: null, name: "Cy", service: "Audit", label: "Missing info", chip: "chip-warn", href: "/deals/d3#missing", cta: "Fill in details" },
        ],
        more: 2,
      },
      reminders: { rows: [{ dealId: "d4", contractId: "k4", leadId: "L-di", name: "Di", quietDays: 6, opened: true, to: "di@x.test" }], more: 1 },
      unnamed: { count: 2, leads: 1, href: "/leads/L9?edit=1" },
    };
    const { rows, total, counts } = rankNextSteps({ needs, plan, today: TODAY, tz: TZ, lateCount: 5, queueCount: 3, meId: "u1", phoneNotice: false, setup });

    expect(rows.map((r) => [r.key, r.tone])).toEqual([
      ["approve-d1", "urgent"],
      ["late-late1", "urgent"],
      ["late-late2", "urgent"],
      ["check-calls", "due"],
      ["todo-ken", "due"],
      ["todo-lia", "due"],
      ["queue", "due"],
      ["send-d2", "normal"],
      ["send-d3", "normal"],
      ["remind-d4", "normal"],
      ["unnamed", "normal"],
      // The guide asks for the phone number itself; "look at this" and optional steps stay out.
      ["setup-phone", "setup"],
      ["setup-crm", "setup"],
    ]);
    // 13 rows, 3 more late to-dos than were read, and the proposals and contracts past the lists.
    expect(total).toBe(13 + 3 + 1 + 2);

    const by = (key: string) => rows.find((r) => r.key === key)!;
    expect(by("approve-d1")).toMatchObject({ title: "Approve the contract for Acme", detail: "Bookkeeping", href: "/deals/d1", when: null });
    expect(by("late-late1")).toMatchObject({ title: "Follow up with Jane Doe", detail: "Late, due Nov 10 · Acme", when: "Late", href: "/leads/L-late1" });
    // No lead: the viewer's own list, never the team's one line per person.
    expect(by("late-late2")).toMatchObject({ title: "Send W-9", detail: "Late, due Nov 12", href: "/today?todo=me#todo" });
    expect(by("check-calls")).toMatchObject({ title: "Check 2 calls", href: "/calls" });
    expect(by("todo-ken")).toMatchObject({ title: "Sales call: Ken", when: "15:00", detail: null });
    expect(by("todo-lia")).toMatchObject({ title: "Follow up with Lia", when: "Today", detail: "from Marko" });
    expect(by("queue")).toMatchObject({ title: "3 calls in your queue", detail: "Next: A1, A2", when: "Today", href: "/today?todo=me&queue=1" });
    expect(by("send-d2")).toMatchObject({ title: "Send the contract to Bo", detail: "Ready to send · Payroll", href: "/deals/d2" });
    expect(by("send-d3")).toMatchObject({ title: "Fill in the contract for Cy", detail: "Missing info · Audit", href: "/deals/d3#missing" });
    expect(by("remind-d4")).toMatchObject({
      title: "Remind Di about the proposal",
      detail: "Quiet for 6 days · Opened",
      href: "/deals/d4",
      remind: { dealId: "d4", contractId: "k4", to: "di@x.test" },
    });
    expect(by("unnamed")).toMatchObject({ title: "Name 2 calls", href: "/leads/L9?edit=1" });
    expect(by("setup-crm")).toMatchObject({ title: "Connect your CRM", detail: "Call notes go to your CRM.", href: "/settings#crm" });
    expect(rows.filter((r) => r.remind)).toHaveLength(1);

    // Which tab each row also shows under, its icon and its button.
    expect(rows.map((r) => [r.key, r.group, r.icon, r.action])).toEqual([
      ["approve-d1", "papers", "shield", "Review"],
      ["late-late1", "late", "todo", "Open"],
      ["late-late2", "late", "todo", "Open"],
      ["check-calls", "calls", "wave", "Check"],
      ["todo-ken", null, "phone", "Open"],
      ["todo-lia", null, "todo", "Open"],
      ["queue", null, "phone", "Start"],
      ["send-d2", "papers", "doc", "Review and send"],
      ["send-d3", "papers", "doc", "Fill in details"],
      ["remind-d4", "papers", "send", "Remind"],
      ["unnamed", "calls", "wave", "Name"],
      ["setup-phone", null, "gear", "Add number"],
      ["setup-crm", null, "gear", "Connect"],
    ]);
    // Only to-dos can be ticked off: never an approval (it can send the
    // contract), a reminder (an email) or a row that needs a choice.
    expect(rows.filter((r) => r.taskId).map((r) => [r.key, r.taskId])).toEqual([
      ["late-late1", "late1"],
      ["late-late2", "late2"],
      ["todo-ken", "ken"],
      ["todo-lia", "lia"],
    ]);
    // Who each row is about, with the same colour for the same lead.
    expect(by("approve-d1").lead).toEqual({ name: "Acme", ...avatarOf("Acme", "L-acme"), href: "/leads/L-acme" });
    expect(by("late-late1").lead).toEqual({ name: "Jane Doe", ...avatarOf("Jane Doe", "L-late1"), href: "/leads/L-late1" });
    expect(by("send-d2").lead).toMatchObject({ name: "Bo", initials: "B", href: "/leads/L-bo" });
    // No lead behind it: the name still shows, with nowhere to go.
    expect(by("send-d3").lead).toEqual({ name: "Cy", ...avatarOf("Cy", "Cy"), href: null });
    expect(by("remind-d4").lead).toMatchObject({ name: "Di", href: "/leads/L-di" });
    for (const key of ["late-late2", "check-calls", "queue", "unnamed", "setup-crm"]) expect([key, by(key).lead]).toEqual([key, null]);
    // When it's due: late ones on their day, today's at their time.
    expect(by("late-late1").due).toEqual({ label: "Nov 10", tone: "urgent" });
    expect(by("todo-ken").due).toEqual({ label: "15:00", tone: "due" });
    expect(by("todo-lia").due).toEqual({ label: "Today", tone: "due" });
    expect(by("queue").due).toEqual({ label: "Today", tone: "due" });
    for (const key of ["approve-d1", "check-calls", "send-d2", "remind-d4", "unnamed", "setup-crm"]) expect([key, by(key).due]).toEqual([key, null]);
    // Per tab: every late to-do, every document waiting (the ones past the lists too), the call rows.
    expect(counts).toEqual({ late: 5, papers: 1 + 2 + 2 + 1 + 1, calls: 2 });
  });

  it("dates an approval by the deadline set on it, on the viewer's clock", () => {
    const plan = planDay({ open: [], now: NOW, today: TODAY, tz: TZ });
    const approval = (dealId: string, dueAt: Date | null) => ({ dealId, leadId: null, name: dealId, service: "", dueAt });
    const needs: NeedsYouData = {
      ...noNeeds(),
      approvals: [
        // 21:00 on Nov 13 in New York: yesterday here, though already Nov 14 in UTC.
        approval("late", new Date("2026-11-14T02:00:00Z")),
        approval("today", new Date("2026-11-15T04:00:00Z")),
        approval("later", new Date("2026-11-20T15:00:00Z")),
        approval("none", null),
      ],
    };
    const { rows, counts } = rankNextSteps({ needs, plan, today: TODAY, tz: TZ, lateCount: 0, queueCount: 0, meId: "u1", phoneNotice: false, setup: [] });
    expect(rows.map((r) => [r.key, r.due])).toEqual([
      ["approve-late", { label: "Nov 13", tone: "urgent" }],
      ["approve-today", { label: "Today", tone: "due" }],
      ["approve-later", { label: "Nov 20", tone: "quiet" }],
      ["approve-none", null],
    ]);
    expect(counts).toEqual({ late: 0, papers: 4, calls: 0 });
  });

  it("puts the queue first when its top is the next thing, counting all of today's cold calls", () => {
    const queue = ["A1", "A2"].map((name, i) => task({ id: `q${i}`, type: "cold_call", leadName: name, createdAt: new Date(Date.UTC(2026, 10, 1, i)) }));
    const later = task({ id: "later", type: "sales_call", dueTime: "16:00", leadName: "Ken" });
    const plan = planDay({ open: [...queue, later], now: NOW, today: TODAY, tz: TZ });
    expect(plan.next?.id).toBe("q0");
    // 40 more in the queue than were read.
    const { rows, total } = rankNextSteps({ needs: noNeeds(), plan, today: TODAY, tz: TZ, lateCount: 0, queueCount: 42, meId: "u1", phoneNotice: true, setup: [] });
    expect(rows.map((r) => r.key)).toEqual(["queue", "todo-later", "phone"]);
    expect(rows[0]).toMatchObject({ title: "42 calls in your queue", detail: "Next: A1, A2" });
    expect(rows[2]).toMatchObject({ title: "Add your phone number", tone: "setup", href: "/settings#phone" });
    expect(total).toBe(3);
  });

  it("says one call and one day in the singular", () => {
    const one = task({ id: "one", type: "cold_call", leadName: "Solo" });
    const plan = planDay({ open: [one], now: NOW, today: TODAY, tz: TZ });
    const needs = { ...noNeeds(), callsToCheck: 1, unnamed: { count: 1, leads: 1, href: "/leads/x?edit=1" }, reminders: { rows: [{ dealId: "d", contractId: "k", leadId: null, name: "Di", quietDays: 1, opened: false, to: null }], more: 0 } };
    const { rows } = rankNextSteps({ needs, plan, today: TODAY, tz: TZ, lateCount: 0, queueCount: 1, meId: "u1", phoneNotice: false, setup: [] });
    expect(rows.map((r) => r.title)).toEqual(["Check 1 call", "1 call in your queue", "Remind Di about the proposal", "Name 1 call"]);
    expect(rows[2].detail).toBe("Quiet for 1 day · Not opened");
    expect(rows[3].detail).toBe("SealMe didn't hear who it was with");
  });

  it("hands over at most 50 rows and counts the rest", () => {
    const late = Array.from({ length: 60 }, (_, i) => task({ id: `l${i}`, day: shiftDay("2026-09-01", i) }));
    const plan = planDay({ open: late, now: NOW, today: TODAY, tz: TZ });
    const { rows, total } = rankNextSteps({ needs: noNeeds(), plan, today: TODAY, tz: TZ, lateCount: 300, queueCount: 0, meId: "u1", phoneNotice: false, setup: [] });
    expect(rows).toHaveLength(50);
    expect(rows[0].key).toBe("late-l0");
    expect(rows[1].key).toBe("late-l1");
    expect(total).toBe(300);
  });

  it("reads a to-do the way the to-do list does", () => {
    expect(todoTitle(task({ type: "cold_call", leadName: "Jo" }))).toBe("Call Jo");
    expect(todoTitle(task({ type: "sales_call", leadName: "Jo" }))).toBe("Sales call: Jo");
    expect(todoTitle(task({ type: "other", leadName: "Jo" }))).toBe("Other: Jo");
    expect(todoTitle(task({ type: "follow_up", leadName: null }))).toBe("Follow-up");
    expect(todoTitle(task({ type: "other", leadName: null, note: "Call the bank" }))).toBe("Call the bank");
  });

  it("sums the day up in one sentence", () => {
    expect(daySentence({ left: 3, late: 1, meetings: 2 })).toBe("3 to-dos left today, 1 late, 2 meetings today");
    expect(daySentence({ left: 1, late: 0, meetings: 1 })).toBe("1 to-do left today, 1 meeting today");
    expect(daySentence({ left: 0, late: 4, meetings: 0 })).toBe("Nothing left today, 4 late");
    expect(daySentence({ left: 0, late: 0, meetings: 0 })).toBe("Nothing left today");
  });
});

// The paper strip's deals, as the Dashboard reads them (newest first).
const paper = (o: Partial<PaperDeal> & { id: string }): PaperDeal => ({
  kind: "contract",
  service: "Bookkeeping",
  feeDisplay: "",
  status: "sent",
  createdAt: new Date("2026-10-01T15:00:00Z"),
  client: { name: "Client", company: "" },
  lead: null,
  template: null,
  contract: null,
  ...o,
});
const signedBy = (o: Partial<NonNullable<PaperDeal["contract"]>>): NonNullable<PaperDeal["contract"]> => ({
  status: "sent",
  sentAt: null,
  signedAt: null,
  viewedAt: null,
  expiresAt: null,
  signerName: null,
  template: null,
  signers: [],
  ...o,
});
const papers: PaperDeal[] = [
  paper({
    id: "signed",
    status: "signed",
    feeDisplay: "$48,000",
    client: { name: "Dana Lee", company: "Acme Corp" },
    lead: { name: "Dana Lee", company: null },
    template: { name: "Service agreement" },
    contract: signedBy({
      status: "signed",
      sentAt: new Date("2026-11-10T15:00:00Z"),
      viewedAt: new Date("2026-11-11T15:00:00Z"),
      // 10:00 yesterday in New York.
      signedAt: new Date("2026-11-13T15:00:00Z"),
      expiresAt: new Date("2026-12-01T15:00:00Z"),
      signerName: "Dana Lee",
      template: { name: "Master Services Agreement" },
      signers: [{ name: "Alex Morgan" }],
    }),
  }),
  paper({
    id: "opened",
    kind: "proposal",
    service: "Platform rollout",
    feeDisplay: "$32,500",
    client: { name: "Priya Shah", company: "" },
    lead: { name: "Priya Shah", company: "Northwind Labs" },
    // Opened at 9:00 this morning in New York.
    contract: signedBy({ sentAt: new Date("2026-11-12T15:00:00Z"), viewedAt: new Date("2026-11-14T14:00:00Z"), template: { name: "Platform rollout proposal" } }),
  }),
  paper({
    id: "out",
    service: "Order form, 40 seats",
    feeDisplay: "$61,200",
    client: { name: "Ana Silva", company: "Brightline Health" },
    contract: signedBy({ sentAt: new Date("2026-11-10T15:00:00Z"), expiresAt: new Date("2026-12-12T17:00:00Z") }),
  }),
  paper({
    id: "drafting",
    status: "processing",
    service: "",
    client: { name: "Joe Park", company: " " },
    lead: { name: "New lead from a call", company: null },
    template: { name: "Mutual NDA" },
    // 11:00 this morning in New York.
    createdAt: new Date("2026-11-14T16:00:00Z"),
  }),
  paper({
    id: "partly",
    service: "Retainer",
    feeDisplay: "  ",
    client: { name: "Lena Ortiz", company: "" },
    lead: { name: "Lena Ortiz", company: "Fernway Studio" },
    contract: signedBy({
      status: "partially_signed",
      sentAt: new Date("2025-12-20T15:00:00Z"),
      signedAt: new Date("2026-11-12T15:00:00Z"),
      viewedAt: new Date("2025-12-21T15:00:00Z"),
      // Run out, but a partly signed contract stays open for our side.
      expiresAt: new Date("2026-11-01T15:00:00Z"),
      signerName: "Lena Ortiz",
    }),
  }),
];

describe("The paper strip", () => {
  it("draws each proposal and contract the way the paper shows it", () => {
    const [signed, opened, out, drafting, partly] = papers.map((d) => paperCard(d, TZ, NOW));
    expect(signed).toEqual({
      id: "signed",
      href: "/deals/signed",
      kind: "Contract",
      // The contract's own template first, then the deal's, then the service.
      title: "Master Services Agreement",
      client: "Acme Corp",
      amount: "$48,000",
      status: { label: "Signed", tone: "good" },
      when: "Yesterday",
      opened: true,
      // Done: no more "valid until".
      validUntil: null,
      signers: { client: "Dana Lee", us: "Alex Morgan" },
      sealed: true,
      signHere: false,
      draft: false,
    });
    expect(opened).toMatchObject({
      kind: "Proposal",
      title: "Platform rollout proposal",
      // The lead's company before the client's empty one.
      client: "Northwind Labs",
      status: { label: "Viewed", tone: "new" },
      when: "Today",
      opened: true,
      validUntil: null,
      signers: { client: null, us: null },
      sealed: false,
      // A proposal is never signed.
      signHere: false,
      draft: false,
    });
    expect(out).toMatchObject({
      title: "Order form, 40 seats",
      client: "Brightline Health",
      status: { label: "Sent", tone: "new" },
      when: "Nov 10",
      opened: false,
      validUntil: "Valid until Dec 12",
      signHere: true,
      draft: false,
    });
    expect(drafting).toMatchObject({
      title: "Mutual NDA",
      // No company anywhere, and the lead has no name yet: the client's.
      client: "Joe Park",
      amount: null,
      status: { label: "Being written", tone: "quiet" },
      when: "Created today",
      signers: { client: null, us: null },
      sealed: false,
      signHere: false,
      draft: true,
    });
    expect(partly).toMatchObject({
      title: "Retainer",
      client: "Fernway Studio",
      amount: null,
      status: { label: "Partly signed", tone: "new" },
      // Sent last year: the year says so.
      when: "Sent Dec 20, 2025",
      validUntil: null,
      signers: { client: "Lena Ortiz", us: null },
      // The client's line is signed: nothing left for them to sign.
      signHere: false,
      sealed: false,
      draft: false,
    });
  });

  it("maps every status to a tone and says when it got there", () => {
    const at = (status: string, extra: Partial<NonNullable<PaperDeal["contract"]>> = {}, deal: Partial<PaperDeal> = {}) =>
      paperCard(paper({ id: "x", ...deal, contract: signedBy({ status, sentAt: new Date("2026-11-03T15:00:00Z"), ...extra }) }), TZ, NOW);
    expect(at("draft", {}, { status: "ready" })).toMatchObject({ status: { label: "Draft", tone: "quiet" }, when: "Created Oct 1", draft: true });
    expect(at("draft", {}, { status: "missing_info" })).toMatchObject({ status: { label: "Needs details", tone: "due" }, draft: true });
    expect(at("pending_approval", { sentAt: null }, { status: "pending_approval" })).toMatchObject({ status: { label: "Waiting for approval", tone: "due" }, when: "Created Oct 1", draft: false });
    expect(at("changes_requested", { sentAt: null }, { status: "changes_requested" })).toMatchObject({ status: { label: "Changes requested", tone: "due" }, when: "Created Oct 1" });
    expect(at("expired", { expiresAt: new Date("2026-11-08T15:00:00Z") })).toMatchObject({ status: { label: "Expired", tone: "urgent" }, when: "Nov 8", signHere: false, validUntil: null });
    expect(at("not_signed")).toMatchObject({ status: { label: "Not signed", tone: "urgent" }, when: "Sent Nov 3", signHere: false });
    expect(at("draft", {}, { status: "extraction_failed" })).toMatchObject({ status: { label: "Couldn't read the call", tone: "urgent" }, when: "Created Oct 1" });
    // A link that ran out but the daily check hasn't marked yet: no "valid until" in the past, and nothing to sign.
    expect(at("sent", { expiresAt: new Date("2026-11-14T12:00:00Z") })).toMatchObject({ validUntil: null, signHere: false });
    // A name only once that side signed.
    expect(at("sent", { signerName: "Dana Lee" }).signers).toEqual({ client: null, us: null });
  });
});

// The query as Postgres gets it: the tagged template put back together.
function sentQuery(call = 0) {
  const [strings, ...values] = prisma.$queryRaw.mock.calls[call] as [TemplateStringsArray, ...unknown[]];
  const query = Prisma.sql(strings, ...values);
  // .text numbers the parameters the way Postgres gets them ($1, $2...).
  return { text: query.text.replace(/\s+/g, " "), values: query.values };
}

describe("The Dashboard's read", () => {
  // Oct 16 at midnight in New York (still on summer time, four hours behind
  // UTC), and the 30 days before.
  const START = new Date("2026-10-16T04:00:00Z");
  const PREV_START = new Date("2026-09-16T04:00:00Z");
  const isPrev = (where: { sentAt?: { lt?: Date }; signedAt?: { lt?: Date } }) => Boolean(where.sentAt?.lt ?? where.signedAt?.lt);

  beforeEach(() => {
    vi.clearAllMocks();
    view.canViewAll = true;
    flags.phoneCalls = false;
    prisma.$queryRaw.mockResolvedValue([
      { day: "2026-11-10", calls: 2, minutes: 30, timed: 2 },
      { day: TODAY, calls: 3, minutes: 21, timed: 1 },
      { day: "2026-11-15", calls: 1, minutes: 4, timed: 1 },
    ]);
    prisma.phoneCall.count.mockResolvedValue(4);
    // Who made the window's calls: one logged by another dialer has no one.
    prisma.phoneCall.groupBy.mockResolvedValue([
      { userId: "u2", _count: { _all: 2 } },
      { userId: "u1", _count: { _all: 1 } },
      { userId: null, _count: { _all: 1 } },
      { userId: "u4", _count: { _all: 1 } },
      { userId: "u3", _count: { _all: 1 } },
    ]);
    prisma.deal.groupBy.mockResolvedValue([
      { ownerId: null, _count: { _all: 2 } },
      { ownerId: "u1", _count: { _all: 3 } },
    ]);
    // Dee left the team; her calls still count.
    prisma.user.findMany.mockResolvedValue([
      { id: "u1", name: "Ana Diaz" },
      { id: "u2", name: "Bo Reyes" },
      { id: "u3", name: "Cy Moss" },
      { id: "u4", name: "Dee Park" },
    ]);
    prisma.deal.findMany.mockResolvedValue([]);
    prisma.contract.count.mockImplementation(async ({ where }) => {
      const prev = isPrev(where);
      if (where.viewedAt) return prev ? 2 : 6;
      if (where.deal.kind === "proposal") return prev ? 0 : 5;
      return 4;
    });
    prisma.contract.findMany.mockImplementation(async ({ where }) =>
      isPrev(where)
        ? [{ signedAt: new Date("2026-10-01T15:00:00Z"), deal: { feeDisplay: "$6,200", ownerId: "u1" } }]
        : [
            { signedAt: new Date("2026-11-12T15:00:00Z"), deal: { feeDisplay: "$10,000", ownerId: "u2" } },
            { signedAt: new Date("2026-11-13T15:00:00Z"), deal: { feeDisplay: "$2,400", ownerId: "u1" } },
            { signedAt: new Date("2026-11-13T16:00:00Z"), deal: { feeDisplay: "€2.000", ownerId: "u3" } },
          ],
    );
    prisma.calendarEvent.findMany.mockImplementation(async ({ where }) =>
      [
        { id: "over", title: "Standup", clientName: null, attendeeEmail: null, startTime: new Date("2026-11-14T14:00:00Z"), durationMinutes: 15, meetingUrl: null },
        { id: "soon", title: "Demo", clientName: null, attendeeEmail: "sam@park.test", startTime: new Date("2026-11-14T20:00:00Z"), durationMinutes: 30, meetingUrl: "https://meet.test/x" },
        { id: "dec", title: "Renewal", clientName: null, attendeeEmail: null, startTime: new Date("2026-12-03T15:00:00Z"), durationMinutes: 30, meetingUrl: null },
      ].filter((e) => e.startTime >= where.startTime.gte && e.startTime < where.startTime.lt),
    );
    prisma.task.findMany.mockImplementation(async ({ where, orderBy }) => {
      if (where.type === "sales_call") return [];
      // The oldest late ones (read with no start), then today's.
      if (!where.OR[0].dueDate.gte && orderBy) return [{ ...task({ id: "late", day: "2026-11-11", leadName: "Jane" }), lead: { id: "L-late", name: "Jane", company: null, campaign: null, phone: null } }];
      return [task({ id: "today", leadName: "Lia" })];
    });
    prisma.task.groupBy.mockResolvedValue([
      { dueDate: new Date("2026-11-11T00:00:00Z"), dueTime: null, timezone: TZ, type: "follow_up", _count: { _all: 2 } },
      { dueDate: new Date(`${TODAY}T00:00:00Z`), dueTime: null, timezone: TZ, type: "follow_up", _count: { _all: 1 } },
      { dueDate: new Date(`${TODAY}T00:00:00Z`), dueTime: null, timezone: TZ, type: "cold_call", _count: { _all: 7 } },
      // 23:30 tonight in Belgrade is 17:30 here: today.
      { dueDate: new Date("2026-11-14T00:00:00Z"), dueTime: "23:30", timezone: "Europe/Belgrade", type: "sales_call", _count: { _all: 1 } },
    ]);
    prisma.lead.findMany.mockResolvedValue([{ id: "L-sam", name: "Sam Park", company: null, email: "sam@park.test", isClient: false }]);
    dashboardData.mockResolvedValue({ needs: { ...noNeeds(), callsToCheck: 1 }, waiting: null });
  });

  const load = (o: { cal?: string; phone?: boolean; setup?: GetStartedStep[] } = {}) => dashboardOverview({ workspaceId: "w1", me, tz: TZ, now: NOW, phone: o.phone ?? false, cal: o.cal, setup: o.setup ?? [] });

  it("works the four numbers out for the last 30 days against the 30 before", async () => {
    const o = await load();
    expect(o.metrics.map((m) => [m.key, m.label, m.value, m.delta, m.sub, m.highlight])).toEqual([
      ["calls", "Calls", "6", { label: "+50%", dir: "up" }, null, false],
      ["proposals", "Proposals sent", "5", { label: "New", dir: "new" }, null, false],
      ["signed", "Contracts signed", "3", { label: "+200%", dir: "up" }, null, false],
      ["value", "Value signed", "$12.4K", { label: "+100%", dir: "up" }, "+ €2,000", true],
    ]);
    expect(o.metrics[0].visual).toEqual({ kind: "bars", values: [0, 0, 2, 0, 0, 0, 4] });
    expect(o.metrics[1].visual).toEqual({ kind: "icon", icon: "proposal" });
    expect(o.metrics[2].visual).toEqual({ kind: "icon", icon: "signed" });
    const line = o.metrics[3].visual as { kind: "line"; values: number[] };
    expect(line.values).toHaveLength(30);
    expect(line.values.slice(-3)).toEqual([10000, 12400, 12400]);

    // The window starts at midnight on the viewer's clock, 29 days back.
    const counts = prisma.contract.count.mock.calls.map((c) => c[0].where);
    expect(counts.filter((w) => !isPrev(w)).every((w) => w.sentAt.gte.getTime() === START.getTime())).toBe(true);
    expect(counts.filter((w) => isPrev(w)).every((w) => w.sentAt.gte.getTime() === PREV_START.getTime() && w.sentAt.lt.getTime() === START.getTime())).toBe(true);
    // Trashed and imported deals stay out; a team lead sees the team.
    expect(counts[0].deal).toMatchObject({ workspaceId: "w1", trashedAt: null, source: { not: "import" } });
    expect(counts[0].deal).not.toHaveProperty("ownerId");
    const signedWhere = prisma.contract.findMany.mock.calls[0][0].where;
    expect(signedWhere).toMatchObject({ status: "signed", deal: { kind: { not: "proposal" } } });
    expect(prisma.phoneCall.count.mock.calls[0][0].where).toMatchObject({ workspaceId: "w1", status: { in: ["processed", "skipped"] }, startedAt: { gte: PREV_START, lt: START } });

    // The folder's foot: what it's compared with, and how many contracts make the value.
    expect(o.metrics.map((m) => [m.key, m.foot])).toEqual([
      ["calls", "vs 4 before"],
      ["proposals", "vs 0 before"],
      ["signed", "vs 1 before"],
      ["value", "from 3 contracts"],
    ]);
  });

  it("puts faces on each number: who brought it in the window, most first", async () => {
    const o = await load();
    const reps = Object.fromEntries(o.metrics.map((m) => [m.key, [m.reps.shown.map((r) => r.name), m.reps.more]]));
    expect(reps).toEqual({
      // Bo made two calls; Ana, Cy and Dee one each (a tie goes by name). The dialer's call has no face.
      calls: [["Bo Reyes", "Ana Diaz", "Cy Moss"], 1],
      // A proposal with no owner counts in the number, not in the stack.
      proposals: [["Ana Diaz"], 0],
      signed: [["Ana Diaz", "Bo Reyes", "Cy Moss"], 0],
      // Most value in dollars first; Cy signed only in euros.
      value: [["Bo Reyes", "Ana Diaz", "Cy Moss"], 0],
    });
    expect(o.metrics[0].reps.shown[0]).toEqual({ id: "u2", name: "Bo Reyes", ...avatarOf("Bo Reyes", "u2") });

    // Calls in the window by who made them, proposals sent in it by owner (the
    // same ones the card counts), and everyone's name, people who left too.
    const calls = prisma.phoneCall.groupBy.mock.calls[0][0];
    expect(calls).toMatchObject({ by: ["userId"], where: { workspaceId: "w1", status: { in: ["processed", "skipped"] }, startedAt: { gte: START } } });
    const proposals = prisma.deal.groupBy.mock.calls[0][0];
    expect(proposals).toMatchObject({ by: ["ownerId"], where: { workspaceId: "w1", trashedAt: null, source: { not: "import" }, kind: "proposal", contract: { is: { sentAt: { gte: START } } } } });
    expect(prisma.user.findMany.mock.calls[0][0].where).toEqual({ workspaceId: "w1" });
    expect(prisma.contract.findMany.mock.calls[0][0].select.deal.select).toEqual({ feeDisplay: true, ownerId: true });
  });

  it("counts calls per day in the database, on the viewer's clock", async () => {
    const o = await load();
    const { text, values } = sentQuery();
    expect(text).toContain(`to_char((pc."startedAt" AT TIME ZONE 'UTC') AT TIME ZONE $1, 'YYYY-MM-DD')`);
    expect(text).toContain("GROUP BY 1");
    expect(text).not.toContain(`"userId"`);
    expect(values).toEqual([TZ, "w1", "processed", "skipped", START]);
    // Minutes by the plan's rule, in the same query: only a written-up call
    // with a transcript uses any, and the transcript's length is all that's read.
    expect(text).toContain(`SUM(CASE WHEN pc."status" = 'processed' AND length(pc."transcript") > 0 THEN CASE`);
    expect(text).toContain(`CEIL(pc."durationSec" / 60.0)`);
    expect(text).toContain(`COUNT(*) FILTER (WHERE pc."status" = 'processed' AND length(pc."transcript") > 0)::int AS "timed"`);
    expect(text).not.toContain(`pc."transcript" AS`);

    expect(o.chart.points).toHaveLength(30);
    expect(o.chart.points[0]).toEqual({ day: "2026-10-16", label: "Oct 16", calls: 0, minutes: 0 });
    expect(o.chart.points[25]).toEqual({ day: "2026-11-10", label: "Nov 10", calls: 2, minutes: 30 });
    // The call stamped tomorrow counts today.
    expect(o.chart.points[29]).toEqual({ day: TODAY, label: "Nov 14", calls: 4, minutes: 25 });
    expect(o.chart.total).toBe(6);
    expect(o.chart.minutesTotal).toBe(55);
    // 55 minutes over the 4 calls that had any.
    expect(o.chart.averageCall).toBe("14 min");
    expect(o.chart.rates.map((r) => [r.label, r.value, r.delta, r.note])).toEqual([
      // 6 of the 9 sent opened (67%), 2 of 4 before (50%).
      ["Opened", "67%", { label: "+17 pts", dir: "up" }, null],
      // 3 signed of 4 contracts sent (75%), 1 of 4 before (25%).
      ["Win rate", "75%", { label: "+50 pts", dir: "up" }, "3 of 4"],
    ]);
    expect(o.chart.rates.every((r) => r.hint.length > 0)).toBe(true);
  });

  it("says no win rate numbers when more were signed than went out in the window", async () => {
    prisma.contract.count.mockImplementation(async ({ where }) => (where.deal.kind?.not === "proposal" && !isPrev(where) ? 2 : 1));
    const o = await load();
    // 3 signed, 2 sent: capped at 100%, and "3 of 2" would say otherwise.
    expect(o.chart.rates[1]).toMatchObject({ value: "100%", note: null });
  });

  it("only counts a rep's own calls and deals", async () => {
    view.canViewAll = false;
    await load();
    const { text, values } = sentQuery();
    expect(text).toContain(`AND pc."userId" = $6`);
    expect(values.at(-1)).toBe("u1");
    expect(prisma.phoneCall.count.mock.calls[0][0].where.userId).toBe("u1");
    expect(prisma.contract.count.mock.calls.every((c) => c[0].where.deal.ownerId === "u1")).toBe(true);
    expect(prisma.contract.findMany.mock.calls.every((c) => c[0].where.deal.ownerId === "u1")).toBe(true);
    expect(prisma.deal.findMany.mock.calls.every((c) => c[0].where.ownerId === "u1")).toBe(true);
  });

  it("puts only the rep's own face on their numbers, without asking who else", async () => {
    view.canViewAll = false;
    prisma.contract.findMany.mockImplementation(async ({ where }) => (isPrev(where) ? [] : [{ signedAt: new Date("2026-11-12T15:00:00Z"), deal: { feeDisplay: "$900", ownerId: "u1" } }]));
    const o = await load();
    const ana = { id: "u1", name: "Ana Diaz", ...avatarOf("Ana Diaz", "u1") };
    expect(o.metrics.map((m) => m.reps)).toEqual([
      { shown: [ana], more: 0 },
      { shown: [ana], more: 0 },
      { shown: [ana], more: 0 },
      { shown: [ana], more: 0 },
    ]);
    expect(prisma.phoneCall.groupBy).not.toHaveBeenCalled();
    expect(prisma.deal.groupBy).not.toHaveBeenCalled();
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });

  it("counts by UTC days rather than fail when Postgres doesn't know the zone", async () => {
    prisma.$queryRaw.mockRejectedValueOnce(new Error('time zone "X" not recognized'));
    const o = await load();
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    expect(sentQuery(1).values[0]).toBe("UTC");
    expect(o.chart.total).toBe(6);
  });

  it("says nothing moved when there was nothing in either window", async () => {
    prisma.$queryRaw.mockResolvedValue([]);
    prisma.phoneCall.count.mockResolvedValue(0);
    prisma.phoneCall.groupBy.mockResolvedValue([]);
    prisma.deal.groupBy.mockResolvedValue([]);
    prisma.contract.count.mockResolvedValue(0);
    prisma.contract.findMany.mockResolvedValue([]);
    const o = await load();
    expect(o.metrics.map((m) => [m.value, m.delta, m.sub, m.foot, m.reps])).toEqual([
      ["0", null, null, null, { shown: [], more: 0 }],
      ["0", null, null, null, { shown: [], more: 0 }],
      ["0", null, null, null, { shown: [], more: 0 }],
      ["$0", null, null, null, { shown: [], more: 0 }],
    ]);
    expect(o.chart.rates.map((r) => [r.value, r.delta, r.note])).toEqual([
      ["-", null, null],
      ["-", null, null],
    ]);
    expect(o.chart).toMatchObject({ total: 0, minutesTotal: 0, averageCall: null });
  });

  it("opens the calendar on this month with today's meetings, and asks Google for new ones", async () => {
    const o = await load();
    expect(o.calendar).toMatchObject({ month: "2026-11", label: "November 2026", today: TODAY, prevHref: "/dashboard?cal=2026-10", nextHref: "/dashboard?cal=2026-12", selected: TODAY });
    expect(o.calendar.days).toHaveLength(42);
    expect(Object.keys(o.calendar.items)).toEqual(o.calendar.days.map((d) => d.day));
    expect(o.calendar.items[TODAY].map((i) => [i.title, i.time, i.over, i.who, i.leadHref])).toEqual([
      ["Standup", "09:00", true, null, null],
      ["Demo", "15:00", false, "Sam Park", "/leads/L-sam"],
    ]);
    expect(o.calendar.days.find((d) => d.day === TODAY)?.count).toBe(2);
    expect(o.calendar.days.find((d) => d.day === "2026-12-03")?.count).toBe(1);
    // One read for the six weeks, Nov 1 to Dec 12, from midnight in New York.
    expect(prisma.calendarEvent.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.calendarEvent.findMany.mock.calls[0][0].where.startTime).toEqual({ gte: new Date("2026-11-01T04:00:00Z"), lt: new Date("2026-12-13T05:00:00Z") });
    expect(prisma.calendarEvent.findMany.mock.calls[0][0].take).toBeGreaterThan(0);

    expect(after).toHaveBeenCalledTimes(1);
    after.mock.calls[0][0]();
    expect(sync).toHaveBeenCalledWith("w1");
  });

  it("opens another month from ?cal= and still counts today's meetings in the sentence", async () => {
    const o = await load({ cal: "2026-12" });
    expect(o.calendar).toMatchObject({ month: "2026-12", label: "December 2026", selected: "2026-12-01", prevHref: "/dashboard?cal=2026-11", nextHref: "/dashboard?cal=2027-01" });
    expect(o.calendar.days[0].day).toBe("2026-11-29");
    expect(o.calendar.items).not.toHaveProperty(TODAY);
    expect(o.calendar.items["2026-12-03"].map((i) => i.title)).toEqual(["Renewal"]);
    expect(prisma.calendarEvent.findMany).toHaveBeenCalledTimes(2);
    expect(o.sentence).toBe("9 to-dos left today, 2 late, 1 meeting today");
  });

  it("loads one month of the calendar on its own for the arrows, and nothing else", async () => {
    const c = await dashboardCalendar({ workspaceId: "w1", me, tz: TZ, now: NOW, cal: "2026-12" });
    expect(c).toMatchObject({ month: "2026-12", label: "December 2026", today: TODAY, selected: "2026-12-01", prevHref: "/dashboard?cal=2026-11", nextHref: "/dashboard?cal=2027-01" });
    expect(c.days).toHaveLength(42);
    expect(c.items["2026-12-03"].map((i) => i.title)).toEqual(["Renewal"]);
    // One read for the grid (no extra one for today), the viewer's own sales calls.
    expect(prisma.calendarEvent.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.task.findMany.mock.calls.every((call) => call[0].where.type === "sales_call" && call[0].where.assigneeId === "u1")).toBe(true);
    // None of the rest of the Dashboard, and no Google sync.
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(prisma.contract.count).not.toHaveBeenCalled();
    expect(prisma.task.groupBy).not.toHaveBeenCalled();
    expect(dashboardData).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();
    // Today's month opens on today; anything that isn't a month means this one.
    expect((await dashboardCalendar({ workspaceId: "w1", me, tz: TZ, now: NOW, cal: "2026-11" })).selected).toBe(TODAY);
    expect((await dashboardCalendar({ workspaceId: "w1", me, tz: TZ, now: NOW, cal: "../x" })).month).toBe("2026-11");
  });

  it("ranks next steps from what needs the viewer and their to-dos, without Waiting on an answer", async () => {
    const o = await load();
    expect(dashboardData).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: "w1", tz: TZ, now: NOW, phone: false, waiting: false }));
    expect(o.nextSteps.rows.map((r) => r.key)).toEqual(["late-late", "check-calls", "todo-today", "queue"]);
    expect(o.nextSteps.rows.find((r) => r.key === "queue")?.title).toBe("7 calls in your queue");
    // 4 rows, and the other late to-do the groupBy counted.
    expect(o.nextSteps.total).toBe(5);
    expect(o.nextSteps.counts).toEqual({ late: 2, papers: 0, calls: 1 });
    expect(o.nextSteps.rows.map((r) => r.taskId)).toEqual(["late", null, "today", null]);
    // The to-dos left today: 1 follow-up, 7 cold calls, the Belgrade call. Meetings: the Demo (the Standup is over).
    expect(o.sentence).toBe("9 to-dos left today, 2 late, 1 meeting today");
    expect(o.sentenceParts).toEqual({ meetings: 1, late: 2, left: 9 });
  });

  it("draws the last few proposals and contracts as paper, counted like the numbers", async () => {
    prisma.deal.findMany.mockResolvedValue(papers);
    const o = await load();
    const args = prisma.deal.findMany.mock.calls[0][0];
    expect(args.where).toEqual({ workspaceId: "w1", trashedAt: null, source: { not: "import" } });
    expect(args).toMatchObject({ orderBy: { updatedAt: "desc" }, take: 5 });
    // Only what the paper shows: never the snapshot or a transcript.
    const keys = (sel: Record<string, unknown>): string[] =>
      Object.entries(sel).flatMap(([k, v]) => [k, ...(v && typeof v === "object" && "select" in v ? keys((v as { select: Record<string, unknown> }).select) : [])]);
    const read = keys(args.select);
    for (const heavy of ["snapshot", "transcript", "liveTranscript", "lastExtractedTranscript", "summary", "signatureImage", "calls", "fields"]) expect([heavy, read.includes(heavy)]).toEqual([heavy, false]);
    expect(o.papers.map((p) => p.id)).toEqual(["signed", "opened", "out", "drafting", "partly"]);
    expect(o.papers[0]).toEqual(paperCard(papers[0], TZ, NOW));
  });

  it("keeps the paper strip off the iPhone app, where proposals and contracts stay on the computer", async () => {
    prisma.deal.findMany.mockResolvedValue(papers);
    const o = await load({ phone: true });
    expect(o.papers).toEqual([]);
    expect(prisma.deal.findMany).not.toHaveBeenCalled();
  });

  it("asks for the phone number unless the setup guide already does, and never sets up on the phone app", async () => {
    flags.phoneCalls = true;
    const phoneStep: GetStartedStep = { id: "phone", title: "Add your phone number", hint: "One time.", cta: "Add number", href: "/settings#phone", done: false };
    const crm: GetStartedStep = { id: "crm", title: "Connect your CRM", hint: "h", cta: "Connect", href: "/settings#crm", done: false };
    let o = await load();
    expect(o.nextSteps.rows.filter((r) => r.tone === "setup").map((r) => r.key)).toEqual(["phone"]);
    o = await load({ setup: [phoneStep, crm] });
    expect(o.nextSteps.rows.filter((r) => r.tone === "setup").map((r) => r.key)).toEqual(["setup-phone", "setup-crm"]);
    o = await load({ phone: true, setup: [crm] });
    expect(o.nextSteps.rows.filter((r) => r.tone === "setup").map((r) => r.key)).toEqual(["phone"]);
    expect(dashboardData).toHaveBeenLastCalledWith(expect.objectContaining({ phone: true, waiting: false }));
  });

  it("reads the to-dos with bounds and counts them in the database", async () => {
    await load();
    const reads = prisma.task.findMany.mock.calls.map((c) => c[0]).filter((a) => a.where.type !== "sales_call");
    expect(reads.every((a) => a.take > 0 && a.where.assigneeId === "u1" && a.where.status === "open")).toBe(true);
    // Today's read takes the timed ones first, so a long queue can't push a sales call out.
    const todays = reads.find((a) => a.where.OR[0].dueDate.gte);
    expect(todays.orderBy[0]).toEqual({ dueTime: { sort: "asc", nulls: "last" } });
    const grouped = prisma.task.groupBy.mock.calls[0][0];
    expect(grouped.by).toEqual(["dueDate", "dueTime", "timezone", "type"]);
    expect(grouped.where).toMatchObject({ workspaceId: "w1", assigneeId: "u1", status: "open" });
  });
});
