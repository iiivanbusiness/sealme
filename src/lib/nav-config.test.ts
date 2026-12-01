import { describe, expect, it } from "vitest";
import {
  ANALYTICS_VIEW_KEYS,
  activeNavHref,
  activeTreeIds,
  activeTreeLabel,
  dockTreeFor,
  getScreenLabel,
  matchPages,
  navGroupsFor,
  searchPagesFor,
  type DockNode,
  type ShellCounts,
} from "./nav-config";
import { ANALYTICS_PERIODS } from "./analytics";

const hrefsOf = (groups: ReturnType<typeof navGroupsFor>) => groups.flatMap((g) => g.items.map((i) => i.href));

describe("Team in the menu", () => {
  it("shows to a manager once the workspace has two or more people", () => {
    expect(hrefsOf(navGroupsFor({ admin: false, manager: true, members: 2 }))).toContain("/team");
    expect(hrefsOf(navGroupsFor({ admin: false, manager: true, members: 5, phone: true }))).toContain("/team");
  });

  it("is left out for someone working alone", () => {
    expect(hrefsOf(navGroupsFor({ admin: false, manager: true, members: 1 }))).not.toContain("/team");
    expect(hrefsOf(navGroupsFor({ admin: false, manager: true, members: 1, phone: true }))).not.toContain("/team");
    expect(hrefsOf(navGroupsFor({ admin: false, manager: true }))).not.toContain("/team");
  });

  it("is never there for a rep", () => {
    expect(hrefsOf(navGroupsFor({ admin: false, manager: false, members: 8 }))).not.toContain("/team");
  });

  it("keeps Settings, where people are invited, either way", () => {
    expect(hrefsOf(navGroupsFor({ admin: false, manager: true, members: 1 }))).toContain("/settings");
  });
});

describe("Which menu item is lit up", () => {
  const hrefs = hrefsOf(navGroupsFor({ admin: false, manager: true, members: 3 }));

  it("lights up the page's own item, and its pages under it", () => {
    expect(activeNavHref("/leads", hrefs)).toBe("/leads");
    expect(activeNavHref("/leads/abc123", hrefs)).toBe("/leads");
    expect(activeNavHref("/templates/abc/edit", hrefs)).toBe("/templates");
    expect(activeNavHref("/team", hrefs)).toBe("/team");
  });

  it("lights up Leads on a proposal or contract, and the trash", () => {
    expect(activeNavHref("/deals/abc123", hrefs)).toBe("/leads");
    expect(activeNavHref("/deals/abc123/contract", hrefs)).toBe("/leads");
    expect(activeNavHref("/deals/abc123/send", hrefs)).toBe("/leads");
    expect(activeNavHref("/deals/trash", hrefs)).toBe("/leads");
  });

  it("lights up the Dashboard on Start a call", () => {
    expect(activeNavHref("/deals/new", hrefs)).toBe("/dashboard");
  });

  it("lights up the Dashboard on Next steps, its full list", () => {
    expect(activeNavHref("/today", hrefs)).toBe("/dashboard");
    expect(getScreenLabel("/today")).toBe("Next steps");
  });

  it("names the Settings and Templates sub-pages instead of falling back to SealMe", () => {
    expect(getScreenLabel("/settings/import")).toBe("Bulk import");
    expect(getScreenLabel("/settings/developers")).toBe("API and webhooks");
    expect(getScreenLabel("/templates/library")).toBe("Clause library");
    expect(getScreenLabel("/templates/abc123")).toBe("Template");
  });

  it("doesn't mistake a look-alike path, and lights nothing for a page with no item", () => {
    expect(activeNavHref("/dealsx", hrefs)).toBeUndefined();
    expect(activeNavHref("/leadsx", hrefs)).toBeUndefined();
    expect(activeNavHref("/calls", hrefs)).toBeUndefined();
  });

  it("lights nothing when the item it belongs under isn't in the menu", () => {
    expect(activeNavHref("/deals/abc123", ["/dashboard", "/settings"])).toBeUndefined();
  });
});

