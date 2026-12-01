"use client";

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createLiveDocument, type LiveCallState, type LiveField } from "@/app/(app)/deals/new/live-actions";
import type { DealKind } from "@/lib/call-deal";
import { useInDesktopApp } from "@/lib/native-shell";
import { parseTranscript } from "@/lib/transcript-lines";
import {
  captureEndedAs,
  discardCapture,
  docProgress,
  readCaptureSession,
  stopCapture,
  useCaptureOnPage,
  useCaptureSession,
  useElapsed,
  useLiveCallState,
  type CaptureSession,
} from "@/lib/live-capture-client";
import s from "./LiveCall.module.css";

// The Recording pill while the desktop app records a call: in the top bar
// (and, on a narrow window, the phone header), with how long it's been
// going. Clicking it opens what SealMe has of the call so far: the last
// lines heard, the draft filling in and its terms, Open the call, Create
// proposal / Create contract, Stop & finish and Discard. Only the desktop
// app records, so a browser or the iPhone app never shows it, and neither
// does the call's own page, which has its own call pill. Nothing from here
// is sent to anyone.

export type LiveCallVariant = "topbar" | "mobile";
type Busy = "stop" | "discard" | null;

// What the pills share, from the one provider that polls.
type LiveCallValue = {
  session: CaptureSession;
  live: LiveCallState | null;
  fresh: string | null;
  openVariant: LiveCallVariant | null;
  confirming: boolean;
  busy: Busy;
  making: DealKind | null;
  error: string | null;
  toggle: (variant: LiveCallVariant) => void;
  close: () => void;
  stop: () => void;
  askDiscard: () => void;
  cancelDiscard: () => void;
  discard: () => void;
  make: (kind: DealKind) => void;
};

const LiveCallContext = createContext<LiveCallValue | null>(null);

// The popover's own state, kept with the call it's for (its session token):
// the next call never opens on the last one's half-done "Discard?" or error.
type Ui = { token: string | null; openVariant: LiveCallVariant | null; openPath: string | null; confirming: boolean; busy: Busy; making: DealKind | null; error: string | null };
const idleUi = (token: string | null): Ui => ({ token, openVariant: null, openPath: null, confirming: false, busy: null, making: null, error: null });

type Polled = { id: string; live: LiveCallState; fresh: string | null };

// The chip to highlight: the term filled in (or changed) most recently, as
// seen between two checks of the same call. Nothing on the first check,
// since there's nothing to compare with yet.
export function freshField(before: LiveField[] | null, after: LiveField[], kept: string | null): string | null {
  if (!before) return null;
  const was = new Map(before.map((f) => [f.label, f.value]));
  const changed = after.filter((f) => was.get(f.label) !== f.value);
  if (changed.length) return changed[changed.length - 1].label;
  return kept && after.some((f) => f.label === kept) ? kept : null;
}

