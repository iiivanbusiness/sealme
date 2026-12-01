import type { ShellData } from "@/lib/shell-types";

export type NavItem = { href: string; label: string };
// collapsible: shown folded under its label until opened (or until the
// page you're on is in it).
export type NavGroup = { label: string; items: NavItem[]; collapsible?: boolean };

// The sidebar: the everyday screens on top (the day, the leads with every
// call, proposal and contract on them, the calendar, the templates they're
// made from), then Workspace, folded until opened: how it's going, the team
// and the settings. Team is for people who assign the work, once there's
// more than one person in the workspace; Admin for platform admins.
const ITEM = {
  dashboard: { href: "/dashboard", label: "Dashboard" },
  leads: { href: "/leads", label: "Leads" },
  calendar: { href: "/calendar", label: "Calendar" },
  templates: { href: "/templates", label: "Templates" },
  analytics: { href: "/analytics", label: "Analytics" },
  team: { href: "/team", label: "Team" },
  feedback: { href: "/feedback", label: "Feedback" },
  settings: { href: "/settings", label: "Settings" },
} satisfies Record<string, NavItem>;
export const ADMIN_ITEM: NavItem = { href: "/admin", label: "Admin" };

// members: active people in the workspace. Someone working alone has no
// one to hand work to, so Team would only be a page about themselves. The
// page stays at /team, and inviting people is in Settings (the setup
// guide's "Invite your team" goes there), so Team turns up once they have.
export function navGroupsFor({ admin, manager = false, members = 1, phone = false }: { admin: boolean; manager?: boolean; members?: number; phone?: boolean }): NavGroup[] {
  const people = [...(manager && members >= 2 ? [ITEM.team] : []), ITEM.settings, ITEM.feedback, ...(admin ? [ADMIN_ITEM] : [])];
  // The iPhone app is for calls and leads: the Dashboard records or uploads
  // a call, Leads has everything that came of them. Templates, the calendar
  // and the analytics stay on the computer (see phone-app.ts).
  if (phone) {
    return [
      { label: "", items: [ITEM.dashboard, ITEM.leads] },
      { label: "Workspace", items: people },
    ];
  }
  return [
    { label: "", items: [ITEM.dashboard, ITEM.leads, ITEM.calendar, ITEM.templates] },
    // Folded until opened (or until you're on one of its pages).
    { label: "Workspace", items: [ITEM.analytics, ...people], collapsible: true },
  ];
}

// The phone's bottom bar: the everyday screens, then "More" for the rest.
const MOBILE_PRIORITY = ["/dashboard", "/leads", "/calendar", "/templates"];
const MOBILE_PRIORITY_PHONE_APP = ["/dashboard", "/leads"];

export function mobilePrimaryItems(groups: NavGroup[], { phone = false }: { phone?: boolean } = {}): NavItem[] {
  const all = groups.flatMap((g) => g.items);
  return (phone ? MOBILE_PRIORITY_PHONE_APP : MOBILE_PRIORITY).map((href) => all.find((i) => i.href === href)).filter((i): i is NavItem => Boolean(i));
}

// The menu item lit up for a page: its own, or the one it belongs under. A
// proposal or contract opens from its lead's call (and a deleted one goes
// to the trash in the Leads menu), so the /deals pages light up Leads.
// Start a call and Next steps (the Dashboard's full list) are on the
// Dashboard.
export function activeNavHref(pathname: string, hrefs: string[]): string | undefined {
  const own = hrefs.find((href) => pathname === href || pathname.startsWith(href + "/"));
  if (own) return own;
  const home = pathname === "/deals/new" || pathname === "/today" ? "/dashboard" : pathname === "/deals" || pathname.startsWith("/deals/") ? "/leads" : null;
  return home && hrefs.includes(home) ? home : undefined;
}

