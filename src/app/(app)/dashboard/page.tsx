import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requireWorkspace, requireWorkspaceId } from "@/lib/workspace";
import { isPhoneApp } from "@/lib/phone-app-server";
import { currentUserWithRole } from "@/lib/permissions";
import { cookieTimeZone } from "@/lib/viewer-time";
import { phoneCallsEnabled } from "@/lib/phone-calls";
import { getStartedSteps, hasCrm, type GetStartedStep } from "@/lib/get-started";
import { guideDeals } from "@/lib/dashboard-data";
import { dashboardOverview } from "@/lib/dashboard-overview";
import { planOf } from "@/lib/plans";
import { minutesUsedThisMonth } from "@/lib/plan-usage";
import { reportError } from "@/lib/error-report";
import GetStarted from "@/components/dashboard/GetStarted";
import PlanUsageBanner from "@/components/dashboard/PlanUsageBanner";
import StartCallButtons from "@/components/dashboard/StartCallButtons";
import MetricCard from "@/components/dashboard/MetricCard";
import ActivityChart from "@/components/dashboard/ActivityChart";
import MiniCalendar from "@/components/dashboard/MiniCalendar";
import NextSteps from "@/components/dashboard/NextSteps";
import { hideGetStarted, loadCalendarMonth } from "./actions";

// The Dashboard, and nothing more: hello and the day in one sentence, the
// four numbers that matter over the last 30 days, then calls a day, the
// month's calendar and the next few steps. The full list of what needs the
// viewer (with their to-dos) is on Next steps (/today); the rest of the
// numbers are on Analytics.
export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ guide?: string; cal?: string | string[]; todo?: string; queue?: string }> }) {
  const now = new Date();
  const [workspaceId, session, user, params, tz, phone] = await Promise.all([requireWorkspaceId(), auth(), currentUserWithRole(), searchParams, cookieTimeZone(), isPhoneApp()]);

  // The to-do list moved to Next steps (/today). A link from before (a
  // teammate's list, the queue, the guide's "Check your reminders") opens
  // it there.
  const moved = new URLSearchParams();
  if (typeof params.todo === "string") moved.set("todo", params.todo);
  if (typeof params.queue === "string") moved.set("queue", params.queue);
  if (params.guide === "todo") moved.set("guide", "todo");
  if (moved.toString()) redirect(`/today?${moved.toString()}`);

  const firstName = session?.user?.name?.trim().split(/\s+/)[0] ?? null;
  const hello = firstName ? `Hello, ${firstName}` : "Dashboard";
  const guideOpen = params.guide === "open";

  // The setup guide's steps this person can do. Until they're done (or the
  // person hides the guide) they come up as Next steps; the guide itself
  // only opens from "Setup guide" in the menu (?guide=open). It stays on
  // the computer, like contracts (see phone-app.ts).
  let steps: GetStartedStep[] = [];
  if (!phone && (!user.getStartedHiddenAt || guideOpen)) {
    const canManageWorkspace = Boolean(user.role?.canManageWorkspace);
    const canManageTeam = Boolean(user.role?.canManageTeam);
    const [deals, crm, teammates, lastCall] = await Promise.all([
      guideDeals(workspaceId, user),
      canManageWorkspace ? prisma.workspace.findUnique({ where: { id: workspaceId }, select: { hubspotAccessToken: true, salesforceRefreshToken: true, ghlAccessToken: true } }) : null,
      canManageTeam ? prisma.user.count({ where: { workspaceId, deactivatedAt: null, id: { not: user.id } } }) : 0,
      prisma.phoneCall.findFirst({ where: { workspaceId, userId: user.id, status: "processed" }, select: { leadId: true }, orderBy: { processedAt: "desc" } }),
    ]);
    steps = getStartedSteps({
      ...deals,
      hasCall: Boolean(lastCall),
      callLeadId: lastCall?.leadId ?? null,
      phoneCalls: phoneCallsEnabled(),
      hasPhone: Boolean(user.phoneVerifiedAt),
      canManageWorkspace,
      crmConnected: hasCrm(crm),
      canManageTeam,
      hasTeammate: teammates > 0,
    });
  }
  const guide = guideOpen && steps.some((s) => !s.done) ? <GetStarted steps={steps} userId={user.id} hideAction={hideGetStarted} /> : null;

  // This month's call minutes, for whoever manages the plan. Not in the
  // apps: they may not point to purchases outside the App Store.
  const canManagePlan = !phone && Boolean(user.role?.canManageWorkspace);
  const [overview, planUsage] = await Promise.all([
    dashboardOverview({
      workspaceId,
      me: user,
      tz,
      now,
      phone,
      cal: typeof params.cal === "string" ? params.cal : undefined,
      // A hidden guide is put away for good: its steps don't come back as
      // Next steps either.
      setup: user.getStartedHiddenAt ? [] : steps,
    }),
    canManagePlan
      ? Promise.all([requireWorkspace(), minutesUsedThisMonth(workspaceId, now)])
          .then(([workspace, used]) => ({ used, allowance: planOf(workspace).allowance }))
          // A warning that can't be worked out never takes the Dashboard down.
          .catch((err) => {
            void reportError(err, "Dashboard plan minutes", { workspaceId });
            return null;
          })
      : null,
  ]);
  const date = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: tz }).format(now);

  return (
    <>
      {planUsage && <PlanUsageBanner used={planUsage.used} allowance={planUsage.allowance} />}
      <div className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="min-w-0">
          <h1 className="text-[25px] font-medium" style={{ letterSpacing: "-0.8px" }}>{hello}</h1>
          <div className="mt-1 text-[14px]" style={{ color: "var(--ink-muted)" }}>
            {date} · {overview.sentence}
          </div>
        </div>
        <StartCallButtons phone={phone} />
      </div>
      {guide}

      <div className="flex min-w-0 flex-col gap-3 sm:gap-4">
        <section aria-label="The last 30 days">
          <div className="mb-2 flex justify-end text-[12px]" style={{ color: "var(--ink-muted)" }} aria-hidden>
            Last 30 days
          </div>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            {overview.metrics.map((m) => (
              <MetricCard key={m.key} metric={m} />
            ))}
          </div>
        </section>

        <div className="grid grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-2 xl:min-h-[340px] xl:grid-cols-4">
          <ActivityChart chart={overview.chart} />
          {/* No key per month: the arrows the viewer just pressed stay mounted, and focused. */}
          <MiniCalendar calendar={overview.calendar} loadMonth={loadCalendarMonth} />
          <NextSteps rows={overview.nextSteps.rows} total={overview.nextSteps.total} hideSetup={hideGetStarted} />
        </div>
      </div>
    </>
  );
}
