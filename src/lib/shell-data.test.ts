import { beforeEach, describe, expect, it, vi } from "vitest";

const { prisma, view, reportError, dealVisibility } = vi.hoisted(() => ({
  // Whether the viewer sees every lead and deal (an owner or manager) or only their own.
  view: { canViewAll: true },
  reportError: vi.fn(async () => {}),
  dealVisibility: vi.fn(),
  prisma: {
    $queryRaw: vi.fn(),
    lead: { count: vi.fn(), findMany: vi.fn(), groupBy: vi.fn() },
    contractTemplate: { groupBy: vi.fn() },
    calendarEvent: { findMany: vi.fn() },
    workspace: { findUnique: vi.fn() },
    phoneCall: { findMany: vi.fn() },
    deal: { findMany: vi.fn() },
  },
}));
const REP_WHERE = { OR: [{ ownerId: "u1" }, { tasks: { some: { assigneeId: "u1" } } }] };
const REP_DEALS = { OR: [{ ownerId: "u1" }, { ownerId: null }] };
vi.mock("@/lib/db", () => ({ prisma }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/lead-visibility", () => ({
  leadAccess: async () => (view.canViewAll ? { where: {}, canViewAll: true, canAssign: true, userId: "u1" } : { where: REP_WHERE, canViewAll: false, canAssign: false, userId: "u1" }),
}));
vi.mock("@/lib/deal-visibility", () => ({ dealVisibilityFilter: dealVisibility }));
vi.mock("@/lib/error-report", () => ({ reportError }));
vi.mock("@/lib/cold-call", () => ({ NEW_LEAD_NAME: "New lead from a call", PLACEHOLDER_CLIENT: "New client" }));

import {
  calendarWindow,
  companyKey,
  groupRecent,
  leadCounts,
  leadListPhoneDigits,
  leadListWhere,
  leadTag,
  loadShellData,
  meetingCounts,
  mergeCompanies,
  searchResults,
  searchShell,
  searchTerm,
  shellPlan,
  templateCounts,
  type RecentLeadRow,
  type SearchDocRow,
} from "./shell-data";
import { avatarColor } from "./avatar";
import { leadTabWhere } from "./lead-pipeline";

// Monday Nov 30, 12:00 in New York (EST, five hours behind UTC).
const NOW = new Date("2026-11-30T17:00:00Z");
const TZ = "America/New_York";

type Role = { canManageTeam?: boolean; canManageWorkspace?: boolean; canViewAllDeals?: boolean };
const userWith = (role: Role | null) => ({ id: "u1", workspaceId: "w1", role }) as never;
const MANAGER = userWith({ canManageTeam: true, canManageWorkspace: true, canViewAllDeals: true });
const REP = userWith({ canManageTeam: false, canManageWorkspace: false, canViewAllDeals: false });

function row(o: Partial<RecentLeadRow> & { id: string }): RecentLeadRow {
  return { name: `Lead ${o.id}`, company: null, isClient: false, pipelineStage: "new", deals: [], ...o };
}

const sent = (viewedAt: Date | null) => [{ contract: { viewedAt, status: "sent" } }];

describe("leadTag", () => {
  it("marks a client as Signed", () => {
    expect(leadTag(row({ id: "a", isClient: true, pipelineStage: "client" }))).toEqual({ label: "Signed", tone: "good" });
  });

  it("says Opened or Waiting while a proposal or contract is out", () => {
    expect(leadTag(row({ id: "a", pipelineStage: "proposal_sent", deals: sent(new Date()) }))).toEqual({ label: "Opened", tone: "new" });
    expect(leadTag(row({ id: "a", pipelineStage: "contract_sent", deals: sent(null) }))).toEqual({ label: "Waiting", tone: "due" });
    // Out with them, but the send date is missing so no document came back.
    expect(leadTag(row({ id: "a", pipelineStage: "contract_sent", deals: [] }))).toEqual({ label: "Waiting", tone: "due" });
  });

  it("shows nothing for a new, lost or set-aside lead, opened or not", () => {
    expect(leadTag(row({ id: "a", pipelineStage: "new" }))).toBeNull();
    expect(leadTag(row({ id: "a", pipelineStage: "lost", deals: sent(new Date()) }))).toBeNull();
    expect(leadTag(row({ id: "a", pipelineStage: "not_signed", deals: sent(null) }))).toBeNull();
  });
});

