"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState, useTransition, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type { NextStep, NextStepGroup } from "@/lib/dashboard-overview";
import SendReminderButton from "@/components/dashboard/SendReminderButton";
import { useDockClosed } from "@/components/shell/ShellFrame";
import { setTasksDone } from "@/app/(app)/leads/task-actions";
import { Icon } from "./icons";
import t from "./steps.module.css";
import ui from "./ui.module.css";

// How many steps the Dashboard lists for a tab; See all opens the rest.
const SHOWN = 8;
const TOAST_MS = 2600;
// The dock slides in or out over .38s (shell.module.css); a little more.
const DOCK_SLIDE_MS = 450;
// The selection bar is at most this wide, centered over the card.
const BAR_MAX = 780;
// The help button (48px) sits 20px in from the right edge on a phone and
// 24px from a tablet up: what the floaters keep clear of, with 8px of air.
const HELP_ROOM = 80;

type Tab = "all" | NextStepGroup;
const TABS: { id: Tab; label: string }[] = [
  { id: "all", label: "All" },
  { id: "late", label: "Late" },
  { id: "papers", label: "Proposals and contracts" },
  { id: "calls", label: "Calls to check" },
];

// The iPhone app has no proposals or contracts (phone-app.ts), so no tab
// for them there.
export function tabsFor(phone: boolean): { id: Tab; label: string }[] {
  return phone ? TABS.filter((x) => x.id !== "papers") : TABS;
}

// Where an arrow key (or Home, End) moves along the tabs, round the ends;
// null for any other key.
export function moveTab(at: number, key: string, count: number): number | null {
  const moves: Record<string, number> = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: count - 1 };
  return key in moves ? (moves[key] + count) % count : null;
}

// How much room the floaters keep on their right so the bar and the toast
// end before the help button in the bottom right corner. They're centered
// over the card (the bar at most 780px wide), so on a wide screen they're
// clear as they are; where the bar fills the space it ends where the space
// does, and in between moving its middle a little to the left is enough.
export function helpButtonRoom(left: number, width: number, viewport: number): number {
  const limit = viewport - HELP_ROOM;
  if (left + width / 2 + Math.min(BAR_MAX, width) / 2 <= limit) return 0;
  const room = left + BAR_MAX >= limit ? left + width - limit : width - 2 * (limit - left - BAR_MAX / 2);
  return Math.max(0, Math.ceil(room));
}
const DUE_CHIP = { urgent: ui.chipUrgent, due: ui.chipDue, quiet: ui.chipQuiet } as const;

const n = (v: number) => v.toLocaleString("en-US");

// The icon's color: red for what's urgent, violet for papers and setup,
// teal for calls to check, amber for what's due, plain for the rest.
function iconTone(step: NextStep): string {
  if (step.tone === "urgent") return t.tUrgent;
  if (step.tone === "setup" || step.icon === "send" || step.icon === "doc" || step.icon === "gear") return t.tViolet;
  if (step.icon === "wave") return t.tTeal;
  if (step.tone === "due") return t.tDue;
  return "";
}

type Toast = { text: string; error: boolean };