const SCREEN_LABELS: { test: (path: string) => boolean; label: string }[] = [
  { test: (p) => p === "/dashboard", label: "Dashboard" },
  { test: (p) => p === "/today", label: "Next steps" },
  { test: (p) => p === "/team", label: "Team" },
  { test: (p) => p === "/calls", label: "Calls" },
  { test: (p) => p === "/record", label: "Record" },
  { test: (p) => p === "/deals/new", label: "Start a call" },
  { test: (p) => p === "/deals/trash", label: "Trash" },
  { test: (p) => /^\/deals\/[^/]+\/contract$/.test(p), label: "Review" },
  { test: (p) => /^\/deals\/[^/]+\/send$/.test(p), label: "Send" },
  { test: (p) => /^\/deals\/[^/]+$/.test(p), label: "Details" },
  { test: (p) => p === "/leads/new", label: "New lead" },
  { test: (p) => p === "/leads/import", label: "Import leads" },
  { test: (p) => /^\/leads\/[^/]+$/.test(p), label: "Lead" },
  { test: (p) => p === "/leads", label: "Leads" },
  { test: (p) => p === "/calendar/new", label: "New meeting" },
  { test: (p) => p === "/calendar", label: "Calendar" },
  { test: (p) => p === "/analytics", label: "Analytics" },
  { test: (p) => p === "/templates/new", label: "New template" },
  { test: (p) => p === "/templates/upload", label: "Upload template" },
  { test: (p) => p === "/templates/library", label: "Clause library" },
  { test: (p) => /^\/templates\/[^/]+\/edit$/.test(p), label: "Edit template" },
  { test: (p) => /^\/templates\/[^/]+$/.test(p), label: "Template" },
  { test: (p) => p === "/templates", label: "Templates" },
  { test: (p) => p === "/feedback", label: "Feedback" },
  { test: (p) => p === "/settings/import", label: "Bulk import" },
  { test: (p) => p === "/settings/developers", label: "API and webhooks" },
  { test: (p) => p === "/settings", label: "Settings" },
  { test: (p) => p === "/admin", label: "Admin" },
];

export function getScreenLabel(pathname: string): string {
  return SCREEN_LABELS.find((entry) => entry.test(pathname))?.label ?? "SealMe";
}

// ---------- The dock: each section's own menu (the violet shell) ----------
// What the dark menu beside the rail lists for the section you're in, with
// the counts from GET /api/shell (null until they arrive: the rows are
// drawn without their counts, so nothing moves when they come in). Pure,
// so the visibility rules are tested without a browser.


export type ShellCounts = ShellData["counts"];

// A route plus the query it needs: { tab: "all" } must be in the URL,
// { tab: null } must be absent. A row lights up when any of its matches does.
export type RouteMatch = { path: string; query?: Record<string, string | null> };

// The icon names are the shell's own (components/shell/icons.tsx).
export type DockIconName = "grid" | "users" | "plus" | "upload" | "trash" | "doc" | "calendar" | "team" | "bars";

export type DockLeaf = {
  id: string;
  label: string;
  href: string;
  count?: number;
  // What the count means, when the number alone wouldn't say ("3 today").
  countLabel?: string;
  match: RouteMatch[];
};
export type DockNode = DockLeaf & { icon: DockIconName; kids?: DockLeaf[] };

// Analytics' views (ANALYTICS_PERIODS in lib/analytics.ts, which can't be
// imported here: it reads cookies on the server). The first is the page's
// default, so it has no ?period=.
const ANALYTICS_VIEWS = [
  { key: "30d", label: "Last 30 days" },
  { key: "90d", label: "Last 90 days" },
  { key: "12m", label: "Last 12 months" },
] as const;
export const ANALYTICS_VIEW_KEYS: string[] = ANALYTICS_VIEWS.map((v) => v.key);

