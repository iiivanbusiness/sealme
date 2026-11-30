import { Suspense } from "react";
import { requireWorkspaceId } from "@/lib/workspace";
import { isPhoneApp } from "@/lib/phone-app-server";
import { currentUserWithRole } from "@/lib/permissions";
import { leadAccess } from "@/lib/lead-visibility";
import { cookieTimeZone } from "@/lib/viewer-time";
import { phoneCallsEnabled } from "@/lib/phone-calls";
import { dashboardData } from "@/lib/dashboard-data";
import GuideTip from "@/components/GuideTip";
import NeedsYou from "@/components/dashboard/NeedsYou";
import WaitingOnAnswer from "@/components/dashboard/WaitingOnAnswer";
import { todaySection } from "@/app/(app)/dashboard/today";

// Next steps, the whole list behind the Dashboard's short one: what needs
// the viewer (with their to-do list as Reminders), then what's out with
// clients (Waiting on an answer). Whoever hands out work sees the team's
// to-dos by default, everyone else (and anyone alone in the workspace)
// their own. On the iPhone app proposals and contracts stay on the
// computer (see phone-app.ts).
export default async function TodayPage({ searchParams }: { searchParams: Promise<{ todo?: string; queue?: string }> }) {
  const now = new Date();
  const [workspaceId, user, params, tz, phone] = await Promise.all([requireWorkspaceId(), currentUserWithRole(), searchParams, cookieTimeZone(), isPhoneApp()]);
  const { canAssign } = await leadAccess(user);
  const [today, data] = await Promise.all([
    todaySection({ workspaceId, me: user, tz, view: params.todo, queue: params.queue === "1", canAssign }),
    dashboardData({ workspaceId, me: user, tz, now, phone }),
  ]);
  const date = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: tz }).format(now);

  return (
    <>
      <div className="mb-6">
        <h1 className="text-[25px] font-medium" style={{ letterSpacing: "-0.8px" }}>Next steps</h1>
        <div className="mt-1 text-[14px]" style={{ color: "var(--ink-muted)" }}>
          {date} · {today.sentence}
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-6">
        <NeedsYou
          data={data.needs}
          phoneNotice={phoneCallsEnabled() && !user.phoneVerifiedAt}
          reminders={
            // The setup guide's "Check your reminders" lands here.
            <div id="todo" className="scroll-mt-4">
              <Suspense fallback={null}>
                <GuideTip at="todo" />
              </Suspense>
              {today.block}
            </div>
          }
        />
        {!phone && data.waiting && <WaitingOnAnswer data={data.waiting} />}
      </div>
    </>
  );
}
