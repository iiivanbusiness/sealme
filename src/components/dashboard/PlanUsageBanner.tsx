import Link from "next/link";
import { planWarning } from "@/lib/plans";

// One quiet line at the top of the Dashboard for people who manage the
// plan, once this month's minutes are nearly or all used (see planWarning).
// Nothing is ever blocked. .web-only: the Mac and iPhone apps may not point
// to purchases outside the App Store (globals.css hides it there before the
// first paint; the page leaves it out in the iPhone app too).
export default function PlanUsageBanner({ used, allowance }: { used: number; allowance: number }) {
  const warning = planWarning(used, allowance);
  if (!warning) return null;
  return (
    <div
      className="web-only mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-[14px] px-4 py-3 text-[13px]"
      style={{ background: "var(--warn-soft)", color: "var(--warn)" }}
    >
      <span>{warning}</span>
      <Link href="/settings#plan" className="text-[12.5px] font-medium underline decoration-dotted underline-offset-2">
        See plans
      </Link>
    </div>
  );
}
