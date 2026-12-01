"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { usePathname } from "next/navigation";
import type { ShellData } from "@/lib/shell-types";
import { DOCK_COOKIE } from "./dock-cookie";
import s from "./shell.module.css";

// The app frame: the root element (.sm-theme.sm-app) and what the rail, the
// dock, the top bar and the phone chrome share. The dock is open beside the
// content on a wide screen (the hide button folds it away, remembered in the
// sm-dock cookie so the server draws it right the first time); at 1100px
// and below it's an overlay, closed until asked for, and on a phone it's
// the drawer behind More.

const OVERLAY_QUERY = "(max-width: 1100px)";
// The dock's counts and recent leads are refetched on a page change, but
// not more than this often.
const SHELL_REFRESH_MS = 15_000;

type ShellContextValue = {
  data: ShellData | null;
  dockClosed: boolean;
  overlayOpen: boolean;
  // Shows the menu: unfolds the dock on a wide screen, opens the overlay or
  // drawer on a narrow one.
  openMenu: () => void;
  // The dock's hide button: folds it on a wide screen, closes the overlay.
  hideMenu: () => void;
  closeOverlay: (restoreFocus?: boolean) => void;
  focusSearch: () => void;
  searchInputRef: RefObject<HTMLInputElement | null>;
  dockRef: RefObject<HTMLElement | null>;
};

const ShellContext = createContext<ShellContextValue | null>(null);

export function useShell(): ShellContextValue {
  const ctx = useContext(ShellContext);
  if (!ctx) throw new Error("useShell outside ShellFrame");
  return ctx;
}

// For the pieces that also render outside the frame (tests): null there.
export function useShellData(): ShellData | null {
  return useContext(ShellContext)?.data ?? null;
}

// Whether the dock is folded away (false outside the frame), for things
// that line up with the content column and must move when it does.
export function useDockClosed(): boolean {
  return useContext(ShellContext)?.dockClosed ?? false;
}

function saveDockCookie(closed: boolean) {
  const secure = location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${DOCK_COOKIE}=${closed ? "closed" : "open"}; path=/; max-age=31536000; samesite=lax${secure}`;
}

const isOverlayWidth = () => window.matchMedia(OVERLAY_QUERY).matches;

export default function ShellFrame({ initialDockClosed, children }: { initialDockClosed: boolean; children: React.ReactNode }) {
  const pathname = usePathname();
  const [dockClosed, setDockClosed] = useState(initialDockClosed);
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [data, setData] = useState<ShellData | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const dockRef = useRef<HTMLElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const lastFetchRef = useRef(0);
  const fetchRef = useRef<AbortController | null>(null);

  // A new page closes the overlay (a link to the page you're already on is
  // handled by the dock itself).
  const [lastPathname, setLastPathname] = useState(pathname);
  if (pathname !== lastPathname) {
    setLastPathname(pathname);
    setOverlayOpen(false);
  }

  const loadShell = useCallback(() => {
    const now = Date.now();
    if (now - lastFetchRef.current < SHELL_REFRESH_MS) return;
    lastFetchRef.current = now;
    fetchRef.current?.abort();
    const ctrl = new AbortController();
    fetchRef.current = ctrl;
    fetch("/api/shell", { signal: ctrl.signal, cache: "no-store" })
      .then((res) => (res.ok ? (res.json() as Promise<ShellData>) : null))
      .then((next) => {
        if (next && !ctrl.signal.aborted) setData(next);
      })
      .catch(() => {
        // Offline or signed out: the menu keeps what it had, and the next
        // page change tries again.
        if (!ctrl.signal.aborted) lastFetchRef.current = 0;
      });
  }, []);

  useEffect(() => {
    loadShell();
  }, [pathname, loadShell]);

  useEffect(() => {
    window.addEventListener("focus", loadShell);
    return () => {
      window.removeEventListener("focus", loadShell);
      // Unmounting mid-fetch: the next mount starts over.
      fetchRef.current?.abort();
      lastFetchRef.current = 0;
    };
  }, [loadShell]);

  const closeOverlay = useCallback((restoreFocus = false) => {
    setOverlayOpen(false);
    const opener = openerRef.current;
    openerRef.current = null;
    if (restoreFocus && opener?.isConnected) requestAnimationFrame(() => opener.focus({ preventScroll: true }));
  }, []);

  const openMenu = useCallback(() => {
    if (isOverlayWidth()) {
      openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setOverlayOpen(true);
    } else {
      setDockClosed(false);
      saveDockCookie(false);
    }
  }, []);

  const hideMenu = useCallback(() => {
    if (isOverlayWidth()) {
      closeOverlay(true);
    } else {
      setDockClosed(true);
      saveDockCookie(true);
    }
  }, [closeOverlay]);

  const focusSearch = useCallback(() => {
    if (isOverlayWidth()) {
      if (!overlayOpen) {
        openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setOverlayOpen(true);
      }
    } else if (dockClosed) {
      setDockClosed(false);
      saveDockCookie(false);
    }
    // Once the dock is showing (its visibility flips at once on opening).
    requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    });
  }, [dockClosed, overlayOpen]);

  // Cmd+K (Ctrl+K) jumps to the search; Escape closes the overlay.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        focusSearch();
      } else if (e.key === "Escape" && overlayOpen && !e.defaultPrevented) {
        closeOverlay(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focusSearch, closeOverlay, overlayOpen]);

  // Widening the window past the overlay width puts the dock back in its
  // column, so an open overlay has nothing left to close.
  useEffect(() => {
    if (!overlayOpen) return;
    const mq = window.matchMedia(OVERLAY_QUERY);
    const onChange = () => {
      if (!mq.matches) setOverlayOpen(false);
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [overlayOpen]);

  // While the overlay or drawer is open the page under it stays put, and
  // focus moves into the menu.
  useEffect(() => {
    if (!overlayOpen) return;
    const body = document.body;
    const before = body.style.overflow;
    body.style.overflow = "hidden";
    dockRef.current?.focus({ preventScroll: true });
    return () => {
      body.style.overflow = before;
    };
  }, [overlayOpen]);

  const value = useMemo<ShellContextValue>(
    () => ({ data, dockClosed, overlayOpen, openMenu, hideMenu, closeOverlay, focusSearch, searchInputRef, dockRef }),
    [data, dockClosed, overlayOpen, openMenu, hideMenu, closeOverlay, focusSearch],
  );

  const className = ["sm-theme sm-app min-h-dvh", s.frame, dockClosed ? s.dockClosed : "", overlayOpen ? s.drawerOpen : ""].filter(Boolean).join(" ");

  return (
    <ShellContext.Provider value={value}>
      <div className={className} data-shell-root="">
        {children}
        <button type="button" className={s.scrim} aria-label="Close the menu" tabIndex={-1} onClick={() => closeOverlay(true)} />
      </div>
    </ShellContext.Provider>
  );
}