// ---------- The dock's tree ----------

const COUNTS: ShellCounts = {
  leads: { all: 128, active: 41, clients: 17, inactive: 70 },
  templates: { proposals: 3, contracts: 5 },
  meetingsToday: 2,
  meetingsWeek: 6,
  members: 4,
};

const q = (params: Record<string, string> = {}) => new URLSearchParams(params);
// Every row's id, kids after their parent.
const idsOf = (tree: DockNode[]) => tree.flatMap((n) => [n.id, ...(n.kids ?? []).map((k) => k.id)]);

describe("The dock's tree for each section", () => {
  it("has no menu where a section has no pages under it", () => {
    expect(dockTreeFor("/settings")).toEqual([]);
    expect(dockTreeFor("/feedback")).toEqual([]);
    expect(dockTreeFor("/admin")).toEqual([]);
    expect(dockTreeFor(undefined)).toEqual([]);
  });

  it("leaves importing, the trash and the paper previews to the computer", () => {
    expect(idsOf(dockTreeFor("/leads"))).toEqual(["all-leads", "active", "clients", "inactive", "new-lead", "import-leads", "trash"]);
    expect(idsOf(dockTreeFor("/leads", { phone: true }))).toEqual(["all-leads", "active", "clients", "inactive", "new-lead"]);
    expect(idsOf(dockTreeFor("/dashboard"))).toContain("papers");
    expect(idsOf(dockTreeFor("/dashboard", { phone: true }))).not.toContain("papers");
  });

  it("offers uploading a template only to someone who may", () => {
    expect(idsOf(dockTreeFor("/templates"))).not.toContain("upload-template");
    expect(idsOf(dockTreeFor("/templates", { canManageTemplates: true }))).toContain("upload-template");
  });

  it("puts the counts on their rows, and none before they arrive", () => {
    const leads = dockTreeFor("/leads", { counts: COUNTS });
    expect(leads[0].count).toBe(128);
    expect(leads[0].kids?.map((k) => k.count)).toEqual([41, 17, 70]);
    expect(dockTreeFor("/leads")[0].count).toBeUndefined();

    const templates = dockTreeFor("/templates", { counts: COUNTS });
    expect(templates[0].count).toBe(8);
    expect(templates[0].kids?.map((k) => k.count)).toEqual([3, 5]);

    const calendar = dockTreeFor("/calendar", { counts: COUNTS });
    expect(calendar[0]).toMatchObject({ count: 2, countLabel: "2 today" });
    expect(dockTreeFor("/calendar")[0].countLabel).toBeUndefined();
  });

  it("counts the team from the shell's data, else from the page", () => {
    expect(dockTreeFor("/team", { counts: COUNTS, members: 9 })[0].count).toBe(4);
    expect(dockTreeFor("/team", { members: 9 })[0].count).toBe(9);
    expect(dockTreeFor("/team")[0].count).toBeUndefined();
  });

  it("has Analytics' own periods", () => {
    expect(ANALYTICS_VIEW_KEYS).toEqual(ANALYTICS_PERIODS.map((p) => p.key));
    expect(dockTreeFor("/analytics")[0].kids?.map((k) => k.label)).toEqual(ANALYTICS_PERIODS.map((p) => p.label));
  });
});

