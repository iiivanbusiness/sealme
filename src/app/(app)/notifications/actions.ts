"use server";

import { prisma } from "@/lib/db";
import { auth } from "@/lib/auth";
import { scheduleWebhookRetries } from "@/lib/webhooks";
import { loadViewerNotifications, type NotificationItem as Item, type UnreadNotifications } from "@/lib/notifications-data";

export type NotificationItem = Item;

// The shell's first paint (AppShell, a server component) reads this. The
// bell's poll uses GET /api/notifications instead, which reads the same
// loader: server actions run one at a time per client, so a poll here
// would hold up whatever the rep just clicked.
export async function getUnreadNotifications(): Promise<UnreadNotifications> {
  // Like the poll, a clock for webhook retries (the cron runs once a day).
  scheduleWebhookRetries();
  return (await loadViewerNotifications()) ?? { unreadCount: 0, items: [] };
}

// Scoped to `userId: currentUser.id` so a viewer can only ever mark their
// own notifications read, never someone else's by guessing an id.
// No revalidatePath: only the bell shows notifications, and it already
// updates itself (and polls). Revalidating made Next render the current
// page and the app frame again in the same request, so a click on a
// notification waited on that before it could even start to navigate.
export async function markNotificationRead(id: string) {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) return;
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (!user) return;
  await prisma.notification.updateMany({ where: { id, userId: user.id }, data: { readAt: new Date() } });
}

export async function markAllNotificationsRead() {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) return;
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (!user) return;
  await prisma.notification.updateMany({ where: { userId: user.id, readAt: null }, data: { readAt: new Date() } });
}
