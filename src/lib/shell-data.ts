import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import type { currentUserWithRole } from "@/lib/permissions";
import { leadAccess } from "@/lib/lead-visibility";
import { dealVisibilityFilter } from "@/lib/deal-visibility";
import { leadTabWhere } from "@/lib/lead-pipeline";
import { minutesUsedThisMonth, nextMonthStart } from "@/lib/plan-usage";
import { planOf, usageLevel, usagePercent } from "@/lib/plans";
import { dayInZone, instantInZone, startOfDayInZone } from "@/lib/viewer-time";
import { docStatus } from "@/lib/doc-status";
import { avatarColor, avatarOf } from "@/lib/avatar";
import { NEW_LEAD_NAME, PLACEHOLDER_CLIENT } from "@/lib/cold-call";
import { normalizePhone } from "@/lib/phone";
import { reportError } from "@/lib/error-report";
import type { RecentCompany, RecentLead, SearchResponse, SearchResult, ShellData, ShellPlan } from "@/lib/shell-types";

// What the shell's dock, top bar meter and search box show (see
// shell-types.ts), behind GET /api/shell and GET /api/search. The layout
// doesn't re-render on navigation, so the client fetches these itself.
// Read-only, and every query for one response runs at once: the Neon pool
// is small and each round trip is slow.

type UserWithRole = Awaited<ReturnType<typeof currentUserWithRole>>;

// How many companies the Recent leads tree shows, from how many leads.
export const RECENT_COMPANIES = 5;
const RECENT_LEADS = 12;

// A desktop call still "recording" counts as live only if the app sent
// words for it lately (it does every minute): one left recording by a
// crashed app would otherwise stay live for good. Same rule as Leads.
export const LIVE_FRESH_MS = 15 * 60 * 1000;

// ---------- Calendar ----------

// The calendar day after a YYYY-MM-DD day, plus n.
function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

// Today and the next 7 days on the viewer's clock. Today starts the same
// way /calendar starts its list; the ends are real midnights there, so a
// day the clocks change is still a whole day.
export function calendarWindow(now: Date, tz: string): { start: Date; tomorrow: Date; weekEnd: Date } {
  const today = dayInZone(now, tz);
  return { start: startOfDayInZone(now, tz), tomorrow: instantInZone(addDays(today, 1), "00:00", tz), weekEnd: instantInZone(addDays(today, 7), "00:00", tz) };
}

export function meetingCounts(starts: Date[], days: { start: Date; tomorrow: Date; weekEnd: Date }): { today: number; week: number } {
  let today = 0;
  let week = 0;
  for (const s of starts) {
    const t = s.getTime();
    if (t < days.start.getTime() || t >= days.weekEnd.getTime()) continue;
    week++;
    if (t < days.tomorrow.getTime()) today++;
  }
  return { today, week };
}

// ---------- Leads tabs and templates ----------

// The three tabs split every lead with no overlap (see leadTabWhere), so
// Inactive is what's left. Never below 0, in case a lead moved between
// the counts.
export function leadCounts(all: number, active: number, clients: number): ShellData["counts"]["leads"] {
  return { all, active, clients, inactive: Math.max(0, all - active - clients) };
}

// A template of kind "proposal" is a proposal; anything else is a contract,
// the same split /templates makes.
export function templateCounts(groups: { kind: string; _count: number }[]): ShellData["counts"]["templates"] {
  let proposals = 0;
  let contracts = 0;
  for (const g of groups) {
    if (g.kind === "proposal") proposals += g._count;
    else contracts += g._count;
  }
  return { proposals, contracts };
}

// ---------- Plan ----------

const RESETS = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

// The plan card and the minutes meter. Minutes left never go below 0: the
// level says when the month is over.
export function shellPlan(workspace: { plan: string | null; customMinutes: number; bonusMinutes: number }, used: number, now: Date): ShellPlan {
  const plan = planOf(workspace);
  return {
    name: plan.name,
    used,
    allowance: plan.allowance,
    left: Math.max(0, plan.allowance - used),
    percent: usagePercent(used, plan.allowance),
    level: usageLevel(used, plan.allowance),
    resets: RESETS.format(nextMonthStart(now)),
  };
}

// ---------- Recent leads ----------

export type RecentLeadRow = {
  id: string;
  name: string;
  company: string | null;
  isClient: boolean;
  pipelineStage: string;
  // The latest proposal or contract that went to them, if any.
  deals: { contract: { viewedAt: Date | null; status: string } | null }[];
};

const WAITING_STAGES = new Set(["proposal_sent", "contract_sent"]);

