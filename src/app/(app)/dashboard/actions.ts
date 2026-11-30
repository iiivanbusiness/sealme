"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { currentUserWithRole } from "@/lib/permissions";
import { requireWorkspaceId } from "@/lib/workspace";
import { cookieTimeZone } from "@/lib/viewer-time";
import { dashboardCalendar, type CalendarMonth } from "@/lib/dashboard-overview";

// Puts "Get started" away for the signed-in person.
export async function hideGetStarted(): Promise<void> {
  const user = await currentUserWithRole();
  await prisma.user.update({ where: { id: user.id }, data: { getStartedHiddenAt: new Date() } });
  revalidatePath("/dashboard");
}

// One month of the Dashboard's calendar (YYYY-MM), for the card's arrows:
// only the card changes, so the months go by without the whole Dashboard
// loading again. Anything that isn't a real month gives this month.
export async function loadCalendarMonth(month: string): Promise<CalendarMonth> {
  const [workspaceId, user, tz] = await Promise.all([requireWorkspaceId(), currentUserWithRole(), cookieTimeZone()]);
  return dashboardCalendar({ workspaceId, me: user, tz, now: new Date(), cal: typeof month === "string" ? month : undefined });
}