describe("groupRecent", () => {
  it("puts leads at the same company together, however it's written, most recent first", () => {
    const groups = groupRecent([
      row({ id: "dana", name: "Dana Lee", company: "Acme Corp", isClient: true }),
      row({ id: "priya", name: "Priya Shah", company: "Northwind Labs" }),
      row({ id: "mark", name: "Mark Ruiz", company: "  acme   corp " }),
    ]);
    expect(groups.map((g) => g.key)).toEqual(["acme corp", "northwind labs"]);
    const [acme] = groups;
    expect(acme).toMatchObject({ label: "Acme Corp", mark: "AC", color: avatarColor("Acme Corp") });
    expect(acme.leads).toEqual([
      { id: "dana", name: "Dana Lee", initials: "DL", color: avatarColor("dana"), href: "/leads/dana", tag: { label: "Signed", tone: "good" } },
      { id: "mark", name: "Mark Ruiz", initials: "MR", color: avatarColor("mark"), href: "/leads/mark", tag: null },
    ]);
  });

  it("gives a lead with no company a row of its own, under their name", () => {
    const groups = groupRecent([row({ id: "l1", name: "Sam Kim", company: null }), row({ id: "l2", name: "Jo Park", company: "   " })]);
    expect(groups.map((g) => [g.key, g.label, g.mark])).toEqual([
      ["lead:l1", "Sam Kim", "SK"],
      ["lead:l2", "Jo Park", "JP"],
    ]);
    expect(groups[0].color).toBe(avatarColor("Sam Kim"));
  });

  it("skips the leads a call made before anyone knew the name", () => {
    const groups = groupRecent([row({ id: "x", name: "New lead from a call" }), row({ id: "y", name: "Ana Silva", company: "Brightline" })]);
    expect(groups).toHaveLength(1);
    expect(groups[0].leads.map((l) => l.id)).toEqual(["y"]);
  });

  it("stops at 5 companies, but a later lead at one already shown still joins it", () => {
    const rows = ["A", "B", "C", "D", "E", "F"].map((c, i) => row({ id: `l${i}`, company: `Co ${c}` }));
    rows.push(row({ id: "late", company: "co a" }));
    const groups = groupRecent(rows);
    expect(groups.map((g) => g.label)).toEqual(["Co A", "Co B", "Co C", "Co D", "Co E"]);
    expect(groups[0].leads.map((l) => l.id)).toEqual(["l0", "late"]);
  });

  it("keys companies by trimmed, single-spaced, lower case", () => {
    expect(companyKey(" Acme  Corp ")).toBe("acme corp");
    expect(companyKey("")).toBeNull();
    expect(companyKey(null)).toBeNull();
  });
});

