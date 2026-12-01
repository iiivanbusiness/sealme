import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ActivityChart as Chart, CalendarDay, CalendarItem, CalendarMonth, Metric, NextStep, PaperCard } from "@/lib/dashboard-overview";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => "/dashboard" }));
vi.mock("@/components/dashboard/SendReminderButton", () => ({
  default: ({ dealId, compact }: { dealId: string; compact?: boolean }) => h("button", { "data-remind": dealId, "data-compact": String(Boolean(compact)) }, "Remind"),
}));
// The server action behind Mark done (it reads the database).
vi.mock("@/app/(app)/leads/task-actions", () => ({ setTasksDone: vi.fn(async (ids: string[]) => ({ done: ids.length })) }));

import MetricCard, { DeltaChip, valueSize } from "./MetricCard";
import NextSteps, { helpButtonRoom, moveTab, tabsFor } from "./NextSteps";
import MiniCalendar, { dayList, shiftMonth } from "./MiniCalendar";
import ActivityChart from "./ActivityChart";
import PaperStrip from "./PaperStrip";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'").replace(/\s+/g, " ");
// The opening tags in the markup that carry this attribute.
const tagsWith = (html: string, attr: string) => (html.match(/<[^>]+>/g) ?? []).filter((tag) => tag.includes(attr));

describe("MetricCard", () => {
  const metric = (o: Partial<Metric>): Metric => ({
    key: "calls",
    label: "Calls",
    value: "128",
    delta: { label: "+12%", dir: "up" },
    sub: null,
    visual: { kind: "bars", values: [1, 2, 3, 4, 5, 6, 7] },
    highlight: false,
    foot: "vs 114 before",
    reps: {
      shown: [
        { id: "u1", name: "Alex Morgan", initials: "AM", color: "#6A4CF5" },
        { id: "u2", name: "Jamie Moss", initials: "JM", color: "#C2367A" },
        { id: "u3", name: "Sam Kim", initials: "SK", color: "#0F7F73" },
      ],
      more: 1,
    },
    ...o,
  });

  it("is a folder with the number, the change without its sign, who brought it and what it compares with", () => {
    const html = renderToStaticMarkup(h(MetricCard, { metric: metric({}) }));
    expect(html).toContain('aria-label="Calls"');
    expect(text(html)).toContain("Calls 128");
    // The arrow carries the sign; screen readers hear it in words.
    expect(html).toContain('data-dir="up"');
    expect(text(html)).toContain(" 12% ");
    expect(text(html)).not.toContain("+12%");
    expect(text(html)).toContain("Up 12% on the 30 days before");
    expect(text(html)).toContain("vs 114 before");
    // Three faces and "+1", named for screen readers and on hover.
    expect(html).toContain('data-reps="3"');
    expect(html).toContain('aria-label="By Alex Morgan, Jamie Moss, Sam Kim and 1 more"');
    expect(html).toContain('title="Jamie Moss"');
    expect(text(html)).toContain("AM JM SK +1");
  });

  it("names a single rep, and leaves the faces out when nobody brought anything", () => {
    const one = renderToStaticMarkup(h(MetricCard, { metric: metric({ reps: { shown: [{ id: "u1", name: "Alex Morgan", initials: "AM", color: "#6A4CF5" }], more: 0 } }) }));
    expect(one).toContain('aria-label="By Alex Morgan"');
    const two = renderToStaticMarkup(h(MetricCard, { metric: metric({ reps: { shown: metric({}).reps.shown.slice(0, 2), more: 0 } }) }));
    expect(two).toContain('aria-label="By Alex Morgan and Jamie Moss"');
    const none = renderToStaticMarkup(h(MetricCard, { metric: metric({ reps: { shown: [], more: 0 }, foot: null }) }));
    expect(none).not.toContain("data-reps");
    expect(text(none)).not.toContain("vs 114 before");
  });

  it("says which way the number went, a first time, or that it held", () => {
    const down = renderToStaticMarkup(h(DeltaChip, { delta: { label: "-8%", dir: "down" } }));
    expect(down).toContain('data-dir="down"');
    expect(text(down)).toContain("Down 8% on the 30 days before");
    expect(text(renderToStaticMarkup(h(DeltaChip, { delta: { label: "New", dir: "new" } })))).toContain("New, none in the 30 days before");
    expect(text(renderToStaticMarkup(h(DeltaChip, { delta: { label: "0%", dir: "flat" } })))).toContain("Same as the 30 days before");
    expect(text(renderToStaticMarkup(h(MetricCard, { metric: metric({ delta: null }) })))).not.toContain("30 days before");
  });

  it("draws Value signed as the highlighted folder with the seal, other currencies beside the number", () => {
    const value = renderToStaticMarkup(h(MetricCard, { metric: metric({ key: "value", label: "Value signed", value: "$12.4K", highlight: true, sub: "+ EUR 2K", foot: "from 7 contracts" }) }));
    expect(value).toContain('data-metric="value"');
    expect(value).toContain("seal-black.png");
    expect(text(value)).toContain("$12.4K + EUR 2K");
    expect(text(value)).toContain("from 7 contracts");
    expect(renderToStaticMarkup(h(MetricCard, { metric: metric({}) }))).not.toContain("seal-black.png");
  });

  it("shrinks long values so they fit a narrow folder", () => {
    expect(valueSize("128")).toBe(32);
    expect(valueSize("$12.4K")).toBe(32);
    expect(valueSize("$1,234.5K")).toBe(26);
    expect(valueSize("EUR 12,345.6K")).toBe(21);
    expect(renderToStaticMarkup(h(MetricCard, { metric: metric({ value: "EUR 12,345.6K" }) }))).toContain("--value-size:21px");
  });
});

