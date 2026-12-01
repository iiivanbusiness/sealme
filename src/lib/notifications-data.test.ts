import { beforeEach, describe, expect, it, vi } from "vitest";

const { prisma, auth, isPhoneApp, scheduleWebhookRetries } = vi.hoisted(() => ({
  prisma: {
    user: { findUnique: vi.fn() },
    notification: { count: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
  },
  auth: vi.fn(),
  isPhoneApp: vi.fn(),
  scheduleWebhookRetries: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma }));
vi.mock("@/lib/auth", () => ({ auth }));
vi.mock("@/lib/phone-app-server", () => ({ isPhoneApp }));
vi.mock("@/lib/webhooks", () => ({ scheduleWebhookRetries }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { loadNotifications, loadViewerNotifications, notificationsWhere, NOTIFICATION_LIST_SIZE } from "./notifications-data";
import { GET } from "@/app/api/notifications/route";
import { getUnreadNotifications } from "@/app/(app)/notifications/actions";
import { fetchUnreadNotifications } from "@/components/shell/NotificationBell";

const PHONE_WHERE = { userId: "u1", NOT: [{ type: { startsWith: "contract." } }, { type: { startsWith: "review." } }] };

const row = {
  id: "n1",
  userId: "u1",
  type: "contract.signed",
  title: "Acme signed",
  body: "The contract is signed.",
  linkUrl: "/deals/d1",
  readAt: null,
  createdAt: new Date("2026-11-30T10:00:00Z"),
};
const item = {
  id: "n1",
  type: "contract.signed",
  title: "Acme signed",
  body: "The contract is signed.",
  linkUrl: "/deals/d1",
  readAt: null,
  createdAt: "2026-11-30T10:00:00.000Z",
};

function signedIn(phone = false) {
  auth.mockResolvedValue({ user: { email: "rep@example.com" } });
  prisma.user.findUnique.mockResolvedValue({ id: "u1" });
  isPhoneApp.mockResolvedValue(phone);
  prisma.notification.count.mockResolvedValue(3);
  prisma.notification.findMany.mockResolvedValue([row, { ...row, id: "n2", readAt: new Date("2026-11-30T11:00:00Z"), linkUrl: null }]);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("notificationsWhere", () => {
  it("keeps contract and review news out of the iPhone app only", () => {
    expect(notificationsWhere("u1", false)).toEqual({ userId: "u1" });
    expect(notificationsWhere("u1", true)).toEqual(PHONE_WHERE);
  });
});

describe("loadNotifications", () => {
  it("counts the unread and lists the latest ten, dates as ISO strings", async () => {
    signedIn();
    const data = await loadNotifications("u1", false);
    expect(prisma.notification.count).toHaveBeenCalledWith({ where: { userId: "u1", readAt: null } });
    expect(prisma.notification.findMany).toHaveBeenCalledWith({ where: { userId: "u1" }, orderBy: { createdAt: "desc" }, take: NOTIFICATION_LIST_SIZE });
    expect(NOTIFICATION_LIST_SIZE).toBe(10);
    expect(data).toEqual({ unreadCount: 3, items: [item, { ...item, id: "n2", readAt: "2026-11-30T11:00:00.000Z", linkUrl: null }] });
  });

  it("filters both the count and the list on the iPhone app", async () => {
    signedIn(true);
    await loadNotifications("u1", true);
    expect(prisma.notification.count).toHaveBeenCalledWith({ where: { ...PHONE_WHERE, readAt: null } });
    expect(prisma.notification.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: PHONE_WHERE }));
  });
});

describe("loadViewerNotifications", () => {
  it("is null when nobody is signed in or the account is gone", async () => {
    auth.mockResolvedValue(null);
    expect(await loadViewerNotifications()).toBeNull();
    expect(prisma.user.findUnique).not.toHaveBeenCalled();

    auth.mockResolvedValue({ user: { email: "gone@example.com" } });
    prisma.user.findUnique.mockResolvedValue(null);
    expect(await loadViewerNotifications()).toBeNull();
    expect(prisma.notification.findMany).not.toHaveBeenCalled();
  });

  it("reads the signed-in viewer's list with the iPhone app's filter when asked from there", async () => {
    signedIn(true);
    const data = await loadViewerNotifications();
    expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { email: "rep@example.com" }, select: { id: true } });
    expect(prisma.notification.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: PHONE_WHERE }));
    expect(data?.unreadCount).toBe(3);
  });
});

describe("GET /api/notifications", () => {
  it("answers 401, never cached, when nobody is signed in", async () => {
    auth.mockResolvedValue(null);
    const res = await GET();
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(scheduleWebhookRetries).not.toHaveBeenCalled();
  });

  it("returns the same list as the shell's first paint, never cached, and ticks the webhook retries", async () => {
    signedIn();
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    signedIn();
    expect(body).toEqual(await getUnreadNotifications());
    expect(body.items[0]).toEqual(item);
    expect(scheduleWebhookRetries).toHaveBeenCalled();
  });

  it("answers 500, never cached, when the database fails", async () => {
    signedIn();
    prisma.notification.count.mockRejectedValue(new Error("db down"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await GET();
    expect(res.status).toBe(500);
    expect(res.headers.get("cache-control")).toBe("no-store");
    spy.mockRestore();
  });
});

describe("getUnreadNotifications (server action)", () => {
  it("still gives the shell an empty list when signed out, and ticks the webhook retries", async () => {
    auth.mockResolvedValue(null);
    expect(await getUnreadNotifications()).toEqual({ unreadCount: 0, items: [] });
    expect(scheduleWebhookRetries).toHaveBeenCalledTimes(1);
  });

  it("returns the viewer's list", async () => {
    signedIn();
    const data = await getUnreadNotifications();
    expect(data.unreadCount).toBe(3);
    expect(data.items).toHaveLength(2);
  });
});

describe("fetchUnreadNotifications (the bell's poll)", () => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  it("GETs /api/notifications, uncached, with the poll's signal", async () => {
    const fetchImpl = vi.fn(async () => json({ unreadCount: 2, items: [item] }));
    const controller = new AbortController();
    expect(await fetchUnreadNotifications(controller.signal, fetchImpl as unknown as typeof fetch)).toEqual({ unreadCount: 2, items: [item] });
    expect(fetchImpl).toHaveBeenCalledWith("/api/notifications", { signal: controller.signal, cache: "no-store" });
  });

  it("is null for a 401, a server error, or anything that isn't the list", async () => {
    const signal = new AbortController().signal;
    const answer = (res: Response) => fetchUnreadNotifications(signal, (async () => res) as unknown as typeof fetch);
    expect(await answer(json({ error: "Not signed in" }, 401))).toBeNull();
    expect(await answer(json({ error: "Couldn't load notifications" }, 500))).toBeNull();
    // Signed out, the proxy sends the request on to the sign-in page.
    expect(await answer(new Response("<html></html>", { status: 200, headers: { "Content-Type": "text/html" } }))).toBeNull();
    expect(await answer(json({ unreadCount: "3" }))).toBeNull();
    expect(await answer(json(null))).toBeNull();
  });

  it("is null when the poll was called off or the network failed", async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchImpl = vi.fn(async () => {
      throw new DOMException("The operation was aborted.", "AbortError");
    });
    expect(await fetchUnreadNotifications(controller.signal, fetchImpl as unknown as typeof fetch)).toBeNull();
  });
});