describe("counts", () => {
  it("works out Inactive as what's left after Active and Clients", () => {
    expect(leadCounts(248, 61, 12)).toEqual({ all: 248, active: 61, clients: 12, inactive: 175 });
    expect(leadCounts(0, 0, 0)).toEqual({ all: 0, active: 0, clients: 0, inactive: 0 });
    // A lead moving between the counts never makes it negative.
    expect(leadCounts(10, 8, 3).inactive).toBe(0);
  });

  it("counts proposal templates as proposals and everything else as contracts", () => {
    expect(templateCounts([{ kind: "proposal", _count: 2 }, { kind: "contract", _count: 5 }, { kind: "msa", _count: 1 }])).toEqual({ proposals: 2, contracts: 6 });
    expect(templateCounts([])).toEqual({ proposals: 0, contracts: 0 });
  });

  it("counts meetings today and in the next 7 days on the viewer's clock", () => {
    const days = calendarWindow(NOW, TZ);
    expect(days.start.toISOString()).toBe("2026-11-30T05:00:00.000Z");
    expect(days.tomorrow.toISOString()).toBe("2026-12-01T05:00:00.000Z");
    expect(days.weekEnd.toISOString()).toBe("2026-12-07T05:00:00.000Z");
    const at = (iso: string) => new Date(iso);
    const counts = meetingCounts(
      [
        at("2026-11-30T04:59:00Z"), // 11:59 PM yesterday in New York
        at("2026-11-30T14:00:00Z"), // 9 AM today
        at("2026-12-01T04:30:00Z"), // 11:30 PM today
        at("2026-12-01T05:00:00Z"), // midnight, tomorrow
        at("2026-12-06T23:00:00Z"), // Sunday evening
        at("2026-12-07T05:00:00Z"), // a week from today: not in
      ],
      days,
    );
    expect(counts).toEqual({ today: 2, week: 4 });
  });

  it("keeps a whole day across a clock change", () => {
    // Saturday Oct 31 in New York; clocks go back on Sunday Nov 1.
    const days = calendarWindow(new Date("2026-10-31T16:00:00Z"), TZ);
    expect(days.start.toISOString()).toBe("2026-10-31T04:00:00.000Z");
    expect(days.weekEnd.toISOString()).toBe("2026-11-07T05:00:00.000Z");
  });
});

describe("shellPlan", () => {
  it("shapes the plan card and meter", () => {
    expect(shellPlan({ plan: "Pro", customMinutes: 0, bonusMinutes: 200 }, 420, NOW)).toEqual({
      name: "Pro",
      used: 420,
      allowance: 1200,
      left: 780,
      percent: 35,
      level: "ok",
      resets: "Dec 1",
    });
  });

  it("never shows minutes left below 0, and resets on the 1st in UTC", () => {
    const plan = shellPlan({ plan: "Growth", customMinutes: 15, bonusMinutes: 0 }, 350, new Date("2026-12-31T23:30:00Z"));
    expect(plan).toMatchObject({ name: "Free", allowance: 300, left: 0, percent: 100, level: "over", resets: "Jan 1" });
    expect(shellPlan({ plan: "Starter", customMinutes: 0, bonusMinutes: 0 }, 250, NOW).level).toBe("near");
  });
});

