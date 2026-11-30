import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ActivityChart as Chart, CalendarDay, CalendarItem, CalendarMonth, Metric, NextStep } from "@/lib/dashboard-overview";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/dashboard/SendReminderButton", () => ({
  default: ({ dealId, compact }: { dealId: string; compact?: boolean }) => h("button", { "data-remind": dealId, "data-compact": String(Boolean(compact)) }, "Remind"),
}));

import MetricCard, { valueSize } from "./MetricCard";
import NextSteps from "./NextSteps";
import MiniCalendar, { dayList, shiftMonth } from "./MiniCalendar";
import ActivityChart from "./ActivityChart";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'").replace(/\s+/g, " ");

describe("MetricCard", () => {
  const metric = (o: Partial<Metric>): Metric => ({ key: "calls", label: "Calls", value: "128", delta: { label: "+12%", dir: "up" }, sub: null, visual: { kind: "bars", values: [1, 2, 3, 4, 5, 6, 7] }, highlight: false, ...o });

  it("shows the number, how it compares and what it compares with", () => {
    const html = renderToStaticMarkup(h(MetricCard, { metric: metric({}) }));
    expect(text(html)).toContain("Calls");
    expect(text(html)).toContain("128");
    expect(html).toContain("chip-success");
    expect(text(html)).toContain("+12% vs last 30 days");
  });

  it("draws a drop in the urgent tone, and keeps the dark card's chip in its own ink", () => {
    expect(renderToStaticMarkup(h(MetricCard, { metric: metric({ delta: { label: "-8%", dir: "down" } }) }))).toContain("var(--tone-urgent)");
    const dark = renderToStaticMarkup(h(MetricCard, { metric: metric({ key: "value", value: "$12.4K", highlight: true, visual: { kind: "line", values: [0, 5, 5, 9] }, sub: "+ EUR 2K" }) }));
    expect(dark).toContain("var(--surface-inverted)");
    expect(dark).not.toContain("chip-success");
    expect(text(dark)).toContain("+ EUR 2K");
  });

  it("leaves the comparison out when there's nothing to compare", () => {
    expect(text(renderToStaticMarkup(h(MetricCard, { metric: metric({ delta: null }) })))).not.toContain("vs last 30 days");
  });

  it("shrinks long values so they fit a narrow card", () => {
    expect(valueSize("128")).toBe(26);
    expect(valueSize("$12.4K")).toBe(26);
    expect(valueSize("$1,234.5K")).toBe(21);
    expect(valueSize("EUR 12,345.6K")).toBe(17);
  });
});

describe("NextSteps", () => {
  const step = (i: number, o: Partial<NextStep> = {}): NextStep => ({ key: `s${i}`, tone: "normal", title: `Step ${i}`, detail: null, when: null, href: `/leads/l${i}`, ...o });

  it("lists the first five, with See all to the full list", () => {
    const rows = Array.from({ length: 7 }, (_, i) => step(i + 1));
    const html = renderToStaticMarkup(h(NextSteps, { rows, total: 12 }));
    expect(text(html)).toContain("Next steps 12");
    expect(text(html)).toContain("Step 5");
    expect(text(html)).not.toContain("Step 6");
    expect(html).toContain('href="/today"');
  });

  it("marks a late step and gives a proposal a one-tap reminder", () => {
    const html = renderToStaticMarkup(
      h(NextSteps, {
        rows: [
          step(1, { tone: "urgent", title: "Follow up with Jane Doe", when: "Late", detail: "Late, due Nov 28 · Acme" }),
          step(2, { title: "Remind Acme about the proposal", href: "/deals/d1", remind: { dealId: "d1", contractId: "c1", to: "jane@acme.com" } }),
        ],
        total: 2,
      }),
    );
    expect(text(html)).toContain("Urgent: Follow up with Jane Doe");
    expect(text(html)).toContain("Late");
    expect(html).toContain('data-remind="d1"');
    expect(html).toContain('data-compact="true"');
  });

  it("says so when there's nothing to do", () => {
    expect(text(renderToStaticMarkup(h(NextSteps, { rows: [], total: 0 })))).toContain("You're all caught up.");
  });

  it("opens or hides the setup guide when its steps show", async () => {
    const hideSetup = async () => {};
    const html = renderToStaticMarkup(h(NextSteps, { rows: [step(1), step(2, { tone: "setup", title: "Connect your CRM", href: "/settings#crm" })], total: 2, hideSetup }));
    expect(html).toContain('href="/dashboard?guide=open#setup"');
    expect(text(html)).toContain("Hide setup");
    const none = renderToStaticMarkup(h(NextSteps, { rows: [step(1)], total: 1, hideSetup }));
    expect(none).not.toContain("guide=open");
    expect(text(none)).not.toContain("Hide setup");
  });
});