describe("Which row of the dock's tree is lit", () => {
  const leads = dockTreeFor("/leads", { counts: COUNTS });

  it("follows the Leads tab, Active being the default", () => {
    expect(activeTreeIds(leads, "/leads", q())).toEqual({ node: "all-leads", kid: "active", current: "active" });
    expect(activeTreeIds(leads, "/leads", q({ tab: "active" })).kid).toBe("active");
    expect(activeTreeIds(leads, "/leads", q({ tab: "clients" })).kid).toBe("clients");
    expect(activeTreeIds(leads, "/leads", q({ tab: "all" }))).toEqual({ node: "all-leads", current: "all-leads" });
  });

  it("lights a top row for its own page, and nothing for a page with no row", () => {
    expect(activeTreeIds(leads, "/leads/new", q())).toEqual({ node: "new-lead", current: "new-lead" });
    expect(activeTreeIds(leads, "/deals/trash", q()).current).toBe("trash");
    expect(activeTreeIds(leads, "/leads/abc123", q())).toEqual({});
  });

  it("lights the template kind the page opens on", () => {
    expect(activeTreeIds(dockTreeFor("/templates", { counts: COUNTS }), "/templates", q()).kid).toBe("proposals");
    const noProposals = { ...COUNTS, templates: { proposals: 0, contracts: 5 } };
    expect(activeTreeIds(dockTreeFor("/templates", { counts: noProposals }), "/templates", q()).kid).toBe("contracts");
    expect(activeTreeIds(dockTreeFor("/templates", { counts: COUNTS }), "/templates", q({ kind: "contract" })).kid).toBe("contracts");
    // Before the counts arrive: the parent only.
    expect(activeTreeIds(dockTreeFor("/templates"), "/templates", q())).toEqual({ node: "templates", current: "templates" });
  });

  it("follows Analytics' period, 30 days being the default", () => {
    const tree = dockTreeFor("/analytics");
    expect(activeTreeIds(tree, "/analytics", q()).kid).toBe("period-30d");
    expect(activeTreeIds(tree, "/analytics", q({ period: "90d" })).kid).toBe("period-90d");
    expect(activeTreeIds(tree, "/analytics", q({ period: "12m" })).kid).toBe("period-12m");
  });

  it("lights Upload a call for the upload, not for the desktop app's recording page", () => {
    const tree = dockTreeFor("/dashboard");
    expect(activeTreeIds(tree, "/deals/new", q()).current).toBe("upload-call");
    expect(activeTreeIds(tree, "/deals/new", q({ mode: "local" }))).toEqual({});
    expect(activeTreeIds(tree, "/today", q())).toEqual({ node: "overview", kid: "next-steps", current: "next-steps" });
  });

  it("gives the breadcrumb the lit row's name and count", () => {
    expect(activeTreeLabel(leads, "/leads", q({ tab: "clients" }))).toEqual({ label: "Clients", count: 17, countLabel: undefined });
    expect(activeTreeLabel(dockTreeFor("/calendar", { counts: COUNTS }), "/calendar", q())).toEqual({ label: "Upcoming", count: 2, countLabel: "2 today" });
    expect(activeTreeLabel(leads, "/leads/abc123", q())).toBeNull();
  });
});

describe("The dock's search, for pages", () => {
  const groups = navGroupsFor({ admin: false, manager: true, members: 3 });

  it("finds the menu's pages and the everyday actions", () => {
    const hrefs = searchPagesFor({ groups }).map((p) => p.href);
    expect(hrefs).toEqual(expect.arrayContaining(["/dashboard", "/leads", "/today", "/leads/new", "/leads/import", "/calendar/new"]));
    expect(hrefs).not.toContain("/templates/upload");
    expect(searchPagesFor({ groups, canManageTemplates: true }).map((p) => p.href)).toContain("/templates/upload");
  });

  it("leaves the computer-only pages out of the iPhone app", () => {
    const phoneGroups = navGroupsFor({ admin: false, manager: true, members: 3, phone: true });
    const hrefs = searchPagesFor({ groups: phoneGroups, phone: true, canManageTemplates: true }).map((p) => p.href);
    expect(hrefs).toContain("/leads/new");
    expect(hrefs).not.toContain("/leads/import");
    expect(hrefs).not.toContain("/templates/upload");
  });

  it("matches the words typed, names starting with them first", () => {
    const pages = searchPagesFor({ groups });
    expect(matchPages(pages, "lead").map((p) => p.label)).toEqual(["Leads", "New lead", "Import leads"]);
    expect(matchPages(pages, "  NEXT ").map((p) => p.href)).toEqual(["/today"]);
    expect(matchPages(pages, "")).toEqual([]);
    expect(matchPages(pages, "zzz")).toEqual([]);
    expect(matchPages(pages, "e", 2)).toHaveLength(2);
  });
});