describe("PaperStrip", () => {
  const paper = (o: Partial<PaperCard>): PaperCard => ({
    id: "d1",
    href: "/deals/d1",
    kind: "Contract",
    title: "Master Services Agreement",
    client: "Acme Corp",
    amount: "$48,000",
    status: { label: "Signed", tone: "good" },
    when: "Nov 29",
    opened: true,
    validUntil: null,
    signers: { client: "Dana Lee", us: "Alex Morgan" },
    sealed: true,
    signHere: false,
    draft: false,
    ...o,
  });

  it("draws a signed contract as paper with both names signed and our wax seal, opening the deal", () => {
    const html = renderToStaticMarkup(h(PaperStrip, { papers: [paper({})], workspace: "Northbeam Sales" }));
    expect(text(html)).toContain("Proposals and contracts");
    expect(html).toContain('href="/deals/d1"');
    expect(html).toContain('aria-label="See details: Master Services Agreement, Acme Corp. Signed, Nov 29"');
    expect(text(html)).toContain("Acme Corp and Northbeam Sales");
    expect(text(html)).toContain("Fee $48,000");
    expect(html).toContain('data-signed="client"');
    expect(html).toContain('data-signed="us"');
    expect(text(html)).toContain("Dana Lee");
    expect(html).toContain("data-sealed");
    expect(html).toContain("seal-white.png");
    // A signed one was opened, but the seal says more.
    expect(html).not.toContain("data-opened");
    expect(html).not.toContain("data-draft");
    expect(html).not.toContain("data-sign-here");
    // No count and no See all: there's no page with them all yet.
    expect(text(html)).not.toContain("See all");
  });

  it("shows Sign here on a contract waiting on the client, with its last day and that it was opened", () => {
    const html = renderToStaticMarkup(
      h(PaperStrip, {
        papers: [paper({ status: { label: "Viewed", tone: "new" }, sealed: false, signHere: true, validUntil: "Valid until Dec 12", signers: { client: null, us: "Alex Morgan" } })],
        workspace: "Northbeam Sales",
      }),
    );
    expect(html).toContain("data-sign-here");
    expect(text(html)).toContain("Sign here");
    expect(text(html)).toContain("Valid until Dec 12");
    expect(html).toContain("data-opened");
    expect(html).not.toContain('data-signed="client"');
    expect(html).toContain('data-signed="us"');
    expect(html).not.toContain("data-sealed");
  });

  it("stamps a draft, and leaves out a fee that isn't set", () => {
    const html = renderToStaticMarkup(
      h(PaperStrip, { papers: [paper({ status: { label: "Draft", tone: "quiet" }, amount: null, opened: false, sealed: false, draft: true, signers: { client: null, us: null } })], workspace: null }),
    );
    expect(html).toContain("data-draft");
    expect(text(html)).toContain("DRAFT");
    expect(html).not.toContain('data-clause="fee"');
    expect(html).not.toContain("data-signed");
    // Without the workspace's name, only the client.
    expect(text(html)).not.toContain("Acme Corp and");
  });

  it("gives a proposal its valid date and Opened instead of signature lines", () => {
    const html = renderToStaticMarkup(
      h(PaperStrip, {
        papers: [paper({ kind: "Proposal", title: "Platform rollout", status: { label: "Viewed", tone: "new" }, sealed: false, validUntil: "Valid until Dec 14", signers: { client: null, us: null } })],
        workspace: "Northbeam Sales",
      }),
    );
    expect(text(html)).toContain("Proposal");
    expect(text(html)).toContain("Valid until Dec 14");
    expect(html).toContain("data-opened");
    expect(html).not.toContain('data-clause="valid"');
    expect(html).not.toContain("data-signed");
  });

  it("keeps its place with one short line when there's nothing to show, so the menu's link lands on it", () => {
    const html = renderToStaticMarkup(h(PaperStrip, { papers: [], workspace: "Northbeam Sales" }));
    expect(html).toContain('id="papers"');
    expect(text(html)).toContain("Proposals and contracts you send show up here.");
    expect(html).toContain("data-empty");
    // No button of its own: the page already has Upload or paste a call.
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("<ul");
    // With papers, no empty line.
    expect(renderToStaticMarkup(h(PaperStrip, { papers: [paper({})], workspace: null }))).not.toContain("data-empty");
  });
});

