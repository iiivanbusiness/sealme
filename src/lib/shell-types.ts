// What the app shell's dark menu (the dock) and top bar show, fetched by
// the client from GET /api/shell (src/app/api/shell/route.ts, built by
// loadShellData in src/lib/shell-data.ts) and GET /api/search. The layout
// does not re-render on navigation, so the shell refetches this on route
// changes instead of computing it in AppShell.

export type ShellData = {
  counts: {
    leads: { all: number; active: number; clients: number; inactive: number }; // the /leads tabs, with leadAccess applied
    templates: { proposals: number; contracts: number };
    meetingsToday: number; // calendarEvent today on the viewer's clock (what /calendar lists)
    meetingsWeek: number; // the next 7 days from the start of today
    members: number | null; // active teammates; null unless the viewer can manage the team
  };
  recent: RecentCompany[]; // up to 5 companies, most recent activity first
  plan: ShellPlan | null; // only for viewers who manage the workspace, never in the iPhone app (the UI also adds .web-only)
  live: string[]; // lead ids on a desktop call right now (status recording, updated in the last 15 minutes)
};

export type ShellPlan = {
  name: string; // "Pro"
  used: number; // minutes used this month
  allowance: number;
  left: number; // never below 0
  percent: number; // 0 to 100, usagePercent()
  level: "ok" | "near" | "over"; // usageLevel()
  resets: string; // "Dec 1" (months run on UTC)
};

export type RecentCompany = {
  key: string; // the company trimmed and lower-cased, or "lead:<id>" for a lead with no company
  label: string; // the company as written, or the lead's name when there's no company
  mark: string; // initials of label
  color: string; // avatarColor(label)
  leads: RecentLead[];
};

export type RecentLead = {
  id: string;
  name: string;
  initials: string;
  color: string; // avatarColor(id)
  href: string; // "/leads/<id>"
  tag: { label: "Signed" | "Opened" | "Waiting"; tone: "good" | "new" | "due" } | null;
};

export type SearchResult = {
  kind: "Lead" | "Company" | "Proposal" | "Contract" | "Page";
  label: string;
  sub: string | null;
  href: string;
};

// GET /api/search?q= (2+ characters). Pages are matched on the client.
export type SearchResponse = { results: SearchResult[] };