describe("MiniCalendar", () => {
  // November 2026: the grid starts on Sunday Nov 1.
  const days: CalendarDay[] = Array.from({ length: 42 }, (_, i) => {
    const date = new Date(Date.UTC(2026, 10, 1 + i));
    const day = date.toISOString().slice(0, 10);
    return { day, date: date.getUTCDate(), inMonth: date.getUTCMonth() === 10, isToday: day === "2026-11-30", count: day === "2026-11-30" ? 4 : 0 };
  });
  const item = (i: number, o: Partial<CalendarItem> = {}): CalendarItem => ({ key: `e${i}`, time: `1${i}:00`, title: `Meeting ${i}`, who: null, leadHref: null, meetingUrl: null, startCall: {}, running: false, over: false, ...o });
  const calendar = (o: Partial<CalendarMonth> = {}): CalendarMonth => ({
    month: "2026-11",
    label: "November 2026",
    today: "2026-11-30",
    prevHref: "/dashboard?cal=2026-10",
    nextHref: "/dashboard?cal=2026-12",
    days,
    items: { "2026-11-30": [item(1, { running: true, who: "Dana Lee", leadHref: "/leads/l-dana", startCall: { leadId: "l-dana" }, meetingUrl: "https://meet.google.com/x" }), item(2), item(3), item(4)] },
    selected: "2026-11-30",
    ...o,
  });

  it("opens on today, with its first two meetings and the rest a tap away in the card", () => {
    const html = renderToStaticMarkup(h(MiniCalendar, { calendar: calendar() }));
    expect(text(html)).toContain("November 2026");
    expect(html).toContain('aria-current="date"');
    expect(html).toContain('aria-label="Monday, November 30, 4 meetings"');
    expect(text(html)).toContain("Today");
    expect(text(html)).toContain("Now Meeting 1 Dana Lee");
    expect(html).toContain('href="/leads/l-dana"');
    expect(html).toContain('href="/deals/new?lead=l-dana"');
    expect(html).toContain('aria-label="Join Meeting 1"');
    expect(text(html)).not.toContain("Meeting 3");
    expect(text(html)).not.toContain("Meeting 4");
    expect(text(html)).toContain("+2 more");
    // "+2 more" opens the rest here: the Calendar has no sales calls or past days, the iPhone app no Calendar.
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toMatch(/href="\/calendar"[^>]*>\s*\+2 more/);
    // Each Start call says who it's for.
    expect(html).toContain('aria-label="Start call with Dana Lee"');
    expect(html).toContain('aria-label="Start call with Meeting 2"');
    expect(html).toContain('href="/dashboard?cal=2026-10"');
    expect(html).toContain('href="/dashboard?cal=2026-12"');
  });

  it("keeps the meeting on now in view, and never leaves a sales call out of reach", () => {
    // 14:05: three meetings over, one running, and a sales call with no time.
    const list = [
      item(1, { time: "09:00", over: true }),
      item(2, { time: "10:00", over: true }),
      item(3, { time: "11:00", over: true }),
      item(4, { time: "14:00", running: true, meetingUrl: "https://meet.test/x" }),
      item(5, { key: "t-call", time: null, title: "Sales call" }),
    ];
    const collapsed = dayList(list, false);
    expect(collapsed.shown.map((i) => i.key)).toEqual(["e4", "t-call"]);
    expect(collapsed.more).toBe(3);
    expect(dayList(list, true)).toEqual({ shown: list, more: 0 });
    // A day gone by: from its start, the rest behind "+N more" in the card.
    const past = list.slice(0, 3).concat(item(6, { time: "16:00", over: true }));
    expect(dayList(past, false)).toEqual({ shown: list.slice(0, 2), more: 2 });
    expect(dayList(list.slice(0, 2), false)).toEqual({ shown: list.slice(0, 2), more: 0 });
  });

  it("moves a month at a time across the year", () => {
    expect(shiftMonth("2026-11", 1)).toBe("2026-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
  });

  it("says when the picked day is free, with a way to add a meeting", () => {
    const html = renderToStaticMarkup(h(MiniCalendar, { calendar: calendar({ selected: "2026-11-02" }) }));
    expect(text(html)).toContain("Mon, Nov 2");
    expect(text(html)).toContain("No meetings");
    expect(html).toContain('href="/calendar/new"');
  });
});

describe("ActivityChart", () => {
  const chart = (calls: number[]): Chart => ({
    points: calls.map((c, i) => ({ day: `2026-11-${String(i + 1).padStart(2, "0")}`, label: `Nov ${i + 1}`, calls: c })),
    total: calls.reduce((s, c) => s + c, 0),
    rates: [
      { label: "Opened", value: "64%", delta: { label: "+5 pts", dir: "up" }, hint: "Proposals and contracts the client opened." },
      { label: "Win rate", value: "-", delta: null, hint: "Contracts signed out of those sent." },
    ],
  });

  it("sums up the month for screen readers, with the two rates", () => {
    const html = renderToStaticMarkup(h(ActivityChart, { chart: chart([0, 2, 5, 1]) }));
    expect(text(html)).toContain("8 calls in the last 30 days, the most on Nov 3 with 5 calls.");
    expect(text(html)).toContain("Opened 64% +5 pts");
    expect(html).toContain('title="Contracts signed out of those sent."');
  });

  it("offers Start a call when there were no calls", () => {
    const html = renderToStaticMarkup(h(ActivityChart, { chart: chart([0, 0, 0]) }));
    expect(text(html)).toContain("No calls in the last 30 days");
    expect(html).toContain('href="/deals/new"');
  });
});