// Signed: a client. Opened or Waiting: a proposal or contract is out with
// them, and the latest one sent was or wasn't opened yet. Nothing else.
export function leadTag(row: Pick<RecentLeadRow, "isClient" | "pipelineStage" | "deals">): RecentLead["tag"] {
  if (row.isClient || row.pipelineStage === "client") return { label: "Signed", tone: "good" };
  if (!WAITING_STAGES.has(row.pipelineStage)) return null;
  return row.deals[0]?.contract?.viewedAt ? { label: "Opened", tone: "new" } : { label: "Waiting", tone: "due" };
}

// A company as one key: trimmed, single spaces, lower case.
export function companyKey(company: string | null | undefined): string | null {
  const key = (company ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  return key || null;
}

// Most recent first, one row per company (a lead with no company is a row
// of its own), up to `max` rows. A later lead at a company already shown
// still joins it. The leads a call made before anyone knew the name are
// skipped: they say nothing about who they are.
export function groupRecent(rows: RecentLeadRow[], max = RECENT_COMPANIES): RecentCompany[] {
  const groups = new Map<string, RecentCompany>();
  for (const row of rows) {
    if (row.name === NEW_LEAD_NAME) continue;
    const company = companyKey(row.company);
    const key = company ?? `lead:${row.id}`;
    let group = groups.get(key);
    if (!group) {
      if (groups.size >= max) continue;
      const label = company ? row.company!.trim().replace(/\s+/g, " ") : row.name;
      group = { key, label, mark: avatarOf(label).initials, color: avatarColor(label), leads: [] };
      groups.set(key, group);
    }
    const { initials, color } = avatarOf(row.name, row.id);
    group.leads.push({ id: row.id, name: row.name, initials, color, href: `/leads/${row.id}`, tag: leadTag(row) });
  }
  return [...groups.values()];
}

// ---------- The whole dock ----------

export async function loadShellData(user: UserWithRole, { phone, now = new Date(), tz }: { phone: boolean; now?: Date; tz: string }): Promise<ShellData> {
  const workspaceId = user.workspaceId;
  const access = await leadAccess(user);
  const canManageTeam = Boolean(user.role?.canManageTeam);
  // Not in the apps: they may not point to purchases outside the App Store.
  const canManagePlan = !phone && Boolean(user.role?.canManageWorkspace);
  const days = calendarWindow(now, tz);
  // AND, not a spread: the visibility rule and the tab both carry an OR.
  const leadsOn = (tab: "all" | "active" | "clients") => ({ workspaceId, AND: [access.where, leadTabWhere(tab, now)] });
  // A failed extra never takes the dock down: it just isn't shown.
  const extra = <T>(promise: Promise<T>, where: string) =>
    promise.catch((err) => {
      void reportError(err, where, { workspaceId });
      return null;
    });

  const [all, active, clients, templates, meetings, workspace, used, recent, live] = await Promise.all([
    prisma.lead.count({ where: leadsOn("all") }),
    prisma.lead.count({ where: leadsOn("active") }),
    prisma.lead.count({ where: leadsOn("clients") }),
    prisma.contractTemplate.groupBy({ by: ["kind"], where: { workspaceId }, _count: true }),
    prisma.calendarEvent.findMany({ where: { workspaceId, startTime: { gte: days.start, lt: days.weekEnd } }, select: { startTime: true }, take: 1000 }),
    // The plan and the team size in one read, only for whoever sees one.
    canManageTeam || canManagePlan
      ? extra(
          prisma.workspace.findUnique({
            where: { id: workspaceId },
            select: { plan: true, customMinutes: true, bonusMinutes: true, _count: { select: { users: { where: { deactivatedAt: null } } } } },
          }),
          "Shell workspace",
        )
      : null,
    canManagePlan ? extra(minutesUsedThisMonth(workspaceId, now), "Shell plan minutes") : null,
    prisma.lead.findMany({
      where: { workspaceId, AND: [access.where, { name: { not: NEW_LEAD_NAME } }] },
      orderBy: [{ lastActivityAt: { sort: "desc", nulls: "last" } }, { updatedAt: "desc" }],
      take: RECENT_LEADS,
      select: {
        id: true,
        name: true,
        company: true,
        isClient: true,
        pipelineStage: true,
        deals: {
          where: { trashedAt: null, contract: { sentAt: { not: null } } },
          orderBy: { contract: { sentAt: "desc" } },
          take: 1,
          select: { contract: { select: { viewedAt: true, status: true } } },
        },
      },
    }),
    prisma.phoneCall.findMany({
      where: {
        workspaceId,
        source: "desktop",
        status: "recording",
        leadId: { not: null },
        updatedAt: { gte: new Date(now.getTime() - LIVE_FRESH_MS) },
        // Only leads this person can see.
        ...(access.canViewAll ? {} : { lead: access.where }),
      },
      select: { leadId: true },
      take: 50,
    }),
  ]);

  const counts = meetingCounts(meetings.map((m) => m.startTime), days);
  return {
    counts: {
      leads: leadCounts(all, active, clients),
      templates: templateCounts(templates),
      meetingsToday: counts.today,
      meetingsWeek: counts.week,
      members: canManageTeam && workspace ? workspace._count.users : null,
    },
    recent: groupRecent(recent),
    plan: canManagePlan && workspace && used !== null ? shellPlan(workspace, used, now) : null,
    live: [...new Set(live.flatMap((c) => (c.leadId ? [c.leadId] : [])))],
  };
}

// ---------- Search ----------

export const SEARCH_MIN_CHARS = 2;
const SEARCH_MAX_CHARS = 100;
const SEARCH_LEADS = 5;
const SEARCH_COMPANIES = 4;
const SEARCH_DOCS = 5;

// What was typed, trimmed and capped. Null under 2 characters: one letter
// matches half the workspace.
export function searchTerm(raw: string | null | undefined): string | null {
  const term = (typeof raw === "string" ? raw : "").trim().slice(0, SEARCH_MAX_CHARS).trim();
  return term.length >= SEARCH_MIN_CHARS ? term : null;
}

export type SearchLeadRow = { id: string; name: string; company: string | null };
export type SearchCompanyRow = { company: string | null; _count: number };
// A company result: its label, and how many leads its link lists.
export type SearchCompany = { label: string; count: number };
export type SearchDocRow = {
  id: string;
  kind: string;
  status: string;
  service: string;
  template: { name: string } | null;
  client: { name: string; company: string } | null;
  lead: { name: string; company: string | null } | null;
  contract: { status: string; viewedAt: Date | null } | null;
};

const real = (name: string | null | undefined) => {
  const n = (name ?? "").trim();
  return n && n !== NEW_LEAD_NAME && n !== PLACEHOLDER_CLIENT ? n : null;
};

// Companies as written can differ only in case or spacing ("Acme",
// "acme "): one result each, the spelling most of their leads use, the
// biggest first.
export function mergeCompanies(rows: SearchCompanyRow[], max = SEARCH_COMPANIES): { label: string; count: number }[] {
  const merged = new Map<string, { label: string; count: number; top: number }>();
  for (const row of rows) {
    const key = companyKey(row.company);
    if (!key) continue;
    const label = row.company!.trim().replace(/\s+/g, " ");
    const seen = merged.get(key);
    if (!seen) merged.set(key, { label, count: row._count, top: row._count });
    else {
      seen.count += row._count;
      if (row._count > seen.top) Object.assign(seen, { label, top: row._count });
    }
  }
  return [...merged.values()]
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, max)
    .map(({ label, count }) => ({ label, count }));
}