export function LiveCallProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const inApp = useInDesktopApp();
  const session = useCaptureSession();
  const onPage = useCaptureOnPage();

  const token = session?.token ?? null;
  const [ui, setUi] = useState<Ui>(() => idleUi(token));
  // A new call (or none) starts closed and clean; a popover left open
  // closes when the page changes (back, forward, a link inside it).
  const current = ui.token !== token ? idleUi(token) : ui.openVariant && ui.openPath !== pathname ? { ...ui, openVariant: null, openPath: null, confirming: false } : ui;
  if (current !== ui) setUi(current);

  const [polled, setPolled] = useState<Polled | null>(null);
  const [bump, setBump] = useState(0);
  // Who the call was on at the last check, for leaving its lead page when
  // the call ends in another window (below).
  const lastLiveRef = useRef<{ phoneCallId: string; leadId: string | null; leadName: string | null } | null>(null);
  // The call this window is ending itself with Stop & finish or Discard: it
  // navigates on its own.
  const endingRef = useRef<string | null>(null);
  const prevSessionRef = useRef<CaptureSession | null>(null);

  // The call's own page (the deal page's call pill) shows it with its own
  // End call and Discard, so the pill would only say it twice.
  const ownPage = session !== null && onPage !== null && onPage === (session.phoneCallId ?? session.dealId);
  const shown = inApp === true && session !== null && !ownPage ? session : null;

  const onState = useCallback((id: string, next: LiveCallState) => {
    lastLiveRef.current = { phoneCallId: id, leadId: next.leadId, leadName: next.leadName };
    setPolled((prev) => {
      const same = prev !== null && prev.id === id;
      return { id, live: next, fresh: freshField(same ? prev.live.filledFields : null, next.filledFields, same ? prev.fresh : null) };
    });
  }, []);

  useEffect(() => {
    // A call on a lead that SealMe hadn't put a name to yet, ended in the
    // floating panel while this window shows that placeholder lead: Discard
    // deletes the lead, and Stop may merge it into one that's already
    // there, so the page's next refresh would be a 404. Leads instead, as
    // after this window's own Stop or Discard.
    const prev = prevSessionRef.current;
    prevSessionRef.current = session;
    if (!prev || session || endingRef.current === prev.token) return;
    const last = lastLiveRef.current;
    if (!prev.phoneCallId || !last || last.phoneCallId !== prev.phoneCallId || last.leadName) return;
    if (pathname !== `/leads/${prev.leadId}` && pathname !== `/leads/${last.leadId}`) return;
    router.replace(captureEndedAs(prev) === "discarded" ? "/leads" : "/leads?added=1");
  }, [session, pathname, router]);

  // Changes the popover of the call it was for, never the next call's.
  const patch = (forToken: string, change: (u: Ui) => Ui) => setUi((u) => (u.token === forToken ? change(u) : u));

  const close = useCallback(() => setUi((u) => ({ ...u, openVariant: null, confirming: false, error: u.busy ? u.error : null })), []);

  // An action that didn't go through: say why. `stale`: the call had already
  // ended in another window, so the popover shows the session as it is now.
  function failed(forToken: string, error: string | undefined, stale: boolean | undefined) {
    endingRef.current = null;
    if (stale) setUi((u) => ({ ...u, token: readCaptureSession()?.token ?? null, busy: null, confirming: false, error: error ?? null }));
    else patch(forToken, (u) => ({ ...u, busy: null, confirming: false, error: error ?? null }));
  }

  async function stop() {
    const call = shown;
    if (!call || current.busy) return;
    patch(call.token, (u) => ({ ...u, busy: "stop", error: null }));
    endingRef.current = call.token;
    const { error, stale } = await stopCapture(call);
    if (stale || error) return failed(call.token, error, stale);
    const last = lastLiveRef.current?.phoneCallId === call.phoneCallId ? lastLiveRef.current : null;
    if (call.phoneCallId) {
      // The notes are written now, on the lead. A call SealMe still has to
      // put a name to may end up on a lead that's already there, so it goes
      // to Leads, like an uploaded call. Otherwise the lead opens on this
      // call, the same as after an upload.
      router.push(last && !last.leadName ? "/leads?added=1" : `/leads/${last?.leadId ?? call.leadId}?call=${call.phoneCallId}`);
    } else {
      // Best-effort spoken recap of what the call produced. A 204 (not set
      // up, nothing read) just means no audio; it never holds up the page.
      new Audio(`/api/deals/${call.dealId}/call-recap`).play().catch(() => {});
      router.push(`/deals/${call.dealId}`);
    }
    router.refresh();
  }

  // The confirmation is inline, never window.confirm(): Tauri's WKWebView
  // doesn't reliably show native JS dialogs, so that silently did nothing.
  async function discard() {
    const call = shown;
    if (!call || current.busy) return;
    patch(call.token, (u) => ({ ...u, busy: "discard", error: null }));
    endingRef.current = call.token;
    const { error, stale } = await discardCapture(call);
    if (stale || error) return failed(call.token, error, stale);
    const last = lastLiveRef.current?.phoneCallId === call.phoneCallId ? lastLiveRef.current : null;
    if (call.phoneCallId && last && !last.leadName) router.push("/leads");
    // The page it was for is no longer waiting on it.
    router.refresh();
  }

  async function make(kind: DealKind) {
    const call = shown;
    if (!call?.phoneCallId || current.busy || current.making) return;
    patch(call.token, (u) => ({ ...u, making: kind, error: null }));
    try {
      const result = await createLiveDocument(call.phoneCallId, kind);
      patch(call.token, (u) => ({ ...u, making: null, error: result.error ?? null }));
      setBump((n) => n + 1);
      router.refresh();
    } catch {
      patch(call.token, (u) => ({ ...u, making: null, error: `Couldn't start the ${kind}. Try again` }));
    }
  }

  const value: LiveCallValue | null = shown
    ? {
        session: shown,
        live: polled && polled.id === shown.phoneCallId ? polled.live : null,
        fresh: polled && polled.id === shown.phoneCallId ? polled.fresh : null,
        openVariant: current.openVariant,
        confirming: current.confirming,
        busy: current.busy,
        making: current.making,
        error: current.error,
        toggle: (variant) =>
          setUi((u) => (u.openVariant === variant && u.openPath === pathname ? { ...u, openVariant: null, confirming: false, error: u.busy ? u.error : null } : { ...u, openVariant: variant, openPath: pathname })),
        close,
        stop: () => void stop(),
        askDiscard: () => setUi((u) => ({ ...u, confirming: true, error: null })),
        cancelDiscard: () => setUi((u) => ({ ...u, confirming: false })),
        discard: () => void discard(),
        make: (kind) => void make(kind),
      }
    : null;

  return (
    <LiveCallContext.Provider value={value}>
      {children}
      {shown?.phoneCallId ? <LivePoll phoneCallId={shown.phoneCallId} bump={bump} onState={onState} /> : null}
    </LiveCallContext.Provider>
  );
}