// section: the rail item you're on (activeNavHref). Settings, Feedback and
// Admin have no pages under them, so no menu. The iPhone app has no
// importing, trash or proposal previews (phone-app.ts keeps those on the
// computer); uploading a template needs canManageTemplates.
export function dockTreeFor(
  section: string | undefined,
  { phone = false, canManageTemplates = false, counts = null, members = null }: { phone?: boolean; canManageTemplates?: boolean; counts?: ShellCounts | null; members?: number | null } = {},
): DockNode[] {
  const c = counts;
  switch (section) {
    case "/dashboard":
      return [
        {
          id: "overview",
          label: "Overview",
          icon: "grid",
          href: "/dashboard",
          match: [{ path: "/dashboard" }],
          kids: [
            { id: "next-steps", label: "Next steps", href: "/today", match: [{ path: "/today" }] },
            ...(phone ? [] : [{ id: "papers", label: "Proposals and contracts", href: "/dashboard#papers", match: [] }]),
          ],
        },
        // The desktop app's recording page is /deals/new?mode=local (Start a
        // call, in the rail); without the mode it's the upload.
        { id: "upload-call", label: "Upload a call", icon: "upload", href: "/deals/new", match: [{ path: "/deals/new", query: { mode: null } }] },
      ];
    case "/leads":
      return [
        {
          id: "all-leads",
          label: "All leads",
          icon: "users",
          href: "/leads?tab=all",
          count: c?.leads.all,
          match: [{ path: "/leads", query: { tab: "all" } }],
          kids: [
            // Active is the page's default tab.
            { id: "active", label: "Active", href: "/leads", count: c?.leads.active, match: [{ path: "/leads", query: { tab: null } }, { path: "/leads", query: { tab: "active" } }] },
            { id: "clients", label: "Clients", href: "/leads?tab=clients", count: c?.leads.clients, match: [{ path: "/leads", query: { tab: "clients" } }] },
            { id: "inactive", label: "Inactive", href: "/leads?tab=inactive", count: c?.leads.inactive, match: [{ path: "/leads", query: { tab: "inactive" } }] },
          ],
        },
        { id: "new-lead", label: "New lead", icon: "plus", href: "/leads/new", match: [{ path: "/leads/new" }] },
        ...(phone
          ? []
          : ([
              { id: "import-leads", label: "Import leads", icon: "upload", href: "/leads/import", match: [{ path: "/leads/import" }] },
              { id: "trash", label: "Trash", icon: "trash", href: "/deals/trash", match: [{ path: "/deals/trash" }] },
            ] satisfies DockNode[])),
      ];
    case "/templates": {
      // Without ?kind the page opens on proposals once there are any, else
      // on contracts; until the counts arrive neither is lit.
      const proposalsFirst = c ? c.templates.proposals > 0 : null;
      const bare = { path: "/templates", query: { kind: null } };
      return [
        {
          id: "templates",
          label: "All templates",
          icon: "doc",
          href: "/templates",
          count: c ? c.templates.proposals + c.templates.contracts : undefined,
          match: [{ path: "/templates" }],
          kids: [
            { id: "proposals", label: "Proposals", href: "/templates?kind=proposal", count: c?.templates.proposals, match: [{ path: "/templates", query: { kind: "proposal" } }, ...(proposalsFirst === true ? [bare] : [])] },
            { id: "contracts", label: "Contracts", href: "/templates?kind=contract", count: c?.templates.contracts, match: [{ path: "/templates", query: { kind: "contract" } }, ...(proposalsFirst === false ? [bare] : [])] },
          ],
        },
        ...(canManageTemplates ? ([{ id: "upload-template", label: "Upload a template", icon: "upload", href: "/templates/upload", match: [{ path: "/templates/upload" }] }] satisfies DockNode[]) : []),
      ];
    }
    case "/calendar":
      // The page lists today onwards; the count is today's, and says so.
      return [
        {
          id: "meetings",
          label: "Upcoming",
          icon: "calendar",
          href: "/calendar",
          count: c?.meetingsToday,
          countLabel: c ? `${c.meetingsToday} today` : undefined,
          match: [{ path: "/calendar" }],
        },
        { id: "new-meeting", label: "New meeting", icon: "plus", href: "/calendar/new", match: [{ path: "/calendar/new" }] },
      ];
    case "/team":
      return [
        { id: "members", label: "Members", icon: "team", href: "/team", count: (c?.members ?? members) ?? undefined, match: [{ path: "/team" }] },
        // The invite form is the Team card in Settings.
        { id: "invite", label: "Invite a teammate", icon: "plus", href: "/settings#team", match: [] },
      ];
    case "/analytics":
      return [
        {
          id: "analytics",
          label: "Overview",
          icon: "bars",
          href: "/analytics",
          match: [{ path: "/analytics" }],
          kids: ANALYTICS_VIEWS.map((v, i) => ({
            id: `period-${v.key}`,
            label: v.label,
            href: i === 0 ? "/analytics" : `/analytics?period=${v.key}`,
            match: i === 0 ? [{ path: "/analytics", query: { period: null } }, { path: "/analytics", query: { period: v.key } }] : [{ path: "/analytics", query: { period: v.key } }],
          })),
        },
      ];
    default:
      return [];
  }
}

