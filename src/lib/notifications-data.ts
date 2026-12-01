import { prisma } from "@/lib/db";
import { auth } from "@/lib/auth";
import { isPhoneApp } from "@/lib/phone-app-server";

// The bell's list: the unread count and the latest ten. Read by the shell
// on the first paint (getUnreadNotifications, a server action) and by the
// bell's poll (GET /api/notifications), so both always agree.

export type NotificationItem = {
  id: string;
  type: string;
  title: string;
  body: string;
  linkUrl: string | null;
  readAt: string | null;
  createdAt: string;
};

export type UnreadNotifications = { unreadCount: number; items: NotificationItem[] };

// How many the bell lists.
export const NOTIFICATION_LIST_SIZE = 10;

// The iPhone app has no contracts, so no contract or review news either.
export function notificationsWhere(userId: string, phone: boolean) {
  return phone ? { userId, NOT: [{ type: { startsWith: "contract." } }, { type: { startsWith: "review." } }] } : { userId };
}

export async function loadNotifications(userId: string, phone: boolean): Promise<UnreadNotifications> {
  const mine = notificationsWhere(userId, phone);
  const [unreadCount, rows] = await Promise.all([
    prisma.notification.count({ where: { ...mine, readAt: null } }),
    prisma.notification.findMany({ where: mine, orderBy: { createdAt: "desc" }, take: NOTIFICATION_LIST_SIZE }),
  ]);
  return {
    unreadCount,
    items: rows.map((n) => ({
      id: n.id,
      type: n.type,
      title: n.title,
      body: n.body,
      linkUrl: n.linkUrl,
      readAt: n.readAt ? n.readAt.toISOString() : null,
      createdAt: n.createdAt.toISOString(),
    })),
  };
}

// The signed-in viewer's notifications, filtered for the iPhone app when
// that's where the request came from. null when nobody is signed in or the
// account is gone.
export async function loadViewerNotifications(): Promise<UnreadNotifications | null> {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) return null;
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (!user) return null;
  return loadNotifications(user.id, await isPhoneApp());
}
