// Monthly plans, priced by call minutes. Notes, proposals and contracts are
// all included: only the length of the calls counts. There's no card billing
// yet, so choosing a plan or extra minutes sends a request (requestPlanChange)
// and the platform admin turns it on by hand on /admin. Going over the
// allowance only shows a warning: nothing is ever blocked.
//
// Pure on purpose (no server imports), so client components can use it too.
// Minutes used are counted on the server, in plan-usage.ts.

// What Workspace.plan holds. Anything else, like the old default "Growth",
// reads as Free.
export type PlanKey = "Free" | "Starter" | "Pro" | "Custom";
export type PaidPlanKey = "Starter" | "Pro";

export const PLAN_KEYS: readonly PlanKey[] = ["Free", "Starter", "Pro", "Custom"];

export type PaidPlan = { key: PaidPlanKey; name: string; minutes: number; priceUsd: number };

export const PLANS: Record<PaidPlanKey, PaidPlan> = {
  Starter: { key: "Starter", name: "Starter", minutes: 300, priceUsd: 27.99 },
  Pro: { key: "Pro", name: "Pro", minutes: 1000, priceUsd: 89.99 },
};

export const PAID_PLANS: readonly PaidPlan[] = [PLANS.Starter, PLANS.Pro];

// Every workspace not on a paid or custom plan, for now.
export const FREE_MINUTES = 300;

// Extra minutes, bought any time and added to the current month only.
export const EXTRA_MINUTE_USD = 0.09;
export const EXTRA_MINUTES = { min: 50, max: 100000, step: 50, default: 100 } as const;

// At this share of the allowance the plan section and the Dashboard warn.
export const NEAR_LIMIT_SHARE = 0.8;

export function planKey(stored: string | null | undefined): PlanKey {
  return stored === "Starter" || stored === "Pro" || stored === "Custom" ? stored : "Free";
}

export type PlanState = {
  key: PlanKey;
  name: string;
  monthlyMinutes: number; // what the plan gives every month
  bonusMinutes: number; // extra minutes bought for this month
  allowance: number; // the two together
};

// The columns behind it reuse old ones (see the Workspace model):
// customMinutes only counts on a Custom plan.
export function planOf(workspace: { plan: string | null; customMinutes: number; bonusMinutes: number }): PlanState {
  const key = planKey(workspace.plan);
  const monthlyMinutes = key === "Custom" ? Math.max(0, workspace.customMinutes) : key === "Free" ? FREE_MINUTES : PLANS[key].minutes;
  const bonusMinutes = Math.max(0, workspace.bonusMinutes);
  return { key, name: key, monthlyMinutes, bonusMinutes, allowance: monthlyMinutes + bonusMinutes };
}

// Rounded to cents, the way it's shown and invoiced.
export function extraMinutesPrice(minutes: number): number {
  return Math.round(minutes * EXTRA_MINUTE_USD * 100) / 100;
}

const USD = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

// Always with cents ("$27.99", "$45.00"): these are prices, not estimates.
export function formatPrice(usd: number): string {
  return USD.format(usd);
}

export function formatMinutes(minutes: number): string {
  return `${minutes.toLocaleString("en-US")} minute${minutes === 1 ? "" : "s"}`;
}

// "near" from 80% up to and including the whole allowance (300 of 300 is
// still "near": nothing has gone over yet), "over" once a minute more than
// the allowance is used. An allowance of 0 is over as soon as anything is used.
export type UsageLevel = "ok" | "near" | "over";

export function usageLevel(used: number, allowance: number): UsageLevel {
  if (used > allowance) return "over";
  if (allowance > 0 && used >= allowance * NEAR_LIMIT_SHARE) return "near";
  return "ok";
}

// How full the bar is, 0 to 100.
export function usagePercent(used: number, allowance: number): number {
  if (allowance <= 0) return used > 0 ? 100 : 0;
  return Math.min(100, Math.max(0, Math.round((used / allowance) * 100)));
}

export type PlanRequest = { kind: PaidPlanKey } | { kind: "minutes"; minutes: number };

// The form on Settings > Plan: a plan, or a whole number of extra minutes.
export function parsePlanRequest(kind: unknown, minutes: unknown): PlanRequest | { error: string } {
  if (kind === "Starter" || kind === "Pro") return { kind };
  if (kind !== "minutes") return { error: "Pick a plan or a number of minutes" };
  const raw = typeof minutes === "string" ? minutes.trim() : "";
  const n = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(n) || n < EXTRA_MINUTES.min || n > EXTRA_MINUTES.max) {
    return { error: `Extra minutes must be a whole number from ${EXTRA_MINUTES.min} to ${EXTRA_MINUTES.max.toLocaleString("en-US")}` };
  }
  return { kind: "minutes", minutes: n };
}

// What a pending request asks for: a plan, extra minutes, or both.
export type RequestedChange = { plan?: PaidPlanKey; minutes?: number };

// What the admin reads on the request and in the email. Both parts, plan
// first, read as "Pro plan: 1,000 minutes, $89.99/month; Extra minutes: 200,
// $18.00, this month".
export function requestNote(change: RequestedChange): string {
  const parts: string[] = [];
  if (change.plan) {
    const plan = PLANS[change.plan];
    parts.push(`${plan.name} plan: ${formatMinutes(plan.minutes)}, ${formatPrice(plan.priceUsd)}/month`);
  }
  if (change.minutes) parts.push(`Extra minutes: ${change.minutes.toLocaleString("en-US")}, ${formatPrice(extraMinutesPrice(change.minutes))}, this month`);
  return parts.join("; ");
}

export function planRequestNote(request: PlanRequest): string {
  return requestNote(request.kind === "minutes" ? { minutes: request.minutes } : { plan: request.kind });
}

// A workspace has one pending request, so asking again goes into it: a plan
// replaces the plan it asks for and keeps the minutes, and minutes replace
// the minutes and keep the plan. A note that asks for neither (free text
// from before these plans) is replaced.
export function mergeRequestNote(existing: string | null | undefined, request: PlanRequest): string {
  const asked = requestedChange(existing);
  return requestNote(request.kind === "minutes" ? { ...asked, minutes: request.minutes } : { ...asked, plan: request.kind });
}

// The other way, for /admin: what a request's note asked for, to start the
// form from it, the plan and the minutes together. Notes from before these
// plans read as nothing.
export function requestedChange(note: string | null | undefined): RequestedChange {
  if (!note) return {};
  const change: RequestedChange = {};
  const plan = /^(Starter|Pro) plan:/.exec(note);
  if (plan) change.plan = plan[1] as PaidPlanKey;
  const extra = /(?:^|; )Extra minutes: ([\d,]+),/.exec(note);
  const minutes = extra ? Number(extra[1].replace(/,/g, "")) : NaN;
  if (Number.isInteger(minutes) && minutes > 0) change.minutes = minutes;
  return change;
}

// The Dashboard's one line for people who manage the plan, once the month's
// minutes are nearly or all used. Nothing while there's room.
export function planWarning(used: number, allowance: number): string | null {
  const level = usageLevel(used, allowance);
  if (level === "over") return `You're over your ${allowance.toLocaleString("en-US")} minutes this month. Calls keep working.`;
  if (level === "near") return `You've used ${used.toLocaleString("en-US")} of ${allowance.toLocaleString("en-US")} minutes this month.`;
  return null;
}
