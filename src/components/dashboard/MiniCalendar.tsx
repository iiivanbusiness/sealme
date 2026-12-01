"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type KeyboardEvent, type MouseEvent } from "react";
import type { CalendarItem, CalendarMonth } from "@/lib/dashboard-overview";
import StartCallLink from "@/components/StartCallLink";
import { Icon } from "./icons";
import k from "./calendar.module.css";
import ui from "./ui.module.css";

// Weeks start on Sunday (US), like the grid the server sends.
const WEEKDAY_SHORT = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
// How many of a day's meetings show under the grid before "+N more", which
// opens the rest right here: the Calendar has no sales calls and no past
// days, and the iPhone app has no Calendar at all.
const SHOWN = 2;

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

// The part of a day's list that shows before "+N more": SHOWN in a row by
// the clock, from the first one that hasn't ended (today, the meeting on
// now and its Join stay in view), or from the start of a day that's over.
export function dayList(list: CalendarItem[], all: boolean): { shown: CalendarItem[]; more: number } {
  if (all || list.length <= SHOWN) return { shown: list, more: 0 };
  const ahead = list.findIndex((i) => !i.over);
  const start = Math.min(ahead < 0 ? 0 : ahead, list.length - SHOWN);
  return { shown: list.slice(start, start + SHOWN), more: list.length - SHOWN };
}

// One meeting under the grid: when (or Now), what and who it's with, then
// Join while it can still be joined and Start call until it's over; a
// meeting that's over just says Done.
function Item({ item }: { item: CalendarItem }) {
  const cls = `${k.ev}${item.running ? ` ${k.isNow}` : item.over ? ` ${k.isOver}` : ""}`;
  const who = item.who ?? item.title;
  return (
    <div className={cls}>
      <span className={k.evTime}>{item.running ? "Now" : (item.time ?? "Anytime")}</span>
      <span className={k.evBody}>
        <span className={k.evTitle} title={item.title}>{item.title}</span>
        {item.who &&
          (item.leadHref ? (
            <Link href={item.leadHref} className={k.evWho} title={item.who}>
              {item.who}
            </Link>
          ) : (
            <span className={k.evWho} title={item.who}>{item.who}</span>
          ))}
      </span>
      {item.over ? (
        <span className={k.done}>
          <Icon name="check" size={14} stroke={2} />
          Done
        </span>
      ) : (
        <span className={k.evActs}>
          {item.meetingUrl && (
            <a
              href={item.meetingUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={`${ui.btn} ${ui.btnXs} ${item.running ? ui.btnPrimary : ui.btnSoft}`}
              aria-label={`Join ${item.title}`}
              title="Join"
            >
              Join
            </a>
          )}
          <StartCallLink {...item.startCall} className={`${ui.btn} ${ui.btnXs} ${ui.btnSoft}`} label={`Start call with ${who}`}>
            <span aria-hidden className={k.rec} />
            <span className={k.callWord}>Start call</span>
          </StartCallLink>
        </span>
      )}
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
  const thisMonth = today.slice(0, 7);
  const showing = wanted ?? calendar.month;
  const prevRef = useRef<HTMLAnchorElement>(null);

  // step: a month back or on from the one showing (or the one asked
  // for), or "today" for this month.
  function go(e: MouseEvent<HTMLAnchorElement>, step: number | "today") {
    // A new tab or window (Cmd-click and the like) opens the page as usual.
    if (!loadMonth || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const month = step === "today" ? thisMonth : shiftMonth(wantedRef.current ?? calendar.month, step);
    // Today goes away once this month shows: the arrow beside it keeps focus.
    if (step === "today") prevRef.current?.focus();
    if (month === (wantedRef.current ?? calendar.month)) return;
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
    <section className={`${ui.card} ${k.card}`} id="calendar" aria-labelledby="mini-calendar-title">
      <div className={ui.cardHead}>
        <h2 id="mini-calendar-title" className={`${ui.cardTitle} ${k.title}`} aria-live="polite">
          {wanted ? monthLabel(wanted) : calendar.label}
        </h2>
        <div className={k.nav}>
          {showing !== thisMonth && (
            <Link href={`/dashboard?cal=${thisMonth}`} scroll={false} onClick={(e) => go(e, "today")} className={k.today}>
              Today
            </Link>
          )}
          <Link ref={prevRef} href={calendar.prevHref} scroll={false} onClick={(e) => go(e, -1)} className={`${ui.iconBtn} ${k.navBtn}`} aria-label="Previous month">
            <Icon name="chevLeft" size={17} stroke={1.8} />
          </Link>
          <Link href={calendar.nextHref} scroll={false} onClick={(e) => go(e, 1)} className={`${ui.iconBtn} ${k.navBtn}`} aria-label="Next month">
            <Icon name="chevRight" size={17} stroke={1.8} />
          </Link>
        </div>
      </div>

      <div className={k.dow} aria-hidden>
        {WEEKDAY_SHORT.map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>
      <div
        className={`${k.days}${loading ? ` ${k.busy}` : ""}`}
        role="group"
        aria-label={`${calendar.label}. Use the arrow keys to pick a day.`}
        aria-busy={loading || undefined}
        onKeyDown={onKey}
      >
        {days.map((d, i) => {
          const isSelected = d.day === selected;
          const cls = `${k.day}${d.inMonth ? "" : ` ${k.out}`}${d.isToday ? ` ${k.isToday}` : ""}${isSelected ? ` ${k.sel}` : ""}`;
          return (
            <button
              key={d.day}
              ref={(el) => {
                cells.current[i] = el;
              }}
              type="button"
              className={cls}
              tabIndex={isSelected ? 0 : -1}
              onClick={() => setSelected(d.day)}
              aria-pressed={isSelected}
              aria-current={d.isToday ? "date" : undefined}
              aria-label={`${dayName(d.day, i)}, ${d.count ? plural(d.count, "meeting", "meetings") : "no meetings"}`}
            >
              <span>{d.date}</span>
              {d.count > 0 && <i aria-hidden className={`${k.dots} ${d.count >= 3 ? k.dots3 : d.count === 2 ? k.dots2 : k.dots1}`} />}
            </button>
          );
        })}
      </div>

      {/* Tall enough for SHOWN meetings and the "+N more" line, so picking a
          day never changes the card's height (or the row's). */}
      <div className={`${k.list}${loading ? ` ${k.busy}` : ""}`}>
        <div className={k.listHead}>
          <b>{selected === today ? "Today" : dayName(selected, index, true)}</b>
          {list.length > 0 && <span>{plural(list.length, "meeting", "meetings")}</span>}
        </div>
        {shown.length === 0 ? (
          <div className={k.empty}>
            No meetings.{" "}
            {/* The Calendar is computer-only (phone-app.ts): the iPhone app has no link to it. */}
            <Link href="/calendar/new" className="not-on-phone-app">
              Add a meeting
            </Link>
          </div>
        ) : (
          <>
            {shown.map((item) => (
              <Item key={item.key} item={item} />
            ))}
            {list.length > SHOWN && (
              <button type="button" onClick={() => setPick({ ...current, all: !current.all })} aria-expanded={current.all} className={k.more}>
                {current.all ? "Show less" : `+${more.toLocaleString("en-US")} more`}
              </button>
            )}
          </>
        )}
      </div>
    </section>
  );
}
