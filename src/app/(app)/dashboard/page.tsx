import { Fragment, type ReactNode } from "react";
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
import { dashboardOverview, type DashboardOverview } from "@/lib/dashboard-overview";
import { planOf } from "@/lib/plans";
import { minutesUsedThisMonth } from "@/lib/plan-usage";
import { reportError } from "@/lib/error-report";
import GetStarted from "@/components/dashboard/GetStarted";
import PlanUsageBanner from "@/components/dashboard/PlanUsageBanner";
import StartCallButtons from "@/components/dashboard/StartCallButtons";
import MetricCard from "@/components/dashboard/MetricCard";
import PaperStrip from "@/components/dashboard/PaperStrip";
import ActivityChart from "@/components/dashboard/ActivityChart";
import MiniCalendar from "@/components/dashboard/MiniCalendar";
import NextSteps from "@/components/dashboard/NextSteps";
import d from "@/components/dashboard/dashboard.module.css";
import f from "@/components/dashboard/folders.module.css";
import { hideGetStarted, loadCalendarMonth } from "./actions";

const plural = (v: number, one: string, many: string) => `${v.toLocaleString("en-US")} ${v === 1 ? one : many}`;

// The viewer's day in one line, the numbers in bold: "3 meetings today,
// 4 to-dos left and 2 late steps". A number that's zero is left out, and a
// day with nothing in it says so plainly.
function DaySentence({ parts, plain }: { parts: DashboardOverview["sentenceParts"]; plain: string }) {
  const bits: ReactNode[] = [];
  if (parts.meetings > 0)
    bits.push(
      <>
        <b>{plural(parts.meetings, "meeting", "meetings")}</b> today
      </>,
    );
  if (parts.left > 0)
    bits.push(
      <>
        <b>{plural(parts.left, "to-do", "to-dos")}</b> left
      </>,
    );
  if (parts.late > 0) bits.push(<b>{plural(parts.late, "late step", "late steps")}</b>);
  if (bits.length === 0) return <>{plain}</>;
  return (
    <>
      {bits.map((bit, i) => (
        <Fragment key={i}>
          {i > 0 && (i === bits.length - 1 ? " and " : ", ")}
          {bit}
        </Fragment>
      ))}
    </>
  );
}

// The Dashboard, and nothing more: hello and the day in one sentence, the
// four numbers that matter over the last 30 days, the last few proposals
// and contracts as paper, then calls a day beside the month's calendar,
// and the next steps. The full list of what needs the viewer (with their
// to-dos) is on Next steps (/today); the rest of the numbers are on
// Analytics.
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
  // apps: they may not point to purchases outside the App Store. The
  // workspace (its name goes on the papers, as the other party) is
  // already loaded for this request by the layout (requireWorkspace is
  // cached), so it costs nothing here.
  const canManagePlan = !phone && Boolean(user.role?.canManageWorkspace);
  const [overview, workspace, planUsage] = await Promise.all([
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
    requireWorkspace(),
    canManagePlan
      ? Promise.all([requireWorkspace(), minutesUsedThisMonth(workspaceId, now)])
          .then(([ws, used]) => ({ used, allowance: planOf(ws).allowance }))
          // A warning that can't be worked out never takes the Dashboard down.
          .catch((err) => {
            void reportError(err, "Dashboard plan minutes", { workspaceId });
            return null;
          })
      : null,
  ]);
  const workspaceName = typeof workspace?.name === "string" ? workspace.name : null;
  const date = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: tz }).format(now);
  const points = overview.chart.points;
  const range = points.length > 1 ? `${points[0].label} to ${points[points.length - 1].label}, against the 30 days before` : null;

  return (
    <div className={d.page}>
      {planUsage && <PlanUsageBanner used={planUsage.used} allowance={planUsage.allowance} />}

      <section className={d.hello} aria-labelledby="hello-h">
        <div className="min-w-0">
          <h1 className={d.helloTitle} id="hello-h">
            {hello}
          </h1>
          <p className={d.helloSub}>
            {date} · <DaySentence parts={overview.sentenceParts} plain={overview.sentence} />
          </p>
        </div>
        <StartCallButtons phone={phone} />
      </section>

      {guide}

      <section className={d.block} aria-labelledby="metrics-h">
        <div className={d.blockHead}>
          <h2 className={d.blockTitle} id="metrics-h">
            Last 30 days
          </h2>
          {range && <span className={d.blockMeta}>{range}</span>}
        </div>
        <div className={f.metrics}>
          {overview.metrics.map((m, i) => (
            <MetricCard key={m.key} metric={m} index={i} />
          ))}
        </div>
      </section>

      {/* Contracts stay on the computer (phone-app.ts). */}
      {!phone && <PaperStrip papers={overview.papers} workspace={workspaceName} />}

      <div className={d.duo}>
        <ActivityChart chart={overview.chart} />
        {/* No key per month: the arrows the viewer just pressed stay mounted, and focused. */}
        <MiniCalendar calendar={overview.calendar} loadMonth={loadCalendarMonth} />
      </div>

      {/* No proposals and contracts tab in the iPhone app either. */}
      <NextSteps rows={overview.nextSteps.rows} total={overview.nextSteps.total} counts={overview.nextSteps.counts} hideSetup={hideGetStarted} phone={phone} />
    </div>
  );
}