// One step as a table row: a tick (to-dos only, the one kind that can be
// marked done from here), what to do, who it's about, when it's due, and
// the button that does it. A proposal reminder goes out right here.
function Row({ step, checked, done, onToggle }: { step: NextStep; checked: boolean; done: boolean; onToggle: (id: string) => void }) {
  const cls = `${t.row}${checked ? ` ${t.isSel}` : ""}${done ? ` ${t.isDone}` : ""}`;
  return (
    <div className={cls} role="row" data-step={step.key}>
      <span className={t.check} role="cell">
        {step.taskId && (
          <input
            type="checkbox"
            className={t.cbx}
            checked={checked}
            disabled={done}
            onChange={() => onToggle(step.taskId as string)}
            aria-label={`Select: ${step.title}`}
          />
        )}
      </span>
      <span className={t.step} role="cell">
        <span className={`${t.ico} ${iconTone(step)}`}>
          <Icon name={step.icon} />
        </span>
        <span className={t.text}>
          <span className={t.title} title={step.title}>
            {step.tone === "urgent" && <span className="sr-only">Urgent: </span>}
            {step.title}
          </span>
          {step.detail && (
            <span className={t.detail} title={step.detail}>
              {step.detail}
            </span>
          )}
        </span>
      </span>
      <span className={t.lead} role="cell">
        {step.lead && (
          <>
            <span className={`${ui.av} ${ui.avXs}`} style={{ background: step.lead.color }} aria-hidden>
              {step.lead.initials}
            </span>
            {step.lead.href ? (
              <Link href={step.lead.href} className={t.leadName} title={step.lead.name}>
                {step.lead.name}
              </Link>
            ) : (
              <span className={t.leadName} title={step.lead.name}>
                {step.lead.name}
              </span>
            )}
          </>
        )}
      </span>
      <span className={t.due} role="cell">
        {step.due && <span className={`${ui.chip} ${DUE_CHIP[step.due.tone]}`}>{step.due.label}</span>}
      </span>
      <span className={t.act} role="cell">
        {step.remind ? (
          <SendReminderButton
            compact
            dealId={step.remind.dealId}
            contractId={step.remind.contractId}
            to={step.remind.to}
            buttonClassName={`${ui.btn} ${ui.btnXs} ${ui.btnSoft} ${t.actBtn}`}
            errorClassName={t.remindError}
          />
        ) : (
          <Link href={step.href} className={`${ui.btn} ${ui.btnXs} ${ui.btnSoft} ${t.actBtn}`} title={step.action}>
            <span>{step.action}</span>
          </Link>
        )}
      </span>
    </div>
  );
}

