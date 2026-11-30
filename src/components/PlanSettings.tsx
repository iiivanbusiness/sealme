import SubmitButton from "@/components/SubmitButton";
import ExtraMinutesForm from "@/components/ExtraMinutesForm";
import { PAID_PLANS, formatMinutes, formatPrice, usageLevel, usagePercent, type PlanState } from "@/lib/plans";

const BAR_COLOR = { ok: "var(--ink)", near: "var(--warn)", over: "var(--tone-urgent)" } as const;

// Settings > Plan, for people who manage the workspace: the plan, the
// minutes used this month, and asking for another plan or extra minutes
// (requestPlanChange; the platform admin turns it on by hand). Prices, the
// cards and the extra minutes form are .web-only: Apple doesn't allow
// pointing to purchases outside the App Store in the Mac and iPhone apps
// (globals.css hides it there before the first paint), and so is the plan's
// name: there the card is just "Call minutes". The minutes used stay.
// minutesUsed is null when they couldn't be counted: the usage line is left
// out and the rest still works.
export default function PlanSettings({
  plan,
  minutesUsed,
  resetsOn,
  requested,
  error,
  pendingNote,
  action,
}: {
  plan: PlanState;
  minutesUsed: number | null;
  resetsOn: string;
  requested: boolean;
  error: string | null;
  pendingNote: string | null;
  action: (formData: FormData) => Promise<void>;
}) {
  return (
    <div id="plan" className="glass-card glass-card-solid card-hover mb-4 max-w-[600px] scroll-mt-24">
      <div className="border-b px-[22px] py-4" style={{ borderColor: "var(--hairline)" }}>
        {/* No plan names in the apps either, only the minutes. */}
        <h2 className="text-[15px] font-medium">
          <span className="web-only">Plan</span>
          <span className="app-only">Call minutes</span>
        </h2>
        <div className="web-only mt-0.5 text-[12px]" style={{ color: "var(--ink-muted)" }}>
          You&apos;re on {plan.name}.
        </div>
      </div>
      <div className="flex flex-col gap-4 px-[22px] py-4">
        {requested && (
          <div className="web-only chip chip-success justify-start whitespace-normal px-3.5 py-2.5 text-[12.5px]">Request sent. We&apos;ll email you to set it up.</div>
        )}
        {error && <div className="web-only chip chip-warn justify-start whitespace-normal px-3.5 py-2.5 text-[12.5px]">{error}</div>}

        {minutesUsed !== null && <PlanUsage plan={plan} minutesUsed={minutesUsed} resetsOn={resetsOn} />}

        <div className="web-only">
          {pendingNote && !requested && (
            <div className="mb-3 text-[12px]" style={{ color: "var(--ink-muted)" }}>
              Your request is in ({pendingNote}). We&apos;ll email you to set it up.
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            {PAID_PLANS.map((p) => {
              const current = plan.key === p.key;
              return (
                <div
                  key={p.key}
                  className="flex flex-col justify-between gap-3 rounded-[14px] p-4"
                  style={{ border: "1px solid var(--hairline)", background: "var(--surface-1)", ...(current ? { boxShadow: "inset 0 0 0 1.5px var(--ink)" } : {}) }}
                >
                  <div>
                    <div className="text-[13.5px] font-medium">{p.name}</div>
                    <div className="mt-1">
                      <span className="font-mono-tab text-[22px] font-medium">{formatPrice(p.priceUsd)}</span>
                      <span className="text-[12px]" style={{ color: "var(--ink-muted)" }}>/month</span>
                    </div>
                    <div className="text-[12.5px]" style={{ color: "var(--ink-muted)" }}>{formatMinutes(p.minutes)} per month</div>
                  </div>
                  {current ? (
                    <span className="chip chip-neutral self-start">Current plan</span>
                  ) : (
                    <form action={action}>
                      <input type="hidden" name="kind" value={p.key} />
                      <SubmitButton className="btn btn-primary btn-sm w-full justify-center" pendingText="Sending…">
                        Choose {p.name}
                      </SubmitButton>
                    </form>
                  )}
                </div>
              );
            })}
          </div>
          <div className="mt-3">
            <ExtraMinutesForm action={action} />
          </div>
          <div className="mt-3 text-[12px]" style={{ color: "var(--ink-muted)" }}>
            Notes, proposals and contracts are included. Only call minutes count.
          </div>
        </div>
      </div>
    </div>
  );
}

// This month's minutes against the plan's, with a bar in the warning color
// near the end and the urgent one once over.
function PlanUsage({ plan, minutesUsed, resetsOn }: { plan: PlanState; minutesUsed: number; resetsOn: string }) {
  const level = usageLevel(minutesUsed, plan.allowance);
  const percent = usagePercent(minutesUsed, plan.allowance);
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <div className="text-[13.5px] font-medium">
          {minutesUsed.toLocaleString("en-US")} of {formatMinutes(plan.allowance)} used this month
        </div>
        <div className="text-[12px]" style={{ color: "var(--ink-muted)" }}>Resets on {resetsOn}</div>
      </div>
      <div
        className="mt-2 h-1.5 w-full overflow-hidden rounded-full"
        style={{ background: "var(--hairline)" }}
        role="progressbar"
        aria-label="Minutes used this month"
        aria-valuemin={0}
        aria-valuemax={plan.allowance}
        aria-valuenow={Math.min(minutesUsed, plan.allowance)}
      >
        <div className="h-1.5 rounded-full" style={{ width: `${percent}%`, background: BAR_COLOR[level] }} />
      </div>
      {level === "over" && (
        <div className="mt-1.5 text-[12px]" style={{ color: "var(--tone-urgent)" }}>
          {formatMinutes(minutesUsed - plan.allowance)} over. Calls keep working.
        </div>
      )}
      {plan.bonusMinutes > 0 && (
        <div className="mt-1.5 text-[12px]" style={{ color: "var(--ink-muted)" }}>
          Includes {formatMinutes(plan.bonusMinutes)} added for this month.
        </div>
      )}
    </div>
  );
}
