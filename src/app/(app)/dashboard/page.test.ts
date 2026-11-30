import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement, ReactNode } from "react";

const { prisma, view, dashboardOverview, guideDeals, redirect, GetStarted } = vi.hoisted(() => ({
  // Who's looking, and from where.
  view: { phone: false, hiddenAt: null as Date | null },
  dashboardOverview: vi.fn(),
  guideDeals: vi.fn(async () => ({ hasDeal: false, hasSentContract: false, readyDealId: null })),
  // Like the real one, a redirect ends the page there.
  redirect: vi.fn((url: string) => {
    throw new Error(`redirect ${url}`);
  }),
  GetStarted: vi.fn(() => null),
  prisma: {
    workspace: { findUnique: vi.fn(async () => null) },
    user: { count: vi.fn(async () => 0) },
    phoneCall: { findFirst: vi.fn(async () => null) },
  },
}));
vi.mock("@/lib/db", () => ({ prisma }));
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("@/lib/auth", () => ({ auth: async () => ({ user: { name: "Ana Diaz" } }) }));
vi.mock("@/lib/workspace", () => ({ requireWorkspaceId: async () => "w1", requireWorkspace: async () => ({ id: "w1" }) }));
vi.mock("@/lib/phone-app-server", () => ({ isPhoneApp: async () => view.phone }));
vi.mock("@/lib/permissions", () => ({
  currentUserWithRole: async () => ({ id: "u1", name: "Ana Diaz", phoneVerifiedAt: null, getStartedHiddenAt: view.hiddenAt, role: { canManageWorkspace: false, canManageTeam: false } }),
}));
vi.mock("@/lib/viewer-time", () => ({ cookieTimeZone: async () => "America/New_York" }));
vi.mock("@/lib/phone-calls", () => ({ phoneCallsEnabled: () => false }));
vi.mock("@/lib/dashboard-data", () => ({ guideDeals }));
vi.mock("@/lib/dashboard-overview", () => ({ dashboardOverview }));
vi.mock("@/lib/plans", () => ({ planOf: () => ({ allowance: 300 }) }));
vi.mock("@/lib/plan-usage", () => ({ minutesUsedThisMonth: async () => 0 }));
vi.mock("@/lib/error-report", () => ({ reportError: async () => {} }));
vi.mock("@/components/dashboard/GetStarted", () => ({ default: GetStarted }));
vi.mock("@/components/dashboard/PlanUsageBanner", () => ({ default: () => null }));
vi.mock("@/components/dashboard/StartCallButtons", () => ({ default: () => null }));
vi.mock("@/components/dashboard/MetricCard", () => ({ default: () => null }));
vi.mock("@/components/dashboard/ActivityChart", () => ({ default: () => null }));
vi.mock("@/components/dashboard/MiniCalendar", () => ({ default: () => null }));
vi.mock("@/components/dashboard/NextSteps", () => ({ default: () => null }));
vi.mock("./actions", () => ({ hideGetStarted: vi.fn(), loadCalendarMonth: vi.fn() }));

import DashboardPage from "./page";

type Params = { guide?: string; cal?: string | string[]; todo?: string; queue?: string };
const render = (params: Params = {}) => DashboardPage({ searchParams: Promise.resolve(params) }) as Promise<ReactElement>;

// Whether the tree the page returns has an element of this type in it.
function has(node: ReactNode, type: unknown): boolean {
  if (Array.isArray(node)) return node.some((n) => has(n, type));
  if (!node || typeof node !== "object" || !("props" in node)) return false;
  const el = node as ReactElement<{ children?: ReactNode }>;
  return el.type === type || has(el.props.children, type);
}

const overview = {
  metrics: [],
  chart: { points: [], total: 0, rates: [] },
  calendar: { month: "2026-11", label: "November 2026", today: "2026-11-30", prevHref: "", nextHref: "", days: [], items: {}, selected: "2026-11-30" },
  nextSteps: { rows: [], total: 0 },
  sentence: "Nothing left today",
};
const setupIds = () => (dashboardOverview.mock.calls[0][0] as { setup: { id: string }[] }).setup.map((s) => s.id);

describe("The Dashboard page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    view.phone = false;
    view.hiddenAt = null;
    dashboardOverview.mockResolvedValue(overview);
  });

  it("hands the overview the month from ?cal= and the setup steps this person can do", async () => {
    const page = await render({ cal: "2026-12" });
    expect(dashboardOverview).toHaveBeenCalledTimes(1);
    expect(dashboardOverview.mock.calls[0][0]).toMatchObject({ workspaceId: "w1", tz: "America/New_York", phone: false, cal: "2026-12" });
    expect(setupIds()).toEqual(["call", "lead", "todo", "leads", "contracts"]);
    // The guide itself only opens from the menu.
    expect(has(page, GetStarted)).toBe(false);
  });

  it("opens the setup guide from the menu's ?guide=open", async () => {
    const page = await render({ guide: "open" });
    expect(has(page, GetStarted)).toBe(true);
    expect(dashboardOverview.mock.calls[0][0]).toMatchObject({ cal: undefined });
  });

  it("leaves setting up out on the iPhone app, and ignores a ?cal= given twice", async () => {
    view.phone = true;
    const page = await render({ cal: ["2026-12", "2027-01"], guide: "open" });
    expect(guideDeals).not.toHaveBeenCalled();
    expect(dashboardOverview.mock.calls[0][0]).toMatchObject({ phone: true, cal: undefined, setup: [] });
    expect(has(page, GetStarted)).toBe(false);
  });

  it("keeps a hidden guide's steps out of Next steps, while the menu can still open it", async () => {
    view.hiddenAt = new Date("2026-11-01T00:00:00Z");
    await render();
    expect(guideDeals).not.toHaveBeenCalled();
    expect(setupIds()).toEqual([]);

    dashboardOverview.mockClear();
    const page = await render({ guide: "open" });
    expect(setupIds()).toEqual([]);
    expect(has(page, GetStarted)).toBe(true);
  });

  it("sends an old link to the to-do list on to Next steps", async () => {
    await expect(render({ todo: "team" })).rejects.toThrow("redirect /today?todo=team");
    await expect(render({ todo: "me", queue: "1" })).rejects.toThrow("redirect /today?todo=me&queue=1");
    await expect(render({ guide: "todo" })).rejects.toThrow("redirect /today?guide=todo");
    expect(dashboardOverview).not.toHaveBeenCalled();
  });
});
