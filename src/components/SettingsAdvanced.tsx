"use client";

import { useEffect, useRef, type ReactNode } from "react";

// The section a /settings#id link points at, when it sits inside Advanced
// (or is Advanced itself). Anything else on the page is left to the browser.
export function hashTargetInside<T>(
  details: { contains(node: T | null): boolean } | null,
  hash: string,
  byId: (id: string) => T | null,
): T | null {
  let id = "";
  try {
    id = decodeURIComponent(hash.replace(/^#/, ""));
  } catch {
    return null;
  }
  const target = id ? byId(id) : null;
  return details && target && details.contains(target) ? target : null;
}

// Settings > Advanced: one closed section at the bottom of Settings with the
// enterprise settings most workspaces never touch, so the everyday ones come
// first. A native details/summary, so it opens with a tap, Enter or Space and
// screen readers announce it as expanded or collapsed. Left uncontrolled:
// saving something inside re-renders the page and it stays as the person
// left it.
export default function SettingsAdvanced({ defaultOpen, hint, children }: { defaultOpen: boolean; hint: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);

  // A link straight to a section inside (/settings#slack) opens Advanced and
  // scrolls there. The browser's own jump went nowhere while it was closed.
  useEffect(() => {
    function openForHash() {
      const details = ref.current;
      const target = hashTargetInside<HTMLElement>(details, window.location.hash, (id) => document.getElementById(id));
      if (!details || !target) return;
      details.open = true;
      requestAnimationFrame(() => target.scrollIntoView({ block: "start" }));
    }
    openForHash();
    window.addEventListener("hashchange", openForHash);
    return () => window.removeEventListener("hashchange", openForHash);
  }, []);

  return (
    <details ref={ref} id="advanced" open={defaultOpen || undefined} className="group max-w-[600px] scroll-mt-24">
      <summary className="glass-card glass-card-solid card-hover mb-4 block cursor-pointer list-none select-none px-[22px] py-4 [&::-webkit-details-marker]:hidden">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[15px] font-medium">Advanced</h2>
            {hint && (
              <div className="mt-0.5 text-[12px]" style={{ color: "var(--ink-muted)" }}>
                {hint}
              </div>
            )}
          </div>
          <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden className="flex-none transition-transform group-open:rotate-90" style={{ color: "var(--ink-muted)" }}>
            <path d="M4 2.5 7.5 6 4 9.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
      </summary>
      {children}
    </details>
  );
}