// The one check of what SealMe has of the call (about every 15 seconds,
// paused while the window is hidden). Mounted only while a call on a lead
// shows, so nothing polls when there's no call.
function LivePoll({ phoneCallId, bump, onState }: { phoneCallId: string; bump: number; onState: (id: string, live: LiveCallState) => void }) {
  const live = useLiveCallState(phoneCallId, bump);
  useEffect(() => {
    if (live) onState(phoneCallId, live);
  }, [phoneCallId, live, onState]);
  return null;
}

// Where the phone popover sits: under the header, 12px from each side of
// the window, whatever the header around the pill looks like.
type Placement = { top: number; right: number; width: number; viewportTop: number };

export function LiveCallPill({ variant }: { variant: LiveCallVariant }) {
  const call = useContext(LiveCallContext);
  if (!call) return null;
  // Keyed by the call, so the timer and focus state start fresh with each.
  return <ShownPill key={call.session.token} variant={variant} call={call} />;
}

function ShownPill({ variant, call }: { variant: LiveCallVariant; call: LiveCallValue }) {
  const timer = useElapsed(call.session.startedAt);
  const open = call.openVariant === variant;
  const confirming = open && call.confirming;
  const popoverId = useId();
  const titleId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLButtonElement>(null);
  const discardRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const wasConfirmingRef = useRef(false);
  const [placement, setPlacement] = useState<Placement | null>(null);
  const { close } = call;

  const place = useCallback(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const box = wrap.getBoundingClientRect();
    const below = (wrap.closest("header") ?? wrap).getBoundingClientRect().bottom + 8;
    const width = document.documentElement.clientWidth;
    setPlacement({ top: Math.round(below - box.top), right: Math.round(box.right - (width - 12)), width: width - 24, viewportTop: Math.round(below) });
  }, []);

  // Escape or a click anywhere else closes it; Escape puts focus back on
  // the pill. The phone popover follows the window's width.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Back to the pill, unless the rep was typing somewhere else.
      const active = document.activeElement;
      const refocus = !active || active === document.body || !!wrapRef.current?.contains(active);
      close();
      if (refocus) pillRef.current?.focus();
    };
    const onResize = () => {
      if (variant === "mobile") place();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
    };
  }, [open, close, place, variant]);

  // The Discard button goes away while it asks, so focus moves to Cancel,
  // and comes back to Discard when the rep cancels.
  useEffect(() => {
    if (confirming) cancelRef.current?.focus();
    else if (wasConfirmingRef.current) discardRef.current?.focus();
    wasConfirmingRef.current = confirming;
  }, [confirming]);

  return (
    <LiveCallView
      variant={variant}
      session={call.session}
      live={call.live}
      timer={timer}
      open={open}
      fresh={call.fresh}
      confirming={confirming}
      busy={call.busy}
      making={call.making}
      error={call.error}
      placement={variant === "mobile" ? placement : null}
      popoverId={popoverId}
      titleId={titleId}
      wrapRef={wrapRef}
      pillRef={pillRef}
      discardRef={discardRef}
      cancelRef={cancelRef}
      onToggle={() => {
        if (variant === "mobile" && !open) place();
        call.toggle(variant);
      }}
      onClose={() => {
        close();
        pillRef.current?.focus();
      }}
      onOpenCall={close}
      onStop={call.stop}
      onAskDiscard={call.askDiscard}
      onCancelDiscard={call.cancelDiscard}
      onDiscard={call.discard}
      onMake={call.make}
    />
  );
}

