import Link from "next/link";
import type { ShellPlan } from "@/lib/shell-types";
import WaxSeal from "@/components/WaxSeal";
import { Icon } from "./icons";
import { formatMinutes } from "./MinutesMeter";
import d from "./dock.module.css";

// The dock's plan card: the minutes left this month under a floating wax
// seal, and the way to add more. Only for whoever manages the workspace,
// and never in the apps (web-only), where minutes aren't bought. pending:
// the card's place is held while the shell's data loads.
export default function PlanCard({ plan, pending }: { plan: ShellPlan | null; pending: boolean }) {
  if (!plan && !pending) return null;
  const level = plan?.level ?? "ok";
  return (
    <div className={`web-only ${d.planCard} ${level === "over" ? d.planOver : level === "near" ? d.planNear : ""}`}>
      <div className={d.planSeal} aria-hidden="true">
        <span className={`${d.ribbon} ${d.ribbonL}`} />
        <span className={`${d.ribbon} ${d.ribbonR}`} />
        <span className={d.planSealTilt}>
          <WaxSeal size={86} />
        </span>
        <span className={`${d.spark} ${d.sparkA}`}>
          <Icon name="spark" size={13} filled />
        </span>
        <span className={`${d.spark} ${d.sparkB}`}>
          <Icon name="spark" size={11} filled />
        </span>
        <span className={`${d.spark} ${d.sparkC}`}>
          <Icon name="spark" size={8} filled />
        </span>
      </div>
      {plan ? (
        <>
          <div className={d.planTitle}>{level === "over" ? "No minutes left" : `${formatMinutes(plan.left)} minutes left`}</div>
          <div className={d.planSub}>
            {plan.name} plan · resets {plan.resets}
          </div>
          <div className={d.planBar} role="img" aria-label={`${formatMinutes(plan.used)} of ${formatMinutes(plan.allowance)} minutes used`}>
            <span style={{ width: `${Math.max(0, Math.min(100, plan.percent))}%` }} />
          </div>
          <Link href="/settings#plan" className={d.planBtn}>
            Add minutes
          </Link>
        </>
      ) : (
        <div className={d.planPending} aria-hidden="true">
          <span className={d.skelLine} style={{ width: "62%" }} />
          <span className={d.skelLine} style={{ width: "44%" }} />
          <div className={d.planBar} />
          <span className={d.planBtnSkel} />
        </div>
      )}
    </div>
  );
}
