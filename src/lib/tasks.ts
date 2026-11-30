export const TASK_TYPES = ["cold_call", "sales_call", "follow_up", "other"] as const;
export type TaskType = (typeof TASK_TYPES)[number];
export const TASK_TYPE_LABEL: Record<string, string> = {
  cold_call: "Cold call",
  sales_call: "Sales call",
  follow_up: "Follow-up",
  other: "Other",
};

export const TASK_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];
export const TASK_PRIORITY_LABEL: Record<string, string> = { low: "Low", normal: "Normal", high: "High", urgent: "Urgent" };
// Same colors as review-step priorities: normal stays quiet.
export const TASK_PRIORITY_CHIP: Record<string, string | null> = { low: "chip-neutral", normal: null, high: "chip-warn", urgent: "chip-danger" };

export const TASK_STATUS_LABEL: Record<string, string> = { open: "Open", done: "Done", skipped: "Skipped" };

// The due day is stored as a date (UTC midnight), so it's formatted in
// UTC: "Thu, Oct 8" is the day the manager picked, for every viewer. A
// timed task goes through taskInZone first (or formatTaskDueFor), since
// its day and time can be different on the viewer's clock.
export function formatTaskDue(dueDate: Date | string, dueTime: string | null): string {
  const day = new Date(dueDate).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  return dueTime ? `${day} · ${dueTime}` : day;
}

export function isValidDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function isValidTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

// One clock formatter per timezone: making one is slow (tens of
// microseconds), and a page or the morning email can move thousands of
// task times. Only zones that exist get in, so it stays small.
const clocks = new Map<string, Intl.DateTimeFormat>();
function clockFormat(tz: string): Intl.DateTimeFormat {
  let f = clocks.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
    clocks.set(tz, f);
  }
  return f;
}

export function isValidTimeZone(tz: string): boolean {
  if (clocks.has(tz)) return true;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;
const pad = (n: number) => String(n).padStart(2, "0");

// The wall clock in a timezone at an instant, as numbers.
function wallClock(at: number, tz: string): { year: number; month: number; day: number; hour: number; minute: number } {
  const parts = Object.fromEntries(
    clockFormat(tz)
      .formatToParts(new Date(at))
      .map((p) => [p.type, Number(p.value)]),
  );
  return { year: parts.year, month: parts.month, day: parts.day, hour: parts.hour, minute: parts.minute };
}

// How far a timezone's clock is from UTC at an instant, in ms.
function offsetAt(at: number, tz: string): number {
  const w = wallClock(at, tz);
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute) - Math.floor(at / 60_000) * 60_000;
}

// The instant a day and time on a timezone's clock stand for. Around a
// clock change the offsets from a day before and a day after are both
// tried: a time that happens twice (clocks going back) is the first one,
// and a time that never happens (clocks going forward) moves on by the
// gap, so 2:30 on the morning New York springs forward is 3:30.
function instantOf(day: string, time: string, tz: string): number {
  const [y, m, d] = day.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const wall = Date.UTC(y, m - 1, d, hh, mm);
  if (Number.isNaN(wall)) return NaN;
  const before = wall - offsetAt(wall - DAY_MS, tz);
  const after = wall - offsetAt(wall + DAY_MS, tz);
  const real = [before, after].filter((at) => at + offsetAt(at, tz) === wall);
  return real.length ? Math.min(...real) : before;
}

const dayOf = (dueDate: Date | string) => (typeof dueDate === "string" ? dueDate.slice(0, 10) : dueDate.toISOString().slice(0, 10));

// A task's day and time on someone's clock. The time is stored as the
// person who set it typed it, in their timezone, so 14:00 from a manager
// in New York is 11:00 for a rep in Los Angeles, and 23:30 there is the
// next morning in Belgrade. A task with no time is a whole day, the same
// day for everyone. With no timezone the time is taken as already on tz.
export function taskInZone(t: { dueDate: Date | string; dueTime: string | null; timezone?: string | null }, tz: string): { day: string; time: string | null } {
  const day = dayOf(t.dueDate);
  if (!t.dueTime || !t.timezone || t.timezone === tz) return { day, time: t.dueTime };
  const from = isValidTimeZone(t.timezone) ? t.timezone : "UTC";
  const to = isValidTimeZone(tz) ? tz : "UTC";
  if (from === to) return { day, time: t.dueTime };
  const at = instantOf(day, t.dueTime, from);
  if (Number.isNaN(at)) return { day, time: t.dueTime };
  const w = wallClock(at, to);
  return { day: `${w.year}-${pad(w.month)}-${pad(w.day)}`, time: `${pad(w.hour)}:${pad(w.minute)}` };
}

// The task as someone on tz reads it: its day and time moved to their
// clock, and its timezone set to theirs, so doing it twice changes nothing.
export function taskOnClock<T extends { dueDate: Date; dueTime: string | null; timezone?: string | null }>(t: T, tz: string): T {
  const { day, time } = taskInZone(t, tz);
  if (time === t.dueTime && day === dayOf(t.dueDate)) return t.timezone === tz ? t : { ...t, timezone: tz };
  return { ...t, dueDate: new Date(`${day}T00:00:00Z`), dueTime: time, timezone: tz };
}

// A timed task can fall on another day on another clock, up to two days
// off between the farthest timezones. So a query for days on the viewer's
// clock reads timed tasks from a little wider, and taskOnClock then says
// which really fall on them. A task with no time is only on its own day.
export function widenForZones(range: { gte?: Date; lt?: Date }): { gte?: Date; lt?: Date } {
  return {
    ...(range.gte ? { gte: new Date(range.gte.getTime() - 2 * DAY_MS) } : {}),
    ...(range.lt ? { lt: new Date(range.lt.getTime() + 2 * DAY_MS) } : {}),
  };
}

export function dueOnDays(range: { gte?: Date; lt?: Date }) {
  return { OR: [{ dueTime: null, dueDate: range }, { dueTime: { not: null }, dueDate: widenForZones(range) }] };
}

// When a task is due, for someone whose timezone we may not know: on their
// clock when we do, otherwise as it was set, with the zone's short name
// ("Thu, Oct 8 · 14:00 EST") so it can't be read as their own 14:00.
export function formatTaskDueFor(t: { dueDate: Date | string; dueTime: string | null; timezone?: string | null }, tz: string | null): string {
  if (tz && isValidTimeZone(tz)) {
    const local = taskInZone(t, tz);
    return formatTaskDue(local.day, local.time);
  }
  const plain = formatTaskDue(t.dueDate, t.dueTime);
  if (!t.dueTime || !t.timezone || !isValidTimeZone(t.timezone)) return plain;
  const at = instantOf(dayOf(t.dueDate), t.dueTime, t.timezone);
  if (Number.isNaN(at)) return plain;
  const name = new Intl.DateTimeFormat("en-US", { timeZone: t.timezone, timeZoneName: "short" }).formatToParts(new Date(at)).find((p) => p.type === "timeZoneName")?.value;
  return name ? `${plain} ${name}` : plain;
}