type QueryLike = { get(name: string): string | null };

function matches(m: RouteMatch, pathname: string, query: QueryLike): boolean {
  if (m.path !== pathname) return false;
  return Object.entries(m.query ?? {}).every(([key, want]) => {
    const got = query.get(key);
    return want === null ? !got : got === want;
  });
}

// Which rows are lit for a page. kid: the page's own row under a parent
// (the parent is lit with it, as in the prototype); node: a top row that is
// the page itself, or the parent of the lit kid; current: the row that is
// this very page (aria-current). A page under a section with no row of its
// own (a lead, a document) lights nothing in the menu; the rail still says
// where you are.
export function activeTreeIds(tree: DockNode[], pathname: string, query: QueryLike): { node?: string; kid?: string; current?: string } {
  for (const node of tree) {
    const kid = node.kids?.find((k) => k.match.some((m) => matches(m, pathname, query)));
    if (kid) return { node: node.id, kid: kid.id, current: kid.id };
  }
  const node = tree.find((n) => n.match.some((m) => matches(m, pathname, query)));
  return node ? { node: node.id, current: node.id } : {};
}

// The label of the lit row, for the breadcrumb (the page's own name when no
// row is lit).
export function activeTreeLabel(tree: DockNode[], pathname: string, query: QueryLike): { label: string; count?: number; countLabel?: string } | null {
  const { current } = activeTreeIds(tree, pathname, query);
  if (!current) return null;
  for (const node of tree) {
    if (node.id === current) return { label: node.label, count: node.count, countLabel: node.countLabel };
    const kid = node.kids?.find((k) => k.id === current);
    if (kid) return { label: kid.label, count: kid.count, countLabel: kid.countLabel };
  }
  return null;
}

// ---------- The dock's search: pages ----------
// Leads, companies and documents come from GET /api/search; the pages are
// matched right here as you type.
export type SearchPage = { label: string; href: string; sub: string };

export function searchPagesFor({ groups, phone = false, canManageTemplates = false }: { groups: NavGroup[]; phone?: boolean; canManageTemplates?: boolean }): SearchPage[] {
  const nav = groups.flatMap((g) => g.items).map((i) => ({ label: i.label, href: i.href, sub: `Go to ${i.label}` }));
  const extra: SearchPage[] = [
    { label: "Next steps", href: "/today", sub: "Everything that needs you" },
    { label: "New lead", href: "/leads/new", sub: "Add a lead by hand" },
    ...(phone
      ? []
      : [
          { label: "Import leads", href: "/leads/import", sub: "From a CSV file" },
          { label: "New meeting", href: "/calendar/new", sub: "Add a meeting to the calendar" },
          ...(canManageTemplates ? [{ label: "Upload a template", href: "/templates/upload", sub: "A contract or proposal you already use" }] : []),
        ]),
  ];
  return [...nav, ...extra];
}

// Pages whose name has the words typed, the ones starting with them first.
export function matchPages(pages: SearchPage[], q: string, limit = 3): SearchPage[] {
  const needle = q.trim().toLowerCase();
  if (!needle) return [];
  const hits = pages.filter((p) => p.label.toLowerCase().includes(needle));
  const starts = hits.filter((p) => p.label.toLowerCase().startsWith(needle));
  const rest = hits.filter((p) => !p.label.toLowerCase().startsWith(needle));
  return [...starts, ...rest].slice(0, limit);
}
