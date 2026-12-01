import Link from "next/link";
import { planWarning } from "@/lib/plans";
import { Icon } from "./icons";
import d from "./dashboard.module.css";

// One quiet line at the top of the Dashboard for people who manage the
// plan, once this month's minutes are nearly or all used (see planWarning).
// Nothing is ever blocked. .web-only: the Mac and iPhone apps may not point
// to purchases outside the App Store (globals.css hides it there before the
// first paint; the page leaves it out in the iPhone app too).
export default function PlanUsageBanner({ used, allowance }: { used: number; allowance: number }) {
  const warning = planWarning(used, allowance);
  if (!warning) return null;
  return (
    <div className={`web-only ${d.banner}`}>
      <span className={d.bannerText}>
        <span className={d.bannerIcon}>
          <Icon name="warn" size={17} />
        </span>
        <span>{warning}</span>
      </span>
      <Link href="/settings#plan" className={d.bannerLink}>
        See plans
      </Link>
    </div>
  );
}