// "12 minutes", "1 hour 5 minutes", from the pill's "12:04" or "1:05:09":
// what a screen reader hears, once a minute rather than every second.
export function spokenDuration(timer: string): string {
  const parts = timer.split(":").map((p) => Number(p));
  if (parts.length < 2 || parts.length > 3 || parts.some((n) => !Number.isFinite(n))) return "";
  const [h, m] = parts.length === 3 ? [parts[0], parts[1]] : [0, parts[0]];
  if (!h && !m) return "under a minute";
  const hours = h ? `${h} hour${h === 1 ? "" : "s"}` : "";
  const minutes = m ? `${m} minute${m === 1 ? "" : "s"}` : "";
  return [hours, minutes].filter(Boolean).join(" ");
}

const firstName = (name: string | null | undefined) => name?.trim().split(/\s+/)[0] || null;

// The newest words of a long turn: the end is what was just said.
const LINE_CHARS = 160;
const tail = (text: string) => (text.length > LINE_CHARS ? `…${text.slice(-(LINE_CHARS - 1)).trimStart()}` : text);

const kindLabel = (kind: DealKind) => (kind === "proposal" ? "Proposal" : "Contract");

// Everything the pill and popover say about the call, worked out from the
// session and the last check.
export function liveCallModel(session: CaptureSession, live: LiveCallState | null) {
  const onLead = session.phoneCallId !== undefined;
  const docs = live?.docs ?? [];
  const newest = docs.at(-1) ?? null;
  const who = live?.leadCompany ?? live?.leadName ?? null;
  const sub = onLead ? [live?.leadName ?? (live ? "New lead" : null), live?.leadCompany].filter(Boolean).join(", ") : "Recording on this computer";
  const client = firstName(live?.leadName) ?? "Client";
  const lines = parseTranscript(live?.heard)
    .slice(-2)
    .map((line) => ({ who: line.speaker === "client" ? client : line.speaker === "you" ? "You" : line.name, text: tail(line.text) }));
  const href = !onLead ? `/deals/${session.dealId}` : newest ? `/deals/${newest.dealId}` : `/leads/${live?.leadId ?? session.leadId}?call=${session.phoneCallId}`;
  return {
    onLead,
    who,
    title: newest?.template ?? "Live call",
    sub,
    lines,
    href,
    drafts: docs.map((doc) => ({
      dealId: doc.dealId,
      name: `${doc.template ?? kindLabel(doc.kind)} draft`,
      count: doc.total ? `${doc.filled} of ${doc.total} fields` : "Starting",
      filled: doc.filled,
      total: doc.total,
      percent: doc.total ? Math.round((doc.filled / doc.total) * 100) : 0,
      missing: docProgress(doc).missing,
    })),
    fields: live?.filledFields ?? [],
    canMake: { proposal: onLead && !!live?.canMake.proposal, contract: onLead && !!live?.canMake.contract },
  };
}