describe("loadShellData", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    view.canViewAll = true;
    prisma.lead.count.mockImplementation(async ({ where }: { where: { AND: unknown[] } }) => {
      const tab = JSON.stringify(where.AND[1]);
      if (tab === JSON.stringify(leadTabWhere("active", NOW))) return 61;
      if (tab === JSON.stringify(leadTabWhere("clients", NOW))) return 12;
      return 248;
    });
    prisma.contractTemplate.groupBy.mockResolvedValue([
      { kind: "proposal", _count: 3 },
      { kind: "contract", _count: 4 },
    ]);
    prisma.calendarEvent.findMany.mockResolvedValue([{ startTime: new Date("2026-11-30T15:00:00Z") }, { startTime: new Date("2026-12-02T15:00:00Z") }]);
    prisma.workspace.findUnique.mockResolvedValue({ plan: "Pro", customMinutes: 0, bonusMinutes: 0, _count: { users: 4 } });
    prisma.$queryRaw.mockResolvedValue([{ minutes: 640 }]);
    prisma.lead.findMany.mockResolvedValue([
      row({ id: "dana", name: "Dana Lee", company: "Acme Corp", isClient: true }),
      row({ id: "priya", name: "Priya Shah", company: "Northwind Labs", pipelineStage: "proposal_sent", deals: sent(new Date()) }),
    ]);
    prisma.phoneCall.findMany.mockResolvedValue([{ leadId: "priya" }, { leadId: "priya" }, { leadId: "kim" }]);
  });

  it("gives a manager in the browser every count, the team size and the plan", async () => {
    const data = await loadShellData(MANAGER, { phone: false, now: NOW, tz: TZ });
    expect(data.counts).toEqual({
      leads: { all: 248, active: 61, clients: 12, inactive: 175 },
      templates: { proposals: 3, contracts: 4 },
      meetingsToday: 1,
      meetingsWeek: 2,
      members: 4,
    });
    expect(data.plan).toEqual({ name: "Pro", used: 640, allowance: 1000, left: 360, percent: 64, level: "ok", resets: "Dec 1" });
    expect(data.recent.map((c) => c.label)).toEqual(["Acme Corp", "Northwind Labs"]);
    expect(data.recent[1].leads[0].tag).toEqual({ label: "Opened", tone: "new" });
    expect(data.live).toEqual(["priya", "kim"]);
  });

  it("never gives a rep the plan or the team size, and asks for neither", async () => {
    view.canViewAll = false;
    const data = await loadShellData(REP, { phone: false, now: NOW, tz: TZ });
    expect(data.plan).toBeNull();
    expect(data.counts.members).toBeNull();
    expect(prisma.workspace.findUnique).not.toHaveBeenCalled();
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it("limits a rep's counts, recent leads and live calls to the leads they can see", async () => {
    view.canViewAll = false;
    await loadShellData(REP, { phone: false, now: NOW, tz: TZ });
    for (const [args] of prisma.lead.count.mock.calls) expect(args.where).toMatchObject({ workspaceId: "w1", AND: [REP_WHERE, expect.anything()] });
    expect(prisma.lead.findMany.mock.calls[0][0].where).toEqual({ workspaceId: "w1", AND: [REP_WHERE, { name: { not: "New lead from a call" } }] });
    expect(prisma.phoneCall.findMany.mock.calls[0][0].where).toMatchObject({ workspaceId: "w1", source: "desktop", status: "recording", lead: REP_WHERE });
  });

  it("counts the three tabs only, with the tab rules the Leads page uses", async () => {
    await loadShellData(MANAGER, { phone: false, now: NOW, tz: TZ });
    expect(prisma.lead.count).toHaveBeenCalledTimes(3);
    const tabs = prisma.lead.count.mock.calls.map(([args]) => args.where.AND[1]);
    expect(tabs).toEqual([leadTabWhere("all", NOW), leadTabWhere("active", NOW), leadTabWhere("clients", NOW)]);
  });

  it("leaves the plan out of the iPhone app, but not the team size", async () => {
    const data = await loadShellData(MANAGER, { phone: true, now: NOW, tz: TZ });
    expect(data.plan).toBeNull();
    expect(data.counts.members).toBe(4);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it("shows no plan when the minutes can't be counted, and still answers", async () => {
    prisma.$queryRaw.mockRejectedValue(new Error("timeout"));
    const data = await loadShellData(MANAGER, { phone: false, now: NOW, tz: TZ });
    expect(data.plan).toBeNull();
    expect(data.counts.members).toBe(4);
    expect(data.counts.leads.all).toBe(248);
    expect(reportError).toHaveBeenCalledWith(expect.any(Error), "Shell plan minutes", { workspaceId: "w1" });
  });

  it("shows no plan or team size when the workspace can't be read, and still answers", async () => {
    prisma.workspace.findUnique.mockRejectedValue(new Error("timeout"));
    const data = await loadShellData(MANAGER, { phone: false, now: NOW, tz: TZ });
    expect(data.plan).toBeNull();
    expect(data.counts.members).toBeNull();
    expect(data.recent).toHaveLength(2);
    expect(reportError).toHaveBeenCalledWith(expect.any(Error), "Shell workspace", { workspaceId: "w1" });
  });

  it("gives a team manager who doesn't manage the plan the team size only", async () => {
    const data = await loadShellData(userWith({ canManageTeam: true }), { phone: false, now: NOW, tz: TZ });
    expect(data.counts.members).toBe(4);
    expect(data.plan).toBeNull();
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it("treats someone with no role yet as having no permissions", async () => {
    const data = await loadShellData(userWith(null), { phone: false, now: NOW, tz: TZ });
    expect(data.plan).toBeNull();
    expect(data.counts.members).toBeNull();
  });
});

describe("searchTerm", () => {
  it("needs 2 characters after trimming", () => {
    expect(searchTerm(null)).toBeNull();
    expect(searchTerm("")).toBeNull();
    expect(searchTerm("  a  ")).toBeNull();
    expect(searchTerm(" ac ")).toBe("ac");
  });

  it("caps a long search at 100 characters", () => {
    expect(searchTerm("x".repeat(250))).toHaveLength(100);
  });
});

const doc = (o: Partial<SearchDocRow> & { id: string }): SearchDocRow => ({
  kind: "contract",
  status: "ready",
  service: "Website redesign",
  template: null,
  client: { name: "Dana Lee", company: "Acme Corp" },
  lead: { name: "Dana Lee", company: "Acme Corp" },
  contract: null,
  ...o,
});

describe("searchResults", () => {
  it("lists leads, then companies, then proposals and contracts", () => {
    const results = searchResults({
      leads: [
        { id: "l1", name: "Dana Lee", company: "Acme Corp" },
        { id: "l2", name: "Sam Kim", company: null },
      ],
      companies: [{ label: "Acme Corp", count: 3 }],
      docs: [
        doc({ id: "d1", kind: "proposal", template: { name: "Platform rollout" }, contract: { status: "sent", viewedAt: new Date() } }),
        doc({ id: "d2", contract: { status: "signed", viewedAt: new Date() } }),
      ],
    });
    expect(results).toEqual([
      { kind: "Lead", label: "Dana Lee", sub: "Acme Corp", href: "/leads/l1" },
      { kind: "Lead", label: "Sam Kim", sub: null, href: "/leads/l2" },
      { kind: "Company", label: "Acme Corp", sub: "3 leads", href: "/leads?tab=all&q=Acme%20Corp" },
      { kind: "Proposal", label: "Platform rollout", sub: "Acme Corp · Viewed", href: "/deals/d1" },
      { kind: "Contract", label: "Website redesign", sub: "Acme Corp · Signed", href: "/deals/d2" },
    ]);
  });

  it("merges companies written differently and keeps the biggest first", () => {
    expect(
      mergeCompanies([
        { company: "Kestrel", _count: 1 },
        { company: "acme corp", _count: 1 },
        { company: "Acme  Corp", _count: 2 },
        { company: null, _count: 9 },
        { company: "Brightline", _count: 1 },
      ]),
    ).toEqual([
      { label: "Acme Corp", count: 3 },
      { label: "Brightline", count: 1 },
      { label: "Kestrel", count: 1 },
    ]);
    const one = searchResults({ leads: [], companies: [{ label: "R&D Labs", count: 1 }], docs: [] });
    expect(one).toEqual([{ kind: "Company", label: "R&D Labs", sub: "1 lead", href: "/leads?tab=all&q=R%26D%20Labs" }]);
  });

  it("leaves out a company whose link would list nobody", () => {
    const results = searchResults({ leads: [], companies: [{ label: "Acme Corp", count: 0 }, { label: "Kestrel", count: 2 }], docs: [] });
    expect(results.map((r) => [r.label, r.sub])).toEqual([["Kestrel", "2 leads"]]);
  });

  it("names a document's client by company, else a real person's name", () => {
    const [byLead, byClient, nobody] = searchResults({
      leads: [],
      companies: [],
      docs: [
        doc({ id: "a", client: { name: "New client", company: "" }, lead: { name: "Ana Silva", company: null } }),
        doc({ id: "b", client: { name: "Tom Becker", company: " " }, lead: { name: "New lead from a call", company: null } }),
        doc({ id: "c", status: "processing", client: { name: "New client", company: "" }, lead: null }),
      ],
    });
    expect(byLead.sub).toBe("Ana Silva · Draft");
    expect(byClient.sub).toBe("Tom Becker · Draft");
    expect(nobody.sub).toBe("Being written");
  });

  it("caps each group", () => {
    const results = searchResults({
      leads: Array.from({ length: 8 }, (_, i) => ({ id: `l${i}`, name: `Lead ${i}`, company: null })),
      companies: Array.from({ length: 8 }, (_, i) => ({ label: `Co ${i}`, count: 1 })),
      docs: Array.from({ length: 8 }, (_, i) => doc({ id: `d${i}` })),
    });
    expect(results.filter((r) => r.kind === "Lead")).toHaveLength(5);
    expect(results.filter((r) => r.kind === "Company")).toHaveLength(4);
    expect(results.filter((r) => r.kind === "Contract")).toHaveLength(5);
  });
});

describe("searchShell", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    view.canViewAll = true;
    dealVisibility.mockResolvedValue({ where: {}, canViewAll: true, userId: "u1" });
    prisma.lead.findMany.mockResolvedValue([{ id: "l1", name: "Dana Lee", company: "Acme Corp" }]);
    prisma.lead.groupBy.mockResolvedValue([{ company: "Acme Corp", _count: 2 }]);
    prisma.lead.count.mockResolvedValue(2);
    prisma.deal.findMany.mockResolvedValue([doc({ id: "d1" })]);
  });

  it("answers under 2 characters without asking the database", async () => {
    expect(await searchShell(MANAGER, " a ", { phone: false })).toEqual({ results: [] });
    expect(await searchShell(MANAGER, null, { phone: false })).toEqual({ results: [] });
    expect(prisma.lead.findMany).not.toHaveBeenCalled();
    expect(prisma.lead.groupBy).not.toHaveBeenCalled();
    expect(prisma.lead.count).not.toHaveBeenCalled();
    expect(prisma.deal.findMany).not.toHaveBeenCalled();
  });

  it("searches leads, companies and documents for the trimmed term", async () => {
    const { results } = await searchShell(MANAGER, "  acme ", { phone: false });
    expect(results.map((r) => r.kind)).toEqual(["Lead", "Company", "Contract"]);
    const has = { contains: "acme", mode: "insensitive" };
    expect(prisma.lead.findMany.mock.calls[0][0]).toMatchObject({
      where: { workspaceId: "w1", AND: [{}, { name: { not: "New lead from a call" } }, { OR: [{ name: has }, { company: has }, { email: has }] }] },
      take: 5,
    });
    expect(prisma.lead.groupBy.mock.calls[0][0]).toMatchObject({ by: ["company"], where: { workspaceId: "w1", AND: [{}, { company: has }] } });
    const deals = prisma.deal.findMany.mock.calls[0][0];
    expect(deals.where).toMatchObject({ workspaceId: "w1", trashedAt: null });
    expect(deals.take).toBe(5);
    // Never the heavy columns.
    expect(Object.keys(deals.select).sort()).toEqual(["client", "contract", "id", "kind", "lead", "service", "status", "template"]);
  });

  it("counts each company by what its link lists on Leads", async () => {
    prisma.lead.groupBy.mockResolvedValue([
      { company: "Acme Corp", _count: 2 },
      { company: "Acme Holdings", _count: 1 },
      { company: "acme corp ", _count: 1 },
    ]);
    // Acme Corp's list also has a lead whose email has acme corp in it.
    prisma.lead.count.mockImplementation(async ({ where }: { where: Record<string, unknown> }) => {
      const q = (where.AND as { OR?: { company?: { contains: string } }[] }[])[1].OR![1].company!.contains;
      return q === "Acme Corp" ? 4 : 1;
    });
    const { results } = await searchShell(MANAGER, "acme", { phone: false });
    expect(results.filter((r) => r.kind === "Company")).toEqual([
      { kind: "Company", label: "Acme Corp", sub: "4 leads", href: "/leads?tab=all&q=Acme%20Corp" },
      { kind: "Company", label: "Acme Holdings", sub: "1 lead", href: "/leads?tab=all&q=Acme%20Holdings" },
    ]);
    // One count per company shown, with the where /leads?tab=all&q= uses.
    expect(prisma.lead.count).toHaveBeenCalledTimes(2);
    expect(prisma.lead.count.mock.calls[0][0].where).toEqual(leadListWhere("w1", {}, "Acme Corp"));
    expect(prisma.lead.count.mock.calls[1][0].where).toEqual(leadListWhere("w1", {}, "Acme Holdings"));
  });

  it("matches a typed phone number whole", async () => {
    await searchShell(MANAGER, "+1 (415) 555-0100", { phone: false });
    const or = prisma.lead.findMany.mock.calls[0][0].where.AND[2].OR;
    expect(or).toContainEqual({ phone: "+14155550100" });
  });

  it("keeps a rep to their own leads and documents", async () => {
    view.canViewAll = false;
    dealVisibility.mockResolvedValue({ where: REP_DEALS, canViewAll: false, userId: "u1" });
    await searchShell(REP, "acme", { phone: false });
    expect(prisma.lead.findMany.mock.calls[0][0].where.AND[0]).toEqual(REP_WHERE);
    expect(prisma.lead.groupBy.mock.calls[0][0].where.AND[0]).toEqual(REP_WHERE);
    expect(prisma.lead.count.mock.calls[0][0].where.AND[0]).toEqual(REP_WHERE);
    // AND, so the visibility OR and the search OR both hold.
    expect(prisma.deal.findMany.mock.calls[0][0].where.AND[0]).toEqual(REP_DEALS);
    expect(prisma.deal.findMany.mock.calls[0][0].where.AND[1].OR).toHaveLength(5);
  });

  it("skips proposals and contracts in the iPhone app", async () => {
    const { results } = await searchShell(MANAGER, "acme", { phone: true });
    expect(prisma.deal.findMany).not.toHaveBeenCalled();
    expect(dealVisibility).not.toHaveBeenCalled();
    expect(results.map((r) => r.kind)).toEqual(["Lead", "Company"]);
  });
});

describe("leadListWhere", () => {
  const has = (q: string) => ({ contains: q, mode: "insensitive" });

  it("is what /leads?tab=all&q= lists: access, then name, company or email, then the All tab", () => {
    expect(leadListWhere("w1", REP_WHERE, "Acme Corp")).toEqual({
      workspaceId: "w1",
      AND: [REP_WHERE, { OR: [{ name: has("Acme Corp") }, { company: has("Acme Corp") }, { email: has("Acme Corp") }] }, leadTabWhere("all")],
    });
    // Someone who sees every lead has no access rule, and the All tab no rule either.
    expect(leadListWhere("w1", {}, "Acme").AND).toEqual([{}, { OR: [{ name: has("Acme") }, { company: has("Acme") }, { email: has("Acme") }] }, {}]);
  });

  it("also looks at phone digits when the label is only a number", () => {
    const or = (leadListWhere("w1", {}, "1-800 (555)").AND as { OR: unknown[] }[])[1].OR;
    expect(or).toContainEqual({ phone: { contains: "1800555" } });
  });

  it("finds phone digits the way the Leads page does", () => {
    expect(leadListPhoneDigits(" 415-555 ")).toBe("415555");
    expect(leadListPhoneDigits("+1 (415) 555-0100")).toBe("14155550100");
    expect(leadListPhoneDigits("411")).toBe("411");
    expect(leadListPhoneDigits("41")).toBeNull();
    expect(leadListPhoneDigits("3M")).toBeNull();
    expect(leadListPhoneDigits("Suite 300")).toBeNull();
  });
});