// A search on the Leads page that's only digits and phone punctuation also
// looks at phone numbers. The same test as phoneDigits in
// app/(app)/leads/page.tsx: keep the two in step.
export function leadListPhoneDigits(q: string): string | null {
  const t = q.trim();
  if (!/^[\d\s().+-]+$/.test(t)) return null;
  const digits = t.replace(/[^\d]/g, "");
  return digits.length >= 3 ? digits : null;
}

// The leads /leads?tab=all&q=<q> lists, with no other filter: the same
// where as that page's whereFor("all") (the viewer's access rule, the
// search on name, company, email and phone digits, and the All tab), so a
// company result's count is the rows its link shows. Keep it in step with
// app/(app)/leads/page.tsx.
export function leadListWhere(workspaceId: string, access: Prisma.LeadWhereInput, q: string, now = new Date()): Prisma.LeadWhereInput {
  const has = { contains: q, mode: "insensitive" as const };
  const digits = leadListPhoneDigits(q);
  return {
    workspaceId,
    // AND, not a spread: the access rule and the search both carry an OR.
    AND: [access, { OR: [{ name: has }, { company: has }, { email: has }, ...(digits ? [{ phone: { contains: digits } }] : [])] }, leadTabWhere("all", now)],
  };
}

// The results in the order the box lists them: people, then companies,
// then proposals and contracts. A company whose list would be empty (its
// spelling has extra spaces inside, which the list search can't find) is
// left out: its link would show nothing.
export function searchResults({ leads, companies, docs }: { leads: SearchLeadRow[]; companies: SearchCompany[]; docs: SearchDocRow[] }): SearchResult[] {
  const results: SearchResult[] = [];
  for (const lead of leads.slice(0, SEARCH_LEADS)) {
    results.push({ kind: "Lead", label: lead.name, sub: lead.company?.trim() || null, href: `/leads/${lead.id}` });
  }
  for (const c of companies.slice(0, SEARCH_COMPANIES)) {
    if (c.count < 1) continue;
    results.push({ kind: "Company", label: c.label, sub: `${c.count} ${c.count === 1 ? "lead" : "leads"}`, href: `/leads?tab=all&q=${encodeURIComponent(c.label)}` });
  }
  for (const doc of docs.slice(0, SEARCH_DOCS)) {
    const who = doc.client?.company?.trim() || doc.lead?.company?.trim() || real(doc.lead?.name) || real(doc.client?.name);
    const status = docStatus(doc).label;
    results.push({
      kind: doc.kind === "proposal" ? "Proposal" : "Contract",
      label: doc.template?.name?.trim() || doc.service.trim() || (doc.kind === "proposal" ? "Proposal" : "Contract"),
      sub: who ? `${who} · ${status}` : status,
      href: `/deals/${doc.id}`,
    });
  }
  return results;
}

