import Link from "next/link";
import type { ShellPlan } from "@/lib/shell-types";
import { Icon } from "./icons";
import s from "./bar.module.css";

// The same waveform every time (the prototype's formula): 34 bars, the used
// share of the month's minutes drawn in violet.
export const WAVE_BARS: number[] = Array.from({ length: 34 }, (_, i) => Math.round(6 + 18 * Math.abs(Math.sin(i * 1.73) * Math.cos(i * 0.61 + 0.4))));

export const formatMinutes = (n: number) => Math.round(n).toLocaleString("en-US");

export function usedBars(percent: number, total = WAVE_BARS.length): number {
  return Math.max(0, Math.min(total, Math.round((total * percent) / 100)));
}

export function minutesTip(plan: ShellPlan): string {
  if (plan.level === "over") return `Over by ${formatMinutes(plan.used - plan.allowance)} minutes · resets ${plan.resets}`;
  return `${formatMinutes(plan.left)} minutes left · resets ${plan.resets}`;
}

// The top bar's minutes this month, drawn as a call's waveform, for whoever
// manages the workspace. pending: the viewer will see it once the shell's
// data arrives, so its place is held at the same size meanwhile. Hidden in
// the apps (web-only), where minutes aren't bought.
export default function MinutesMeter({ plan, pending }: { plan: ShellPlan | null; pending: boolean }) {
  if (!plan) {
    if (!pending) return null;
    return (
      <span className={`web-only ${s.meter} ${s.meterPending}`} aria-hidden="true">
        <span className={s.meterIcon}>
          <Icon name="wave" size={18} stroke={1.8} />
        </span>
        <span className={s.meterText}>
          <span className={s.meterK}>&nbsp;</span>
          <span className={s.meterV}>&nbsp;</span>
        </span>
        <span className={s.wave}>
          {WAVE_BARS.map((h, i) => (
            <i key={i} style={{ height: h }} />
          ))}
        </span>
      </span>
    );
  }

  const lit = usedBars(plan.percent);
  const tipId = "sm-minutes-tip";
  return (
    <Link
      href="/settings#plan"
      className={`web-only ${s.meter} ${plan.level === "over" ? s.meterOver : plan.level === "near" ? s.meterNear : ""}`}
      aria-label={`${formatMinutes(plan.used)} of ${formatMinutes(plan.allowance)} call minutes used this month`}
      aria-describedby={tipId}
    >
      <span className={s.meterIcon}>
        <Icon name="wave" size={18} stroke={1.8} />
      </span>
      <span className={s.meterText}>
        <span className={s.meterK}>{plan.name} plan</span>
        <span className={s.meterV}>
          <b>{formatMinutes(plan.used)}</b> / {formatMinutes(plan.allowance)} min
        </span>
      </span>
      <span className={s.wave} aria-hidden="true">
        {WAVE_BARS.map((h, i) => (
          <i key={i} className={i < lit ? s.waveUsed : undefined} style={{ height: h, animationDelay: `${200 + i * 22}ms` }} />
        ))}
      </span>
      <span id={tipId} role="tooltip" className={s.meterTip}>
        {minutesTip(plan)}
      </span>
    </Link>
  );
}
