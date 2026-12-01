import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { RecentCompany, SearchResult, ShellPlan } from "@/lib/shell-types";

vi.mock("next/navigation", () => ({
  usePathname: () => "/leads",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
// The bell's server actions (they read the database).
vi.mock("@/app/(app)/notifications/actions", () => ({ getUnreadNotifications: vi.fn(), markNotificationRead: vi.fn(), markAllNotificationsRead: vi.fn() }));

import { dockTreeFor, navGroupsFor, searchPagesFor, type ShellCounts } from "@/lib/nav-config";
import PlanCard from "./PlanCard";
import MinutesMeter, { WAVE_BARS, formatMinutes, minutesTip, usedBars } from "./MinutesMeter";
import RecentLeads from "./RecentLeads";
import { TreeView } from "./DockTree";
import { CrumbsView } from "./Breadcrumbs";
import { searchResults } from "./DockSearch";
import { NAV_ICON, navIcon } from "./icons";
import { badgeText, timeAgo } from "./NotificationBell";

// The text a reader sees, apostrophes and ampersands as typed.
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
// The opening tags in the markup that carry this attribute.
const tagsWith = (html: string, attr: string) => (html.match(/<[^>]+>/g) ?? []).filter((tag) => tag.includes(attr));
const q = (params: Record<string, string> = {}) => new URLSearchParams(params);

const plan = (o: Partial<ShellPlan> = {}): ShellPlan => ({
  name: "Pro",
  used: 412,
  allowance: 1000,
  left: 588,
  percent: 41.2,
  level: "ok",
  resets: "Dec 1",
  ...o,
});

const COUNTS: ShellCounts = {
  leads: { all: 1280, active: 61, clients: 17, inactive: 1202 },
  templates: { proposals: 3, contracts: 5 },
  meetingsToday: 2,
  meetingsWeek: 6,
  members: 4,
};

describe("Plan card", () => {
  it("shows the minutes left, the plan and when it resets, and the way to add more", () => {
    const html = renderToStaticMarkup(h(PlanCard, { plan: plan({ left: 1588 }), pending: false }));
    expect(text(html)).toContain("1,588 minutes left");
    expect(text(html)).toContain("Pro plan · resets Dec 1");
    expect(html).toContain('href="/settings#plan"');
    expect(text(html)).toContain("Add minutes");
    expect(html).toContain('aria-label="412 of 1,000 minutes used"');
    expect(html).toContain("width:41.2%");
    // Never in the apps, where minutes aren't bought.
    expect(html).toMatch(/^<div class="web-only /);
    expect(html).not.toContain("undefined");
  });

  it("says so when the minutes are used up, with the bar full", () => {
    const html = renderToStaticMarkup(h(PlanCard, { plan: plan({ used: 1200, left: 0, percent: 120, level: "over" }), pending: false }));
    expect(text(html)).toContain("No minutes left");
    expect(html).toContain("width:100%");
  });

  it("holds its place while the data loads, and is gone for someone without a plan", () => {
    const pending = renderToStaticMarkup(h(PlanCard, { plan: null, pending: true }));
    expect(pending).not.toContain("Add minutes");
    expect(pending).toContain('aria-hidden="true"');
    expect(renderToStaticMarkup(h(PlanCard, { plan: null, pending: false }))).toBe("");
  });
});

describe("Minutes meter", () => {
  it("lights the used share of the bars", () => {
    expect(WAVE_BARS).toHaveLength(34);
    expect(usedBars(0)).toBe(0);
    expect(usedBars(50)).toBe(17);
    expect(usedBars(100)).toBe(34);
    expect(usedBars(180)).toBe(34);
    expect(usedBars(-5)).toBe(0);
  });

  it("says what's left, or how far over, and when it resets", () => {
    expect(minutesTip(plan())).toBe("588 minutes left · resets Dec 1");
    expect(minutesTip(plan({ used: 1250, left: 0, level: "over" }))).toBe("Over by 250 minutes · resets Dec 1");
    expect(formatMinutes(12345.4)).toBe("12,345");
  });

  it("links to the plan, with the numbers for a screen reader and the tooltip tied to it", () => {
    const html = renderToStaticMarkup(h(MinutesMeter, { plan: plan(), pending: false }));
    expect(html).toContain('href="/settings#plan"');
    expect(html).toContain('aria-label="412 of 1,000 call minutes used this month"');
    expect(html).toContain('aria-describedby="sm-minutes-tip"');
    expect(html).toContain('id="sm-minutes-tip"');
    expect(text(html)).toContain("Pro plan 412 / 1,000 min");
    expect(html.match(/<i /g)).toHaveLength(34);
    expect(html).toContain("web-only");
  });

  it("holds its place while the data loads, and shows nothing without a plan", () => {
    const pending = renderToStaticMarkup(h(MinutesMeter, { plan: null, pending: true }));
    expect(pending).toContain('aria-hidden="true"');
    expect(pending).not.toContain("href=");
    expect(renderToStaticMarkup(h(MinutesMeter, { plan: null, pending: false }))).toBe("");
  });
});

describe("Recent leads", () => {
  const lead = (id: string, name: string, tag: RecentCompany["leads"][number]["tag"] = null) => ({
    id,
    name,
    initials: name.split(" ").map((w) => w[0]).join(""),
    color: "#6A4CF5",
    href: `/leads/${id}`,
    tag,
  });
  const companies: RecentCompany[] = [
    { key: "northwind", label: "Northwind Labs", mark: "NL", color: "#0F7F73", leads: [lead("l1", "Priya Shah", { label: "Signed", tone: "good" }), lead("l2", "Tom Reed")] },
    { key: "acme", label: "Acme Inc", mark: "AI", color: "#C2367A", leads: [lead("l3", "Ana Diaz", { label: "Waiting", tone: "due" })] },
    { key: "globex", label: "Globex", mark: "G", color: "#5434E0", leads: [lead("l4", "Sam Kim")] },
  ];

  it("opens the first two companies and folds the rest", () => {
    const html = renderToStaticMarkup(h(RecentLeads, { recent: companies, live: new Set<string>() }));
    expect(tagsWith(html, "aria-expanded").map((t) => t.match(/aria-expanded="(\w+)"/)?.[1])).toEqual(["true", "true", "false"]);
    expect(html).toContain('href="/leads/l1"');
    expect(html).toContain('href="/leads/l3"');
    expect(html).not.toContain('href="/leads/l4"');
    expect(text(html)).toContain("Northwind Labs 2 , 2 leads");
    expect(text(html)).toContain("Globex 1 , 1 lead");
  });

  it("tags each lead, and marks the one on a call now", () => {
    const html = renderToStaticMarkup(h(RecentLeads, { recent: companies, live: new Set(["l2"]) }));
    expect(text(html)).toContain("Priya Shah Signed");
    expect(text(html)).toContain("Ana Diaz Waiting");
    expect(text(html)).toContain("Tom Reed On a call now");
    expect(text(html).match(/On a call now/g)).toHaveLength(1);
  });

  it("holds rows while loading, says when there are none, and always offers a new lead", () => {
    const loading = renderToStaticMarkup(h(RecentLeads, { recent: null, live: new Set<string>() }));
    expect(loading).not.toContain("aria-expanded");
    expect(loading).toContain('href="/leads/new"');
    const empty = renderToStaticMarkup(h(RecentLeads, { recent: [], live: new Set<string>() }));
    expect(text(empty)).toContain("No leads yet.");
    expect(empty).toContain('href="/leads"');
  });
});

describe("The dock's tree", () => {
  const tree = dockTreeFor("/leads", { counts: COUNTS });

  it("lights the page's row and its parent, with the counts", () => {
    const html = renderToStaticMarkup(h(TreeView, { tree, label: "Leads", pathname: "/leads", query: q({ tab: "clients" }) }));
    expect(html).toContain('aria-label="Leads"');
    const current = tagsWith(html, 'aria-current="page"');
    expect(current).toHaveLength(1);
    expect(current[0]).toContain('href="/leads?tab=clients"');
    expect(text(html)).toContain("All leads 1,280");
    expect(text(html)).toContain("Clients 17");
    expect(html).toContain('aria-label="Fold All leads"');
    expect(html).not.toContain("undefined");
    expect(html).toContain('href="/leads/import"');
  });

  it("marks nothing as this page on a lead of its own", () => {
    const html = renderToStaticMarkup(h(TreeView, { tree, label: "Leads", pathname: "/leads/abc", query: q() }));
    expect(html).not.toContain("aria-current");
  });

  it("leaves the counts out until they arrive", () => {
    const html = renderToStaticMarkup(h(TreeView, { tree: dockTreeFor("/leads"), label: "Leads", pathname: "/leads", query: q() }));
    expect(text(html)).not.toMatch(/\d/);
  });
});

describe("Breadcrumbs", () => {
  const items = navGroupsFor({ admin: false, manager: true, members: 3 }).flatMap((g) => g.items);

  it("names the section, then the page with its count and a menu of the section's pages", () => {
    const html = renderToStaticMarkup(h(CrumbsView, { items, tree: dockTreeFor("/leads", { counts: COUNTS }), pathname: "/leads", query: q() }));
    expect(html).toContain('aria-label="Breadcrumb"');
    expect(html).toContain('href="/leads"');
    expect(text(html)).toContain("Leads / Active 61 , the other pages in Leads");
    expect(html).toContain('aria-expanded="false"');
  });

  it("drops the section when the page has its name, and the menu when there's one page", () => {
    const html = renderToStaticMarkup(h(CrumbsView, { items, tree: [], pathname: "/settings", query: q() }));
    expect(text(html)).toBe("Settings");
    expect(html).toContain('aria-current="page"');
    expect(html).not.toContain("aria-expanded");
  });

  it("says what a count means when the number alone wouldn't", () => {
    const html = renderToStaticMarkup(h(CrumbsView, { items, tree: dockTreeFor("/calendar", { counts: COUNTS }), pathname: "/calendar", query: q() }));
    expect(text(html)).toContain("Calendar / Upcoming 2 today");
  });
});

describe("Search results", () => {
  const pages = searchPagesFor({ groups: navGroupsFor({ admin: false, manager: true, members: 3 }) });
  const acme: SearchResult[] = [
    { kind: "Lead", label: "Ana Diaz", sub: "Acme Inc", href: "/leads/l3" },
    { kind: "Company", label: "Acme Inc", sub: "3 leads", href: "/leads?q=Acme" },
  ];

  it("matches only pages for a single letter, without asking the server", () => {
    const r = searchResults("l", null, pages);
    expect(r.loading).toBe(false);
    expect(r.results.every((x) => x.kind === "Page")).toBe(true);
  });

  it("puts the server's answer first, then the pages", () => {
    const r = searchResults("lea", { q: "lea", results: acme }, pages);
    expect(r.loading).toBe(false);
    expect(r.results.slice(0, 2)).toEqual(acme);
    expect(r.results.slice(2).map((x) => x.label)).toEqual(["Leads", "New lead", "Import leads"]);
  });

  it("keeps the last answer while the next one loads, but not for other words", () => {
    expect(searchResults("acme", { q: "acm", results: acme }, pages)).toMatchObject({ loading: true, results: acme });
    expect(searchResults("zed", { q: "acm", results: acme }, pages)).toEqual({ loading: true, results: [] });
  });

  it("shows six of the server's results at most", () => {
    const many = Array.from({ length: 9 }, (_, i): SearchResult => ({ kind: "Lead", label: `Lead ${i}`, sub: null, href: `/leads/${i}` }));
    expect(searchResults("zz", { q: "zz", results: many }, pages).results).toHaveLength(6);
  });
});

describe("Shell helpers", () => {
  it("has an icon for every section", () => {
    expect(navIcon("/nowhere")).toBe("grid");
    for (const item of navGroupsFor({ admin: true, manager: true, members: 3 }).flatMap((g) => g.items)) expect(NAV_ICON).toHaveProperty([item.href]);
  });

  it("caps the bell's badge and counts times from when the list opened", () => {
    expect(badgeText(3)).toBe("3");
    expect(badgeText(12)).toBe("9+");
    const now = Date.parse("2026-11-30T12:00:00Z");
    expect(timeAgo("2026-11-30T11:55:00Z", now)).toBe("5m ago");
  });
});
