import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement, ReactNode } from "react";

const { view, todaySection, dashboardData, NeedsYou, WaitingOnAnswer } = vi.hoisted(() => ({
  view: { phone: false, canAssign: true },
  todaySection: vi.fn(async () => ({ sentence: "3 to-dos left today", block: "the to-do list" })),
  dashboardData: vi.fn(async () => ({ needs: { approvals: [] }, waiting: { rows: [] } })),
  NeedsYou: vi.fn(() => null),
  WaitingOnAnswer: vi.fn(() => null),
}));
vi.mock("@/lib/workspace", () => ({ requireWorkspaceId: async () => "w1" }));
vi.mock("@/lib/phone-app-server", () => ({ isPhoneApp: async () => view.phone }));
vi.mock("@/lib/permissions", () => ({ currentUserWithRole: async () => ({ id: "u1", name: "Ana Diaz", phoneVerifiedAt: null, taskDigestEmail: false }) }));
vi.mock("@/lib/lead-visibility", () => ({ leadAccess: async () => ({ canAssign: view.canAssign }) }));
vi.mock("@/lib/viewer-time", () => ({ cookieTimeZone: async () => "America/New_York" }));
vi.mock("@/lib/phone-calls", () => ({ phoneCallsEnabled: () => true }));
vi.mock("@/lib/dashboard-data", () => ({ dashboardData }));
vi.mock("@/components/GuideTip", () => ({ default: () => null }));
vi.mock("@/components/dashboard/NeedsYou", () => ({ default: NeedsYou }));
vi.mock("@/components/dashboard/WaitingOnAnswer", () => ({ default: WaitingOnAnswer }));
vi.mock("@/app/(app)/dashboard/today", () => ({ todaySection }));

import TodayPage from "./page";

const render = (params: { todo?: string; queue?: string } = {}) => TodayPage({ searchParams: Promise.resolve(params) }) as Promise<ReactElement>;

// The first element of this type in the tree the page returns.
function find(node: ReactNode, type: unknown): ReactElement<Record<string, unknown>> | null {
  if (Array.isArray(node)) {
    for (const n of node) {
      const hit = find(n, type);
      if (hit) return hit;
    }
    return null;
  }
  if (!node || typeof node !== "object" || !("props" in node)) return null;
  const el = node as ReactElement<{ children?: ReactNode }>;
  return el.type === type ? (el as ReactElement<Record<string, unknown>>) : find(el.props.children, type);
}

describe("Next steps (/today)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    view.phone = false;
    view.canAssign = true;
  });

  it("opens the to-do list the link asks for, inside Needs you, with everything out with clients below", async () => {
    const page = await render({ todo: "team", queue: "1" });
    expect(todaySection).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: "w1", tz: "America/New_York", view: "team", queue: true, canAssign: true }));
    // The whole list, Waiting on an answer included (the Dashboard leaves it out).
    expect(dashboardData.mock.calls[0]).toEqual([expect.not.objectContaining({ waiting: false })]);
    const needs = find(page, NeedsYou);
    expect(needs?.props).toMatchObject({ data: { approvals: [] }, phoneNotice: true });
    // The setup guide's "Check your reminders" lands on #todo.
    const reminders = needs!.props.reminders as ReactElement<{ id: string; children: ReactNode }>;
    expect(reminders.props.id).toBe("todo");
    expect(reminders.props.children).toContain("the to-do list");
    expect(find(page, WaitingOnAnswer)).not.toBeNull();
  });

  it("keeps proposals and contracts on the computer: no Waiting on an answer on the iPhone app", async () => {
    view.phone = true;
    const page = await render();
    expect(dashboardData).toHaveBeenCalledWith(expect.objectContaining({ phone: true }));
    expect(todaySection).toHaveBeenCalledWith(expect.objectContaining({ view: undefined, queue: false }));
    expect(find(page, NeedsYou)).not.toBeNull();
    expect(find(page, WaitingOnAnswer)).toBeNull();
  });
});