// GET /api/search: leads, companies and (not in the iPhone app, which has
// no /deals) proposals and contracts, each limited to what this person
// can see. Pages are matched on the client.
export async function searchShell(user: UserWithRole, raw: string | null | undefined, { phone }: { phone: boolean }): Promise<SearchResponse> {
  const term = searchTerm(raw);
  if (!term) return { results: [] };
  const workspaceId = user.workspaceId;
  const access = await leadAccess(user);
  const has = { contains: term, mode: "insensitive" as const };
  // Phone numbers are stored as E.164, so a typed number matches whole.
  const phoneNumber = /\d{4,}/.test(term) ? normalizePhone(term) : null;

  const [leads, companies, docs] = await Promise.all([
    // The same people as "Who's on the call?" (searchCallLeads).
    prisma.lead.findMany({
      where: {
        workspaceId,
        AND: [
          access.where,
          { name: { not: NEW_LEAD_NAME } },
          { OR: [{ name: has }, { company: has }, { email: has }, ...(phoneNumber ? [{ phone: phoneNumber }] : [])] },
        ],
      },
      select: { id: true, name: true, company: true },
      orderBy: { updatedAt: "desc" },
      take: SEARCH_LEADS,
    }),
    // Fetches a few extra so spellings that differ only in case can merge.
    // Then each company (at most 4) counts what its link lists, which can
    // be more than the leads at it: /leads also matches names and emails.
    prisma.lead
      .groupBy({
        by: ["company"],
        where: { workspaceId, AND: [access.where, { company: has }] },
        _count: true,
        orderBy: { _count: { company: "desc" } },
        take: SEARCH_COMPANIES * 3,
      })
      .then((rows) => countCompanies(mergeCompanies(rows), workspaceId, access.where)),
    phone ? [] : searchDocs(user, workspaceId, has),
  ]);
  return { results: searchResults({ leads, companies, docs }) };
}

// Each company with the number of leads its link lists, read at once.
async function countCompanies(companies: { label: string }[], workspaceId: string, access: Prisma.LeadWhereInput): Promise<SearchCompany[]> {
  const counts = await Promise.all(companies.map((c) => prisma.lead.count({ where: leadListWhere(workspaceId, access, c.label) })));
  return companies.map((c, i) => ({ label: c.label, count: counts[i] }));
}

async function searchDocs(user: UserWithRole, workspaceId: string, has: Prisma.StringFilter): Promise<SearchDocRow[]> {
  const visible = await dealVisibilityFilter(user);
  return prisma.deal.findMany({
    where: {
      workspaceId,
      trashedAt: null,
      // AND, not a spread: the visibility rule carries its own OR.
      AND: [visible.where, { OR: [{ service: has }, { client: { company: has } }, { client: { name: has } }, { lead: { name: has } }, { template: { name: has } }] }],
    },
    select: {
      id: true,
      kind: true,
      status: true,
      service: true,
      template: { select: { name: true } },
      client: { select: { name: true, company: true } },
      lead: { select: { name: true, company: true } },
      contract: { select: { status: true, viewedAt: true } },
    },
    orderBy: { updatedAt: "desc" },
    take: SEARCH_DOCS,
  });
}
