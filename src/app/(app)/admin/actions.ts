"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireAdmin } from "@/lib/admin";
import { logAudit } from "@/lib/audit";
import { PLAN_KEYS, type PlanKey } from "@/lib/plans";

const MAX_MINUTES = 10_000_000;

// The renewals cron runs once a day at 09:00 UTC (vercel.json) and zeroes
// last month's added minutes as its first step, before the slower work, and
// a cron on Vercel's Hobby plan can run any time in its hour. So on the 1st,
// until 10:00 UTC, the reset may still be ahead and would wipe minutes added
// now. From 10:00 on it has run.
const RESET_DONE_BY_UTC_HOUR = 10;
function monthlyResetAhead(now: Date): boolean {
  return now.getUTCDate() === 1 && now.getUTCHours() < RESET_DONE_BY_UTC_HOUR;
}

// A whole number of minutes from min up, or null for anything else. Blank
// reads as 0.
function minutesField(value: FormDataEntryValue | null, min: number): number | null {
  const raw = String(value ?? "").trim();
  const n = raw === "" ? 0 : /^\d+$/.test(raw) ? Number(raw) : NaN;
  return Number.isInteger(n) && n >= min && n <= MAX_MINUTES ? n : null;
}

// Turning on what a workspace asked for on Settings > Plan (or any change
// the admin wants): the plan, a Custom plan's monthly minutes, and minutes
// added to this month only (bonusMinutes, zeroed on the 1st). Invoicing
// happens outside SealMe for now. note is the request's note the form was
// filled from (bound on /admin).
export async function applyPlanChange(workspaceId: string, requestId: string | null, note: string | null, formData: FormData) {
  const session = await requireAdmin();

  const plan = String(formData.get("plan") ?? "").trim();
  if (!PLAN_KEYS.includes(plan as PlanKey)) throw new Error("Pick Free, Starter, Pro or Custom");
  const customMinutes = plan === "Custom" ? minutesField(formData.get("customMinutes"), 1) : undefined;
  if (customMinutes === null) throw new Error("A Custom plan needs its minutes per month, a whole number of at least 1");
  const addedMinutes = minutesField(formData.get("addMinutes"), 0);
  if (addedMinutes === null) throw new Error("Minutes to add must be a whole number, 0 for none");
  if (addedMinutes > 0 && monthlyResetAhead(new Date())) {
    throw new Error("Last month's added minutes are zeroed at 09:00 UTC on the 1st. Add minutes after 10:00 UTC, or the reset wipes them");
  }

  const applied = await prisma.$transaction(async (tx) => {
    // The request is claimed first: a second click, a form sent again or a
    // second tab finds it resolved and changes nothing, instead of adding
    // the same minutes twice. Only with the note the form was filled from:
    // if the workspace asked for something else after /admin showed it,
    // nothing is applied and the page shows the newer request.
    if (requestId) {
      const { count } = await tx.upgradeRequest.updateMany({
        where: { id: requestId, workspaceId, status: "pending", note },
        data: { status: "resolved", resolvedAt: new Date() },
      });
      if (count !== 1) return false;
    }
    await tx.workspace.update({
      where: { id: workspaceId },
      data: {
        plan,
        ...(customMinutes !== undefined ? { customMinutes } : {}),
        ...(addedMinutes > 0 ? { bonusMinutes: { increment: addedMinutes } } : {}),
      },
    });
    return true;
  });
  if (applied) {
    await logAudit({
      workspaceId,
      actorEmail: session.user?.email,
      action: "admin.plan_changed",
      metadata: { plan, ...(customMinutes !== undefined ? { customMinutes } : {}), addedMinutes, ...(requestId ? { requestId } : {}) },
    });
  }

  revalidatePath("/admin");
  revalidatePath("/settings");
}

// Like Apply, only the request with the note the card showed: asking again
// goes into the same pending request, so a Dismiss from a card shown before
// that would drop what the admin never saw. Then nothing is dismissed and
// the page shows the newer request.
export async function dismissUpgradeRequest(requestId: string, note: string | null) {
  await requireAdmin();
  await prisma.upgradeRequest.updateMany({
    where: { id: requestId, status: "pending", note },
    data: { status: "resolved", resolvedAt: new Date() },
  });
  revalidatePath("/admin");
}