export type LiveCallViewProps = {
  variant: LiveCallVariant;
  session: CaptureSession | null;
  live: LiveCallState | null;
  timer: string;
  open: boolean;
  fresh?: string | null;
  confirming?: boolean;
  busy?: Busy;
  making?: DealKind | null;
  error?: string | null;
  placement?: Placement | null;
  popoverId?: string;
  titleId?: string;
  wrapRef?: Ref<HTMLDivElement>;
  pillRef?: Ref<HTMLButtonElement>;
  discardRef?: Ref<HTMLButtonElement>;
  cancelRef?: Ref<HTMLButtonElement>;
  onToggle?: () => void;
  onClose?: () => void;
  onOpenCall?: () => void;
  onStop?: () => void;
  onAskDiscard?: () => void;
  onCancelDiscard?: () => void;
  onDiscard?: () => void;
  onMake?: (kind: DealKind) => void;
};

// The pill and its popover as markup, from plain props (tested on its own).
export function LiveCallView({
  variant,
  session,
  live,
  timer,
  open,
  fresh = null,
  confirming = false,
  busy = null,
  making = null,
  error = null,
  placement = null,
  popoverId = "live-call",
  titleId = "live-call-title",
  wrapRef,
  pillRef,
  discardRef,
  cancelRef,
  onToggle,
  onClose,
  onOpenCall,
  onStop,
  onAskDiscard,
  onCancelDiscard,
  onDiscard,
  onMake,
}: LiveCallViewProps) {
  if (!session) return null;
  const model = liveCallModel(session, live);
  const spoken = spokenDuration(timer);
  const pillLabel = ["Recording", model.who, spoken].filter(Boolean).join(", ");
  const mobile = variant === "mobile";
  const working = busy !== null;
  const popStyle = mobile && placement ? ({ "--pop-offset": `${placement.top}px`, "--pop-right": `${placement.right}px`, "--pop-width": `${placement.width}px`, "--pop-top": `${placement.viewportTop}px` } as CSSProperties) : undefined;

  return (
    <div ref={wrapRef} className={s.wrap}>
      <button ref={pillRef} type="button" className={mobile ? s.mini : s.pill} aria-label={pillLabel} aria-expanded={open} aria-controls={open ? popoverId : undefined} onClick={onToggle}>
        <span className={s.recDot} aria-hidden="true" />
        {!mobile && <span className={s.label}>Recording</span>}
        {!mobile && model.who && <span className={s.who}>{model.who}</span>}
        {!mobile && (
          <span className={s.eq} aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
            <i />
          </span>
        )}
        <span className={s.time} aria-hidden="true">
          {timer}
        </span>
      </button>
      {/* How long it's been, for a screen reader: changes once a minute. */}
      <span className={s.sr} aria-live="polite">
        {spoken ? `Recording, ${spoken}` : ""}
      </span>

      {open && (
        <section id={popoverId} className={mobile ? `${s.pop} ${s.popMobile}` : s.pop} style={popStyle} aria-labelledby={titleId}>
          <div className={s.head}>
            <b id={titleId} className={s.title}>
              {model.title}
            </b>
            {model.sub && <span className={s.sub}>{model.sub}</span>}
          </div>

          {model.onLead && (
            <div className={s.lines}>
              {model.lines.length ? (
                model.lines.map((line, i) => (
                  <p key={i} className={i === model.lines.length - 1 ? `${s.line} ${s.typing}` : s.line}>
                    {line.who && <b>{line.who}</b>}
                    {line.text}
                  </p>
                ))
              ) : (
                <p className={s.listening}>Listening. What&apos;s said shows up here about once a minute.</p>
              )}
            </div>
          )}

          {model.drafts.map((draft) => (
            <div key={draft.dealId} className={s.draft}>
              <div className={s.draftHead}>
                <span>{draft.name}</span>
                <b>{draft.count}</b>
              </div>
              <div className={s.progress} role="progressbar" aria-label={draft.name} aria-valuemin={0} aria-valuemax={Math.max(draft.total, 1)} aria-valuenow={draft.filled} aria-valuetext={draft.count}>
                <span style={{ width: `${draft.percent}%` }} />
              </div>
              {draft.missing && <p className={s.missing}>{draft.missing}</p>}
            </div>
          ))}

          {model.fields.length > 0 && (
            <ul className={s.chips} aria-label="Filled in so far">
              {model.fields.map((field) => (
                <li key={field.label} className={field.label === fresh ? `${s.chip} ${s.chipNew}` : s.chip}>
                  {field.label}: <b>{field.value}</b>
                  {field.label === fresh && <span className={s.sr}> (just filled in)</span>}
                </li>
              ))}
            </ul>
          )}

          {(model.canMake.proposal || model.canMake.contract) && (
            <div className={s.row}>
              {(["proposal", "contract"] as const)
                .filter((kind) => model.canMake[kind])
                .map((kind) => (
                  <button key={kind} type="button" className={`${s.btn} ${s.soft}`} disabled={working || making !== null} aria-busy={making === kind || undefined} onClick={() => onMake?.(kind)}>
                    <svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
                      <path d="M10 4.5v11M4.5 10h11" />
                    </svg>
                    {making === kind ? "Starting…" : `Create ${kind}`}
                  </button>
                ))}
            </div>
          )}

          <div className={s.row}>
            <Link href={model.href} className={`${s.btn} ${s.primary}`} onClick={onOpenCall}>
              Open the call
            </Link>
            <button type="button" className={`${s.btn} ${s.ghost}`} onClick={onClose}>
              Close
            </button>
          </div>

          <div className={s.end}>
            {confirming ? (
              <div className={s.confirm} role="group" aria-label="Discard this recording?">
                <b className={s.confirmTitle}>Discard this recording?</b>
                <p className={s.confirmText}>
                  {model.onLead ? "The recording and everything SealMe made from this call are thrown away. This can't be undone." : "The recording stops here. What SealMe already read stays on the deal."}
                </p>
                <div className={s.row}>
                  <button ref={cancelRef} type="button" className={`${s.btn} ${s.ghost}`} disabled={working} onClick={onCancelDiscard}>
                    Cancel
                  </button>
                  <button type="button" className={`${s.btn} ${s.danger}`} disabled={working} aria-busy={busy === "discard" || undefined} onClick={onDiscard}>
                    {busy === "discard" ? "Discarding…" : "Yes, discard"}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <button type="button" className={`${s.btn} ${s.ghost} ${s.stop}`} disabled={working} aria-busy={busy === "stop" || undefined} onClick={onStop}>
                  <span className={s.stopIcon} aria-hidden="true" />
                  {busy === "stop" ? "Finishing…" : "Stop & finish"}
                </button>
                <button ref={discardRef} type="button" className={s.discard} disabled={working} onClick={onAskDiscard}>
                  Discard
                </button>
              </>
            )}
          </div>

          {error && (
            <p className={s.error} role="alert">
              {error}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
