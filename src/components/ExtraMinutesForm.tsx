"use client";

import { useState } from "react";
import SubmitButton from "@/components/SubmitButton";
import { EXTRA_MINUTES, EXTRA_MINUTE_USD, extraMinutesPrice, formatPrice } from "@/lib/plans";

// Settings > Plan: extra minutes for this month, with the price as it's
// typed. Sends a request like the plan cards do (requestPlanChange).
export default function ExtraMinutesForm({ action }: { action: (formData: FormData) => Promise<void> }) {
  const [minutes, setMinutes] = useState(String(EXTRA_MINUTES.default));
  const whole = Math.max(0, Math.floor(Number(minutes)) || 0);

  return (
    <form action={action} className="flex flex-col gap-3 rounded-[14px] p-4" style={{ border: "1px solid var(--hairline)", background: "var(--surface-1)" }}>
      <input type="hidden" name="kind" value="minutes" />
      <div>
        <div className="text-[13.5px] font-medium">Extra minutes</div>
        <div className="mt-0.5 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
          Added to this month, any time. {formatPrice(EXTRA_MINUTE_USD)} per minute.
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
        <label className="flex items-center gap-2 text-[13px]">
          <input
            name="minutes"
            type="number"
            inputMode="numeric"
            required
            min={EXTRA_MINUTES.min}
            max={EXTRA_MINUTES.max}
            step={EXTRA_MINUTES.step}
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
            className="input"
            style={{ width: 110, fontSize: 13, padding: "7px 10px" }}
          />
          minutes
        </label>
        <span className="font-mono-tab text-[13.5px] font-medium" aria-live="polite">
          {formatPrice(extraMinutesPrice(whole))}
        </span>
        <SubmitButton className="btn btn-primary btn-sm sm:ml-auto" pendingText="Sending…">
          Request minutes
        </SubmitButton>
      </div>
    </form>
  );
}
