"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type KeyboardEvent, type MouseEvent } from "react";
import type { CalendarItem, CalendarMonth } from "@/lib/dashboard-overview";
import StartCallLink from "@/components/StartCallLink";

// Weeks start on Sunday (US), like the grid the server sends.
const WEEKDAY_LETTERS = ["S", "M", "T", "W", "T", "F", "S"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
// How many of a day's meetings show under the grid before "+N more", which
// opens the rest right here: the Calendar has no sales calls and no past
// days, and the iPhone app has no Calendar at all.
const SHOWN = 2;
const ICON_BUTTON = { padding: 0, width: 28, height: 28, justifyContent: "center" } as const;

const plural = (v: number, one: string, many: string) => `${v.toLocaleString("en-US")} ${v === 1 ? one : many}`;
// Months as YYYY-MM, moved and named without a time zone.
export const shiftMonth = (month: string, months: number) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + months, 1)).toISOString().slice(0, 7);
};
const monthLabel = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1] ?? ""} ${month.slice(0, 4)}`;

// A day's name from its place in the grid and its YYYY-MM-DD, never from a
// Date: the server already put the days on the viewer's clock, and the
// browser's own zone could read them a day off.
function dayName(day: string, index: number, short = false): string {
  const month = MONTHS[Number(day.slice(5, 7)) - 1] ?? "";
  const weekday = WEEKDAYS[index % 7];
  return short ? `${weekday.slice(0, 3)}, ${month.slice(0, 3)} ${Number(day.slice(8, 10))}` : `${weekday}, ${month} ${Number(day.slice(8, 10))}`;
}

function VideoIcon() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" width={14} height={14} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
      <rect x="1.75" y="4" width="8.5" height="8" rx="1.75" />
      <path d="m10.25 7 4-2.25v6.5l-4-2.25" />
    </svg>
  );
}

function RecordIcon() {
  return <span aria-hidden className="record-dot inline-block h-2 w-2 rounded-full" />;
}

// The part of a day's list that shows before "+N more": SHOWN in a row by
// the clock, from the first one that hasn't ended (today, the meeting on
// now and its Join stay in view), or from the start of a day that's over.
export function dayList(list: CalendarItem[], all: boolean): { shown: CalendarItem[]; more: number } {
  if (all || list.length <= SHOWN) return { shown: list, more: 0 };
  const ahead = list.findIndex((i) => !i.over);
  const start = Math.min(ahead < 0 ? 0 : ahead, list.length - SHOWN);
  return { shown: list.slice(start, start + SHOWN), more: list.length - SHOWN };
}

// One meeting under the grid: when (or Now), what, who it's with, then Join
// and Start call as small round buttons.
function Item({ item }: { item: CalendarItem }) {
  return (
    <div className="flex min-w-0 items-center gap-2 py-1.5" style={item.over ? { opacity: 0.6 } : undefined}>
      <span
        className={`font-mono-tab flex min-w-[46px] flex-none justify-center rounded-[8px] px-1.5 py-1 text-[11.5px] font-medium${item.running ? " chip-success" : ""}`}
        style={item.running ? undefined : { background: "var(--surface-2)" }}
      >
        {item.running ? "Now" : (item.time ?? "Anytime")}
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-medium leading-snug" title={item.title}>{item.title}</div>
        {item.who &&
          (item.leadHref ? (
            <Link href={item.leadHref} className="block truncate text-[12px] leading-snug" style={{ color: "var(--ink-muted)" }} title={item.who}>
              {item.who}
            </Link>
          ) : (
            <div className="truncate text-[12px] leading-snug" style={{ color: "var(--ink-muted)" }} title={item.who}>{item.who}</div>
          ))}
      </div>
      <div className="flex flex-none items-center gap-1">
        {item.meetingUrl && !item.over && (
          <a href={item.meetingUrl} target="_blank" rel="noopener noreferrer" className="btn btn-secondary" style={ICON_BUTTON} aria-label={`Join ${item.title}`} title="Join">
            <VideoIcon />
          </a>
        )}
        <StartCallLink {...item.startCall} className="btn btn-secondary" style={ICON_BUTTON} label={`Start call with ${item.who ?? item.title}`}>
          <RecordIcon />
        </StartCallLink>
      </div>
    </div>
  );
}

// The month on the Dashboard: today filled in, a dot under each day with a
// meeting or a sales call, and the picked day's list under the grid. The
// arrows load the month before or after into this same card (loadMonth,
// only the calendar, so it's quick), the arrow keeps focus, and the
// address keeps the month (?cal=YYYY-MM) for a reload. Without loadMonth,
// or if it fails, they open /dashboard?cal= instead. A pick made in
// another month starts over on this one's first day (calendar.selected).
export default function MiniCalendar({ calendar: sent, loadMonth }: { calendar: CalendarMonth; loadMonth?: (month: string) => Promise<CalendarMonth> }) {
  const router = useRouter();
  // The month the arrows loaded, over the one the page sent, until the
  // page sends another (a refresh after a reminder goes out, say).
  const [loaded, setLoaded] = useState<{ over: CalendarMonth; month: CalendarMonth } | null>(null);
  const calendar = loaded && loaded.over === sent ? loaded.month : sent;
  // The month the arrows last asked for, while it loads: its name shows
  // at once, and a quicker second press goes on from it.
  const [wanted, setWanted] = useState<string | null>(null);
  const wantedRef = useRef<string | null>(null);
  const asking = useRef(false);
  const [pending, startLoading] = useTransition();
  // Dimmed from the press itself, not only once the load has started.
  const loading = pending || wanted !== null;
  const { days, items, today } = calendar;
  const [pick, setPick] = useState({ month: calendar.month, day: calendar.selected, all: false });
  const current = pick.month === calendar.month ? pick : { month: calendar.month, day: calendar.selected, all: false };
  const selected = current.day;
  const setSelected = (day: string) => setPick({ month: calendar.month, day, all: false });
  const cells = useRef<(HTMLButtonElement | null)[]>([]);
  const index = Math.max(0, days.findIndex((d) => d.day === selected));
  const list = items[selected] ?? [];
  const { shown, more } = dayList(list, current.all);

  function go(e: MouseEvent<HTMLAnchorElement>, step: number) {
    // A new tab or window (Cmd-click and the like) opens the page as usual.
    if (!loadMonth || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const month = shiftMonth(wantedRef.current ?? calendar.month, step);
    wantedRef.current = month;
    setWanted(month);
    if (!asking.current) ask(loadMonth, month, sent);
  }

  // One month asked for at a time (the server runs them one by one anyway):
  // presses made while it loads only move `wanted`, and the month they end
  // on is asked for next, so a run of presses costs two loads at most.
  function ask(load: (month: string) => Promise<CalendarMonth>, month: string, over: CalendarMonth) {
    asking.current = true;
    startLoading(async () => {
      let next: CalendarMonth | null = null;
      try {
        next = await load(month);
      } catch {
        next = null;
      }
      asking.current = false;
      const latest = wantedRef.current;
      if (latest && latest !== month) {
        ask(load, latest, over);
        return;
      }
      wantedRef.current = null;
      // Signed out, offline, or a server that doesn't know the month:
      // the page for it says what's wrong.
      if (!next || next.month !== month) {
        router.push(`/dashboard?cal=${month}`, { scroll: false });
        startLoading(() => setWanted(null));
        return;
      }
      const shown = next;
      startLoading(() => {
        setLoaded({ over, month: shown });
        setWanted(null);
      });
      const query = new URLSearchParams(window.location.search);
      query.set("cal", month);
      window.history.replaceState(null, "", `?${query.toString()}`);
    });
  }

  // Arrow keys move the pick through the grid (one Tab stop for the whole
  // month), Home and End to the start and end of the week.
  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    const moves: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -(index % 7), End: 6 - (index % 7) };
    if (!(e.key in moves)) return;
    e.preventDefault();
    const next = Math.min(days.length - 1, Math.max(0, index + moves[e.key]));
    setSelected(days[next].day);
    cells.current[next]?.focus();
  }

  return (
    <section className="glass-card glass-card-solid flex min-w-0 flex-col p-4 sm:p-5 xl:p-4" aria-labelledby="mini-calendar-title">
      <div className="flex items-center justify-between gap-2">
        <h2 id="mini-calendar-title" className="truncate text-[15px] font-medium" aria-live="polite">{wanted ? monthLabel(wanted) : calendar.label}</h2>
        <div className="flex flex-none items-center gap-1">
          <Link href={calendar.prevHref} scroll={false} onClick={(e) => go(e, -1)} className="row-hover flex h-7 w-7 items-center justify-center rounded-full" style={{ color: "var(--ink)" }} aria-label="Previous month">
            <svg aria-hidden viewBox="0 0 16 16" width={14} height={14} fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
              <path d="M10 3.5 5.5 8l4.5 4.5" />
            </svg>
          </Link>
          <Link href={calendar.nextHref} scroll={false} onClick={(e) => go(e, 1)} className="row-hover flex h-7 w-7 items-center justify-center rounded-full" style={{ color: "var(--ink)" }} aria-label="Next month">
            <svg aria-hidden viewBox="0 0 16 16" width={14} height={14} fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
              <path d="M6 3.5 10.5 8 6 12.5" />
            </svg>
          </Link>
        </div>
      </div>

      <div className="mt-2 grid grid-cols-7 text-center text-[11px] font-medium" style={{ color: "var(--ink-muted)" }} aria-hidden>
        {WEEKDAY_LETTERS.map((d, i) => (
          <div key={i} className="py-1">{d}</div>
        ))}
      </div>
      <div
        className="grid grid-cols-7 transition-opacity"
        role="group"
        aria-label={`${calendar.label}. Use the arrow keys to pick a day.`}
        aria-busy={loading || undefined}
        style={loading ? { opacity: 0.5 } : undefined}
        onKeyDown={onKey}
      >
        {days.map((d, i) => {
          const isSelected = d.day === selected;
          const ring = isSelected ? (d.isToday ? "0 0 0 2px var(--surface-1), 0 0 0 3.5px var(--ink)" : "inset 0 0 0 1.5px var(--ink)") : undefined;
          return (
            <div key={d.day} className="flex justify-center">
              <button
                ref={(el) => {
                  cells.current[i] = el;
                }}
                type="button"
                tabIndex={isSelected ? 0 : -1}
                onClick={() => setSelected(d.day)}
                aria-pressed={isSelected}
                aria-current={d.isToday ? "date" : undefined}
                aria-label={`${dayName(d.day, i)}${d.count ? `, ${plural(d.count, "meeting", "meetings")}` : ""}`}
                className={`font-mono-tab relative flex h-8 w-8 items-center justify-center rounded-full text-[12.5px] xl:h-7 xl:w-7 2xl:h-8 2xl:w-8${d.isToday ? "" : " row-hover"}`}
                style={{
                  background: d.isToday ? "var(--primary)" : undefined,
                  color: d.isToday ? "var(--on-primary)" : d.inMonth ? "var(--ink)" : "var(--ink-muted)",
                  opacity: !d.inMonth && !d.isToday ? 0.55 : undefined,
                  fontWeight: d.isToday || isSelected ? 600 : 400,
                  boxShadow: ring,
                }}
              >
                {d.date}
                {d.count > 0 && (
                  <span aria-hidden className="absolute bottom-[3px] left-1/2 h-[3.5px] w-[3.5px] -translate-x-1/2 rounded-full" style={{ background: d.isToday ? "var(--on-primary)" : "var(--ink)" }} />
                )}
              </button>
            </div>
          );
        })}
      </div>

      {/* Tall enough for SHOWN meetings and the "+N more" line, so picking a
          day never changes the card's height (or the row's). */}
      <div className="mt-2 flex min-h-[136px] flex-col border-t pt-2.5 transition-opacity" style={{ borderColor: "var(--hairline-soft)", opacity: loading ? 0.5 : undefined }}>
        <div className="flex items-center justify-between gap-2 text-[12px]">
          <span className="truncate font-medium" style={{ color: "var(--ink-muted)" }}>{selected === today ? "Today" : dayName(selected, index, true)}</span>
          {/* The Calendar is computer-only (phone-app.ts): the iPhone app has no link to it. */}
          <Link href="/calendar" className="not-on-phone-app flex-none font-medium" style={{ color: "var(--accent-blue)" }}>
            Calendar
          </Link>
        </div>
        {shown.length === 0 ? (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2 text-[13px]" style={{ color: "var(--ink-muted)" }}>
            No meetings
            <Link href="/calendar/new" className="not-on-phone-app font-medium" style={{ color: "var(--accent-blue)" }}>
              Add a meeting
            </Link>
          </div>
        ) : (
          <div className="mt-1 flex flex-col">
            {shown.map((item) => (
              <Item key={item.key} item={item} />
            ))}
            {list.length > SHOWN && (
              <button
                type="button"
                onClick={() => setPick({ ...current, all: !current.all })}
                aria-expanded={current.all}
                className="self-start pt-1 text-[12px] font-medium"
                style={{ color: "var(--accent-blue)" }}
              >
                {current.all ? "Show less" : `+${more.toLocaleString("en-US")} more`}
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