// Next steps on the Dashboard: the few things worth doing first, ranked by
// the server, with tabs for what's late, the papers (not in the iPhone
// app, which has none) and the calls to check. To-dos can be ticked and
// marked done together from the bar that floats up; everything else opens
// where it's done. The full list is on Next steps (/today). Setup guide
// steps come up here until they're done; when they show, the guide is a
// tap away, and hideSetup puts it (and them) away for good.
export default function NextSteps({
  rows,
  total,
  counts,
  hideSetup,
  phone = false,
}: {
  rows: NextStep[];
  total: number;
  counts: { late: number; papers: number; calls: number };
  hideSetup?: () => Promise<void>;
  phone?: boolean;
}) {
  const router = useRouter();
  const dockClosed = useDockClosed();
  const tabs = tabsFor(phone);
  const [tab, setTab] = useState<Tab>("all");
  const [sel, setSel] = useState<string[]>([]);
  // To-dos being marked done, struck through and faded until the page
  // sends the list again without them (a new rows array starts clean, so
  // one the server didn't move comes back as it was).
  const [marked, setMarked] = useState<{ ids: string[]; over: NextStep[] }>({ ids: [], over: rows });
  const [toast, setToast] = useState<Toast | null>(null);
  const [pending, startTransition] = useTransition();
  const [box, setBox] = useState<{ left: number; width: number; room: number } | null>(null);
  const cardRef = useRef<HTMLElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");

  const countOf = (id: Tab) => (id === "all" ? total : counts[id]);
  const visible = rows.filter((r) => tab === "all" || r.group === tab);
  const shown = visible.slice(0, SHOWN);
  const doneSet = new Set(marked.over === rows ? marked.ids : []);
  // Only to-dos still on the list stay picked (after a refresh the ones
  // marked done are gone).
  const picked = rows.filter((r) => r.taskId && sel.includes(r.taskId) && !doneSet.has(r.taskId));
  const pickedIds = new Set(picked.map((r) => r.taskId as string));
  const tickable = shown.filter((r) => r.taskId && !doneSet.has(r.taskId));
  const allTicked = tickable.length > 0 && tickable.every((r) => pickedIds.has(r.taskId as string));
  const someTicked = tickable.some((r) => pickedIds.has(r.taskId as string));
  const setup = shown.some((s) => s.tone === "setup");
  const floating = picked.length > 0 || toast !== null;

  // The bar floats over the card's own column: where the card sits, and
  // how wide, from the browser (the side menus can open and close). On the
  // website the help button sits in the bottom right corner, so the bar
  // keeps clear of it (the iPhone app has no help button).
  const measure = useCallback(() => {
    const el = cardRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    // The page's width without its scrollbar, which the button sits inside.
    const room = phone ? 0 : helpButtonRoom(r.left, r.width, document.documentElement.clientWidth);
    setBox((b) => (b && b.left === r.left && b.width === r.width && b.room === room ? b : { left: r.left, width: r.width, room }));
  }, [phone]);

  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [measure]);

  // Folding the dock away or bringing it back moves the card, and on a
  // wide screen without resizing it (nothing above sees that): follow it
  // frame by frame until the dock's slide is over. The same when the bar
  // comes up, in case the card moved some other quiet way.
  useEffect(() => {
    const until = performance.now() + DOCK_SLIDE_MS;
    let raf = requestAnimationFrame(function follow(at) {
      measure();
      if (at < until) raf = requestAnimationFrame(follow);
    });
    return () => cancelAnimationFrame(raf);
  }, [dockClosed, floating, measure]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  function toggle(id: string) {
    setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  }

  function toggleAll() {
    const ids = tickable.map((r) => r.taskId as string);
    setSel((s) => (allTicked ? s.filter((x) => !ids.includes(x)) : [...new Set([...s, ...ids])]));
  }

  // The bar goes away with the selection: focus goes back to the card's
  // title instead of being lost with it.
  function clearSel() {
    setSel([]);
    titleRef.current?.focus();
  }

  // Struck through at once; the server's answer then takes them off the
  // list (the action refreshes the Dashboard). If it couldn't, they come
  // back ticked, to try again.
  function markDone() {
    const ids = picked.map((r) => r.taskId as string);
    if (ids.length === 0) return;
    const over = rows;
    setMarked({ ids: [...doneSet, ...ids], over });
    clearSel();
    const undo = (text: string) => {
      setMarked((m) => ({ ids: m.ids.filter((x) => !ids.includes(x)), over: m.over }));
      setSel(ids);
      setToast({ text, error: true });
    };
    startTransition(async () => {
      try {
        const result = await setTasksDone(ids);
        if (result.done > 0) {
          setToast({ text: result.done === 1 ? "Marked done" : `${n(result.done)} steps marked done`, error: false });
          router.refresh();
        } else {
          undo(ids.length === 1 ? "Couldn't mark that done" : "Couldn't mark those done");
        }
      } catch {
        undo("Couldn't mark them done. Try again in a minute");
      }
    });
  }

  // Arrow keys move along the tabs shown (one Tab stop for them all).
  function onTabKey(e: KeyboardEvent<HTMLDivElement>) {
    const next = moveTab(tabs.findIndex((x) => x.id === tab), e.key, tabs.length);
    if (next === null) return;
    e.preventDefault();
    setTab(tabs[next].id);
    tabRefs.current[next]?.focus();
  }

  const one = picked.length === 1 ? picked[0] : null;
  const first = picked[0] ?? null;
  const tabCount = Math.max(countOf(tab), visible.length);
  // Into the shell's root, so the bar takes the app's violet theme.
  const host = floating && typeof document !== "undefined" ? (document.querySelector("[data-shell-root]") ?? document.body) : null;
  const place = box ? { left: box.left, width: box.width, right: "auto", paddingRight: box.room } : undefined;

  const floaters = (
    <div className={t.floaters} style={place}>
      {toast && (
        <div className={`${t.toast}${toast.error ? ` ${t.toastError}` : ""}`} aria-hidden>
          <Icon name={toast.error ? "warn" : "check"} size={17} stroke={2} />
          {toast.text}
        </div>
      )}
      {first && (
        <div className={t.selbar} role="region" aria-label="Selected steps" onKeyDown={(e) => e.key === "Escape" && clearSel()}>
          <div className={t.selbarInner}>
            <span className={t.selbarIcon}>
              <Icon name={one ? one.icon : "check"} />
            </span>
            <span className={t.selbarText}>
              <b>{one ? one.title : `${n(picked.length)} steps selected`}</b>
              <span className={t.selbarMeta}>
                {one ? (
                  <>
                    {[one.lead?.name, one.due ? `Due ${one.due.label}` : null].filter(Boolean).join(" · ") || one.detail}
                    {one.group === "late" && (
                      <>
                        <i aria-hidden />
                        <span className={t.selbarLate}>Late</span>
                      </>
                    )}
                  </>
                ) : (
                  "Mark them done together, or clear the selection"
                )}
              </span>
            </span>
            <span className={t.selbarActions}>
              <Link href={first.href} className={`${ui.btn} ${ui.btnSm} ${ui.btnLight}`}>
                <span className={t.selbarLabel}>{one ? one.action : "Open the first"}</span>
              </Link>
              <button type="button" className={`${ui.btn} ${ui.btnSm} ${ui.btnPrimary}`} onClick={markDone} disabled={pending}>
                <Icon name="check" size={16} stroke={2} />
                <span className={t.selbarLabel}>{pending ? "Marking…" : "Mark done"}</span>
              </button>
            </span>
            {/* After the buttons, and on a narrow bar up in the corner. */}
            <button type="button" className={`${ui.iconBtn} ${t.selbarX}`} aria-label="Clear the selection" onClick={clearSel}>
              <Icon name="x" size={16} stroke={1.8} />
            </button>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <>
      <section ref={cardRef} className={`scroll-mt-4 ${ui.card} ${t.card}`} id="next-steps" aria-labelledby="next-steps-title">
        <div className={t.head}>
          <div className={t.titleRow}>
            <h2 ref={titleRef} id="next-steps-title" className={ui.cardTitle} tabIndex={-1}>
              Next steps
            </h2>
            {total > 0 && <span className={`${ui.count} ${ui.countViolet}`}>{n(total)}</span>}
          </div>
          <div className={t.tabs} role="tablist" aria-label="Filter the next steps" onKeyDown={onTabKey}>
            {tabs.map((x, i) => {
              const on = tab === x.id;
              return (
                <button
                  key={x.id}
                  ref={(el) => {
                    tabRefs.current[i] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`${uid}-tab-${x.id}`}
                  aria-selected={on}
                  aria-controls={`${uid}-panel`}
                  tabIndex={on ? 0 : -1}
                  className={t.tab}
                  onClick={() => setTab(x.id)}
                  data-tab={x.id}
                >
                  {on && <Icon name="check" size={15} stroke={2.1} />}
                  {x.label}
                  <span className={t.tabN}>{n(countOf(x.id))}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Always in the page, so what the toast says is read out. */}
        <div className="sr-only" role="status">
          {toast?.text ?? ""}
        </div>

        <div className={t.table} id={`${uid}-panel`} role="tabpanel" aria-labelledby={`${uid}-tab-${tab}`}>
          {shown.length === 0 ? (
            <div className={t.empty}>Nothing left here. You&apos;re all caught up.</div>
          ) : (
            <div role="table" aria-label="Next steps">
              <div className={`${t.row} ${t.headRow}`} role="row">
                <span className={t.check} role="columnheader">
                  {tickable.length > 0 ? (
                    <input
                      type="checkbox"
                      className={t.cbx}
                      checked={allTicked}
                      ref={(el) => {
                        if (el) el.indeterminate = someTicked && !allTicked;
                      }}
                      onChange={toggleAll}
                      aria-label="Select every to-do shown"
                    />
                  ) : (
                    <span className="sr-only">Select</span>
                  )}
                </span>
                <span role="columnheader">Step</span>
                <span className={t.lead} role="columnheader">
                  Lead
                </span>
                <span className={t.due} role="columnheader">
                  Due
                </span>
                <span className={t.act} role="columnheader">
                  <span className="sr-only">Action</span>
                </span>
              </div>
              {shown.map((s) => (
                <Row key={s.key} step={s} checked={Boolean(s.taskId && pickedIds.has(s.taskId))} done={Boolean(s.taskId && doneSet.has(s.taskId))} onToggle={toggle} />
              ))}
            </div>
          )}
        </div>

        {(total > 0 || setup) && (
          <div className={t.foot}>
            <span className={t.footLeft}>
              <span>
                Showing {n(shown.length)} of {n(tabCount)}
              </span>
              {setup && (
                <>
                  <Link href="/dashboard?guide=open#setup" className={ui.link}>
                    Setup guide
                  </Link>
                  {hideSetup && (
                    <form action={hideSetup}>
                      <button type="submit" className={t.setupBtn}>
                        Hide setup
                      </button>
                    </form>
                  )}
                </>
              )}
            </span>
            <Link href="/today" className={ui.link}>
              See all {n(total)}
              <Icon name="arrowUR" size={15} stroke={1.8} />
            </Link>
          </div>
        )}
      </section>
      {picked.length > 0 && <div className={t.spacer} aria-hidden />}
      {host && createPortal(floaters, host)}
    </>
  );
}
