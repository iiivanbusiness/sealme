import Link from "next/link";
import type { NextStep, NextStepTone } from "@/lib/dashboard-overview";
import SendReminderButton from "@/components/dashboard/SendReminderButton";

// How many steps the Dashboard lists; See all opens the whole list.
const SHOWN = 5;

const TONE_COLOR: Record<NextStepTone, string> = {
  urgent: "var(--tone-urgent)",
  due: "var(--tone-due)",
  normal: "var(--ink-muted)",
  setup: "var(--accent-blue)",
};
// What the dot says, for screen readers.
const TONE_LABEL: Record<NextStepTone, string> = { urgent: "Urgent", due: "Due", normal: "", setup: "Setup" };

// One step: a dot for how pressing it is, what to do, one line of detail,
// and when on the right. The row opens the place it's done; a proposal
// reminder can also go out right here.
function Row({ step }: { step: NextStep }) {
  const tone = TONE_LABEL[step.tone];
  return (
    // flex-wrap: the reminder's error (if sending fails) takes a line of its own under the row.
    <li className="flex min-w-0 flex-wrap items-start gap-x-1 border-t first:border-t-0" style={{ borderColor: "var(--hairline-soft)" }}>
      <Link href={step.href} className="row-hover flex min-w-0 flex-1 items-start gap-2.5 rounded-[12px] px-2 py-2.5" style={{ color: "inherit" }}>
        <span aria-hidden className="mt-[6px] h-2 w-2 flex-none rounded-full" style={{ background: TONE_COLOR[step.tone] }} />
        <span className="min-w-0 flex-1">
          {tone && <span className="sr-only">{tone}: </span>}
          <span className="line-clamp-2 break-words text-[13.5px] font-medium leading-snug" style={{ color: "var(--ink)" }}>{step.title}</span>
          {step.detail && (
            <span className="mt-0.5 block truncate text-[12px]" style={{ color: "var(--ink-muted)" }} title={step.detail}>
              {step.detail}
            </span>
          )}
        </span>
        {step.when && (
          <span className="font-mono-tab flex-none whitespace-nowrap pt-px text-[12px] font-medium" style={{ color: step.tone === "urgent" ? "var(--tone-urgent)" : "var(--ink-muted)" }}>
            {step.when}
          </span>
        )}
      </Link>
      {step.remind && <SendReminderButton compact dealId={step.remind.dealId} contractId={step.remind.contractId} to={step.remind.to} />}
    </li>
  );
}

// Next steps on the Dashboard: the few things worth doing first, ranked by
// the server (approvals and late to-dos, then today's, then the rest).
// The full list, with the to-dos to tick off, is on Next steps (/today).
// Setup guide steps come up here until they're done; when they show, the
// guide is a tap away, and hideSetup puts it (and them) away for good.
export default function NextSteps({ rows, total, hideSetup }: { rows: NextStep[]; total: number; hideSetup?: () => Promise<void> }) {
  const shown = rows.slice(0, SHOWN);
  const setup = shown.some((s) => s.tone === "setup");
  return (
    <section className="glass-card glass-card-solid flex min-w-0 flex-col p-4 sm:p-5 xl:p-4" aria-labelledby="next-steps-title">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-baseline gap-2">
          <h2 id="next-steps-title" className="truncate text-[15px] font-medium">Next steps</h2>
          {total > 0 && <span className="font-mono-tab text-[12.5px]" style={{ color: "var(--ink-muted)" }}>{total.toLocaleString("en-US")}</span>}
        </div>
        <Link href="/today" className="flex-none text-[12.5px] font-medium" style={{ color: "var(--accent-blue)" }}>
          See all
        </Link>
      </div>
      {shown.length === 0 ? (
        <div className="flex flex-1 items-center justify-center py-8 text-center text-[13px]" style={{ color: "var(--ink-muted)" }}>
          You&apos;re all caught up.
        </div>
      ) : (
        <ul className="-mx-2 mt-2 flex min-w-0 flex-col">
          {shown.map((s) => (
            <Row key={s.key} step={s} />
          ))}
        </ul>
      )}
      {setup && (
        <div className="mt-auto pt-2">
          <div className="flex items-center justify-between gap-3 border-t pt-2.5 text-[12px] font-medium" style={{ borderColor: "var(--hairline-soft)" }}>
            <Link href="/dashboard?guide=open#setup" style={{ color: "var(--accent-blue)" }}>
              Setup guide
            </Link>
            {hideSetup && (
              <form action={hideSetup}>
                <button type="submit" style={{ color: "var(--ink-muted)" }}>
                  Hide setup
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
