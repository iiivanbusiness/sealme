"use client";

import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useVisibleInterval } from "@/lib/use-visible-interval";
import { markNotificationRead, markAllNotificationsRead } from "@/app/(app)/notifications/actions";
import type { NotificationItem, UnreadNotifications } from "@/lib/notifications-data";
import { Icon } from "./icons";
import s from "./bar.module.css";

// One poller for the whole shell: the bell sits in the rail on a computer
// and in the header on a phone, and both read this. The server's first
// count is right on the first paint; the poll keeps the badge fresh while
// someone stays on one page, since nothing pushes news to the client.
// The poll is a GET (/api/notifications), not a server action: actions run
// one at a time per client and would make the rep's clicks wait behind it.

// One poll of the bell's list. null when the answer isn't one: signed out
// (a 401, or the sign-in page after a redirect), a server error, or the
// poll was called off.
export async function fetchUnreadNotifications(signal: AbortSignal, fetchImpl: typeof fetch = fetch): Promise<UnreadNotifications | null> {
  try {
    const res = await fetchImpl("/api/notifications", { signal, cache: "no-store" });
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("application/json")) return null;
    const data = (await res.json()) as Partial<UnreadNotifications> | null;
    return data && typeof data.unreadCount === "number" && Array.isArray(data.items) ? { unreadCount: data.unreadCount, items: data.items } : null;
  } catch {
    return null;
  }
}

type NotificationsValue = {
  unreadCount: number;
  items: NotificationItem[];
  open: (item: NotificationItem) => void;
  markAllRead: () => Promise<void>;
};

const NotificationsContext = createContext<NotificationsValue | null>(null);

export function NotificationsProvider({ initialUnreadCount, initialItems, children }: { initialUnreadCount: number; initialItems: NotificationItem[]; children: React.ReactNode }) {
  const router = useRouter();
  const [unreadCount, setUnreadCount] = useState(initialUnreadCount);
  const [items, setItems] = useState(initialItems);

  // The poll in flight, so a newer one (or a click that marks something
  // read) can call it off before its older answer lands.
  const pollRef = useRef<AbortController | null>(null);
  // Marks being saved right now: a poll started meanwhile could read the
  // database before the write and bring the dot back, so it waits a turn.
  const savingRef = useRef(0);

  useVisibleInterval(() => {
    if (savingRef.current > 0) return;
    pollRef.current?.abort();
    const controller = new AbortController();
    pollRef.current = controller;
    void fetchUnreadNotifications(controller.signal).then((next) => {
      // Best effort: a failed poll leaves the last count up.
      if (!next || controller.signal.aborted) return;
      setUnreadCount(next.unreadCount);
      setItems(next.items);
    });
  }, 30000);

  useEffect(() => () => pollRef.current?.abort(), []);

  function open(item: NotificationItem) {
    if (!item.readAt) {
      pollRef.current?.abort();
      const now = new Date().toISOString();
      setItems((prev) => prev.map((n) => (n.id === item.id ? { ...n, readAt: now } : n)));
      setUnreadCount((c) => Math.max(0, c - 1));
      // Saved in the background: the bell already shows it read, and the
      // click shouldn't wait on the save before going where it points.
      savingRef.current++;
      void markNotificationRead(item.id)
        .catch(() => {})
        .finally(() => {
          savingRef.current--;
        });
    }
    if (item.linkUrl) router.push(item.linkUrl);
  }

  async function markAllRead() {
    pollRef.current?.abort();
    const now = new Date().toISOString();
    setItems((prev) => prev.map((n) => ({ ...n, readAt: n.readAt ?? now })));
    setUnreadCount(0);
    savingRef.current++;
    try {
      await markAllNotificationsRead().catch(() => {});
    } finally {
      savingRef.current--;
    }
  }

  return <NotificationsContext.Provider value={{ unreadCount, items, open, markAllRead }}>{children}</NotificationsContext.Provider>;
}

export function timeAgo(iso: string, now: number): string {
  const seconds = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export function badgeText(count: number): string {
  return count > 9 ? "9+" : String(count);
}

// variant "rail": an icon in the left rail with its tooltip, the list opens
// to the right of the rail. "header": the phone header's icon button, the
// list drops under the header across the screen.
// buttonClassName: the look of the icon itself (the rail's or the header's).
export default function NotificationBell({ variant, buttonClassName }: { variant: "rail" | "header"; buttonClassName: string }) {
  const ctx = useContext(NotificationsContext);
  const unreadCount = ctx?.unreadCount ?? 0;
  const items = ctx?.items ?? [];
  const [open, setOpen] = useState(false);
  // When the list was opened: the "5m ago" times are counted from it.
  const [openedAt, setOpenedAt] = useState(0);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    function onPointer(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
        buttonRef.current?.focus();
      }
    }
    // The rail's list is placed for the window it opened in.
    const onResize = () => setOpen(false);
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  function toggle() {
    if (open) {
      setOpen(false);
      return;
    }
    if (variant === "rail" && buttonRef.current) {
      // Beside the rail, as high as the bell, but never off the bottom.
      const rect = buttonRef.current.getBoundingClientRect();
      const height = Math.min(440, window.innerHeight - 24);
      setPos({ left: rect.right + 14, top: Math.max(12, Math.min(rect.top - 8, window.innerHeight - height - 12)) });
    }
    setOpenedAt(Date.now());
    setOpen(true);
  }

  const label = unreadCount > 0 ? `Notifications, ${unreadCount} unread` : "Notifications";

  return (
    <div ref={wrapRef} className={variant === "rail" ? s.bellWrapRail : s.bellWrapHeader}>
      <button
        ref={buttonRef}
        type="button"
        className={buttonClassName}
        onClick={toggle}
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        data-tip={variant === "rail" ? "Notifications" : undefined}
      >
        <Icon name="bell" size={20} />
        {unreadCount > 0 && (
          <span className={variant === "rail" ? s.badge : `${s.badge} ${s.badgeOnCanvas}`} aria-hidden="true">
            {badgeText(unreadCount)}
          </span>
        )}
      </button>

      {open && (
        <div
          id={panelId}
          role="region"
          aria-label="Notifications"
          className={variant === "rail" ? `${s.notePanel} ${s.notePanelRail}` : `${s.notePanel} ${s.notePanelHeader}`}
          style={variant === "rail" && pos ? { top: pos.top, left: pos.left } : undefined}
        >
          <div className={s.noteHead}>
            <span className={s.noteTitle}>Notifications</span>
            {unreadCount > 0 && (
              <button type="button" className={s.noteMarkAll} onClick={() => ctx?.markAllRead()}>
                Mark all read
              </button>
            )}
          </div>
          <div className={s.noteList}>
            {items.length === 0 ? (
              <div className={s.noteEmpty}>Nothing yet.</div>
            ) : (
              items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={item.readAt ? s.noteItem : `${s.noteItem} ${s.noteUnread}`}
                  onClick={() => {
                    setOpen(false);
                    ctx?.open(item);
                  }}
                >
                  <span className={s.noteItemTitle}>
                    {!item.readAt && <span className={s.noteDot} aria-hidden="true" />}
                    <span className={s.noteTruncate}>{item.title}</span>
                    {!item.readAt && <span className="sr-only">, unread</span>}
                  </span>
                  {item.body && <span className={s.noteBody}>{item.body}</span>}
                  <span className={s.noteTime}>{timeAgo(item.createdAt, openedAt)}</span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