describe("NextSteps", () => {
  const step = (i: number, o: Partial<NextStep> = {}): NextStep => ({
    key: `s${i}`,
    tone: "normal",
    title: `Step ${i}`,
    detail: null,
    when: null,
    href: `/leads/l${i}`,
    group: null,
    icon: "todo",
    taskId: null,
    lead: null,
    due: null,
    action: "Open",
    ...o,
  });
  const counts = { late: 2, papers: 3, calls: 1 };

  it("lists the first eight, says how many in all, with See all to the full list", () => {
    const rows = Array.from({ length: 10 }, (_, i) => step(i + 1));
    const html = renderToStaticMarkup(h(NextSteps, { rows, total: 12, counts }));
    expect(text(html)).toContain("Next steps 12");
    expect(text(html)).toContain("Step 8");
    expect(text(html)).not.toContain("Step 9");
    expect(text(html)).toContain("Showing 8 of 12");
    expect(text(html)).toContain("See all 12");
    expect(html).toContain('href="/today"');
    // No Owner column: every step here is the viewer's own.
    expect(text(html)).not.toContain("Owner");
  });

  it("has tabs for late steps, papers and calls to check, with their counts, All first", () => {
    const html = renderToStaticMarkup(h(NextSteps, { rows: [step(1)], total: 9, counts }));
    expect(html).toContain('role="tablist"');
    const tabs = tagsWith(html, 'role="tab"');
    expect(tabs).toHaveLength(4);
    expect(tabs[0]).toContain('aria-selected="true"');
    expect(tabs.slice(1).every((t) => t.includes('aria-selected="false"'))).toBe(true);
    expect(text(html)).toContain("All 9 Late 2 Proposals and contracts 3 Calls to check 1");
  });

  it("has no proposals and contracts tab in the iPhone app, and the arrow keys skip it there", () => {
    const html = renderToStaticMarkup(h(NextSteps, { rows: [step(1)], total: 9, counts, phone: true }));
    const tabs = tagsWith(html, 'role="tab"');
    expect(tabs).toHaveLength(3);
    expect(html).not.toContain('data-tab="papers"');
    expect(text(html)).toContain("All 9 Late 2 Calls to check 1");
    expect(text(html)).not.toContain("Proposals and contracts");

    expect(tabsFor(false).map((x) => x.id)).toEqual(["all", "late", "papers", "calls"]);
    const phone = tabsFor(true).map((x) => x.id);
    expect(phone).toEqual(["all", "late", "calls"]);
    // From Late, right goes to Calls to check; End is the last tab shown; round the ends.
    expect(phone[moveTab(1, "ArrowRight", phone.length) as number]).toBe("calls");
    expect(phone[moveTab(0, "End", phone.length) as number]).toBe("calls");
    expect(moveTab(2, "ArrowRight", 3)).toBe(0);
    expect(moveTab(0, "ArrowLeft", 3)).toBe(2);
    expect(moveTab(2, "Home", 3)).toBe(0);
    expect(moveTab(1, "Enter", 3)).toBeNull();
  });

  it("keeps the selection bar and its toast clear of the help button in the corner, at every width", () => {
    // Where the card is at each width the app is checked at: the rail is
    // 72px from 768px up, the dock 272px beside the page above 1100px when
    // open, the page at most 1280px wide with 28px sides (16px on a phone).
    const card = (w: number, dock: boolean) => {
      if (w < 768) return { left: 16, width: w - 32 };
      const start = 72 + (w > 1100 && dock ? 272 : 0);
      const main = Math.min(1280, w - start);
      const left = start + (w - start - main) / 2 + 28;
      return { left, width: main - 56 };
    };
    // Where the bar ends with the room kept: centered, at most 780px wide.
    const barEnd = (left: number, width: number, room: number) => left + (width - room) / 2 + Math.min(780, width - room) / 2;
    for (let w = 360; w <= 1800; w += 1) {
      for (const dock of [true, false]) {
        const { left, width } = card(w, dock);
        const room = helpButtonRoom(left, width, w);
        // At least 8px before the button, whose left edge is 68px in on a
        // phone and 72px from 768px up.
        expect(barEnd(left, width, room)).toBeLessThanOrEqual(w - 80);
        // No more room than it takes: the bar stays as wide, and as centered, as it can.
        if (room > 0) expect(barEnd(left, width, room - 1)).toBeGreaterThan(w - 80);
      }
    }
    // The widths the app is checked at.
    expect(helpButtonRoom(16, 343, 375)).toBe(64);
    expect(helpButtonRoom(100, 640, 768)).toBe(52);
    expect(helpButtonRoom(100, 772, 900)).toBe(52);
    expect(helpButtonRoom(100, 896, 1024)).toBe(0);
    expect(helpButtonRoom(372, 880, 1280)).toBe(4);
    expect(helpButtonRoom(372, 1040, 1440)).toBe(0);
    expect(helpButtonRoom(400, 1224, 1680)).toBe(0);
    expect(helpButtonRoom(264, 1224, 1680)).toBe(0);
  });

  it("puts a tick only on to-dos, and the header tick picks only those", () => {
    const html = renderToStaticMarkup(
      h(NextSteps, {
        rows: [
          step(1, { tone: "urgent", title: "Follow up with Jane Doe", taskId: "t1", group: "late", due: { label: "Nov 28", tone: "urgent" } }),
          step(2, { title: "Approve the contract for Acme", icon: "shield", action: "Review", group: "papers" }),
          step(3, { title: "Call Joe", taskId: "t3", icon: "phone", due: { label: "14:00", tone: "due" } }),
        ],
        total: 3,
        counts,
      }),
    );
    expect(html).toContain('aria-label="Select: Follow up with Jane Doe"');
    expect(html).toContain('aria-label="Select: Call Joe"');
    expect(html).not.toContain('aria-label="Select: Approve the contract for Acme"');
    expect(html).toContain('aria-label="Select every to-do shown"');
    expect(tagsWith(html, 'type="checkbox"')).toHaveLength(3);
    // Nothing picked yet, so no bar.
    expect(html).not.toContain('aria-label="Selected steps"');
  });

  it("leaves the header tick out when no to-do is shown", () => {
    const html = renderToStaticMarkup(h(NextSteps, { rows: [step(1, { action: "Review", icon: "shield" })], total: 1, counts }));
    expect(html).not.toContain('type="checkbox"');
    expect(html).not.toContain("Select every");
  });

  it("marks an urgent step, shows who it's about and when it's due, and gives a proposal a one-tap reminder", () => {
    const html = renderToStaticMarkup(
      h(NextSteps, {
        rows: [
          step(1, {
            tone: "urgent",
            title: "Follow up with Jane Doe",
            detail: "Late, due Nov 28 · Acme",
            taskId: "t1",
            group: "late",
            lead: { name: "Jane Doe", initials: "JD", color: "#2F64D6", href: "/leads/l-jane" },
            due: { label: "Nov 28", tone: "urgent" },
          }),
          step(2, { title: "Remind Acme about the proposal", href: "/deals/d1", icon: "send", group: "papers", action: "Remind", remind: { dealId: "d1", contractId: "c1", to: "jane@acme.com" } }),
          step(3, { title: "Check 3 calls", href: "/calls", icon: "wave", group: "calls", action: "Check" }),
        ],
        total: 3,
        counts,
      }),
    );
    expect(text(html)).toContain("Urgent: Follow up with Jane Doe");
    expect(text(html)).toContain("Late, due Nov 28 · Acme");
    expect(html).toContain('href="/leads/l-jane"');
    expect(text(html)).toContain("JD Jane Doe");
    expect(text(html)).toContain("Nov 28");
    expect(html).toContain('data-remind="d1"');
    expect(html).toContain('data-compact="true"');
    // The rest open where they're done.
    expect(html).toMatch(/href="\/calls"[^>]*>\s*<span>Check<\/span>/);
    expect(html).toMatch(/href="\/leads\/l1"[^>]*>\s*<span>Open<\/span>/);
  });

  it("says so when there's nothing to do", () => {
    const html = renderToStaticMarkup(h(NextSteps, { rows: [], total: 0, counts: { late: 0, papers: 0, calls: 0 } }));
    expect(text(html)).toContain("Nothing left here. You're all caught up.");
    expect(text(html)).not.toContain("Showing");
  });

  it("opens or hides the setup guide when its steps show", async () => {
    const hideSetup = async () => {};
    const html = renderToStaticMarkup(h(NextSteps, { rows: [step(1), step(2, { tone: "setup", title: "Connect your CRM", href: "/settings#crm", icon: "gear", action: "Connect" })], total: 2, counts, hideSetup }));
    expect(html).toContain('href="/dashboard?guide=open#setup"');
    expect(text(html)).toContain("Hide setup");
    expect(html).toMatch(/href="\/settings#crm"[^>]*>\s*<span>Connect<\/span>/);
    const none = renderToStaticMarkup(h(NextSteps, { rows: [step(1)], total: 1, counts, hideSetup }));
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
    expect(html).toContain('aria-label="Sunday, November 1, no meetings"');
    expect(text(html)).toContain("Today 4 meetings");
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
    // This month is showing: no way back to it needed.
    expect(html).not.toContain('href="/dashboard?cal=2026-11"');
  });

  it("offers Today from another month", () => {
    const html = renderToStaticMarkup(h(MiniCalendar, { calendar: calendar({ month: "2026-12", label: "December 2026", selected: "2026-12-01", items: {} }) }));
    expect(html).toMatch(/href="\/dashboard\?cal=2026-11"[^>]*>\s*Today\s*</);
  });

  it("says a meeting that's over is done, with nothing left to press", () => {
    const html = renderToStaticMarkup(h(MiniCalendar, { calendar: calendar({ items: { "2026-11-30": [item(1, { over: true, meetingUrl: "https://meet.test/x", who: "Ana Silva" })] } }) }));
    expect(text(html)).toContain("Meeting 1 Ana Silva Done");
    expect(html).not.toContain("Join Meeting 1");
    expect(html).not.toContain("Start call with");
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
  const chart = (calls: number[], o: Partial<Chart> = {}): Chart => ({
    points: calls.map((c, i) => ({ day: `2026-11-${String(i + 1).padStart(2, "0")}`, label: `Nov ${i + 1}`, calls: c, minutes: c * 12 })),
    total: calls.reduce((s, c) => s + c, 0),
    minutesTotal: calls.reduce((s, c) => s + c * 12, 0),
    averageCall: "12 min",
    rates: [
      { label: "Opened", value: "64%", delta: { label: "+5 pts", dir: "up" }, hint: "Proposals and contracts the client opened.", note: null },
      { label: "Win rate", value: "41%", delta: null, hint: "Contracts signed out of those sent.", note: "7 of 17" },
    ],
    ...o,
  });

  it("sums up the month for screen readers, with the rates and the average call", () => {
    const html = renderToStaticMarkup(h(ActivityChart, { chart: chart([0, 2, 5, 1]) }));
    expect(text(html)).toContain("8 calls in the last 30 days, the most on Nov 3 with 5 calls.");
    expect(text(html)).toContain("96 minutes recorded.");
    expect(text(html)).toContain("Opened 64% +5 pts");
    expect(text(html)).toContain("Win rate 41% 7 of 17");
    expect(html).toContain('title="Contracts signed out of those sent."');
    expect(text(html)).toContain("Average call 12 min");
  });

  it("opens on calls, with minutes a tap away", () => {
    const html = renderToStaticMarkup(h(ActivityChart, { chart: chart([0, 2, 5, 1]) }));
    expect(text(html)).toContain("Calls per day");
    expect(text(html)).toContain("8 calls in the last 30 days");
    expect(html).toContain('data-mode="calls"');
    expect(html).toMatch(/aria-pressed="true"[^>]*>Calls</);
    expect(html).toMatch(/aria-pressed="false"[^>]*>Minutes</);
    expect(html).toContain('aria-label="Calls a day. Use the left and right arrow keys to read each day."');
  });

  it("leaves the average call out when no call was timed", () => {
    expect(text(renderToStaticMarkup(h(ActivityChart, { chart: chart([1, 2], { averageCall: null }) })))).not.toContain("Average call");
  });

  it("offers Start a call when there were no calls", () => {
    const html = renderToStaticMarkup(h(ActivityChart, { chart: chart([0, 0, 0], { averageCall: null }) }));
    expect(text(html)).toContain("No calls in the last 30 days");
    expect(html).toContain('href="/deals/new"');
    // Nothing to switch between.
    expect(html).not.toContain("aria-pressed");
  });
});
