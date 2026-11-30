"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { ActivityChart as ActivityChartData, ChartRate } from "@/lib/dashboard-overview";
import StartCallLink from "@/components/StartCallLink";
import { monotonePath, niceScale, shortCount, xLabelIndexes } from "./chart-math";

// Room around the plot for the y labels on the left and the dates below.
const PAD = { top: 10, right: 6, bottom: 24, left: 30 };
const plural = (v: number, one: string, many: string) => `${v.toLocaleString("en-US")} ${v === 1 ? one : many}`;

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// Opened and Win rate: a small box each, the hint on hover.
function Rate({ rate }: { rate: ChartRate }) {
  const d = rate.delta;
  const chipStyle = d?.dir === "down" ? { background: "color-mix(in srgb, var(--tone-urgent) 12%, transparent)", color: "var(--tone-urgent)" } : undefined;
  return (
    <div className="min-w-0 flex-1 rounded-[14px] px-3 py-2 sm:flex-none" style={{ background: "var(--surface-2)" }} title={rate.hint}>
      <div className="truncate text-[11.5px]" style={{ color: "var(--ink-muted)" }}>{rate.label}</div>
      <div className="mt-0.5 flex items-center gap-2">
        <span className="font-mono-tab text-[16px] font-medium">{rate.value}</span>
        {d && (
          <span className={`chip font-mono-tab ${d.dir === "up" ? "chip-success" : d.dir === "flat" ? "chip-neutral" : ""}`} style={{ padding: "1px 7px", fontSize: 11, ...chipStyle }}>
            {d.label}
          </span>
        )}
      </div>
      <span className="sr-only">{rate.hint}</span>
    </div>
  );
}

// Calls a day over the last 30 days as a smooth area, with Opened and Win
// rate beside the title. Drawn in SVG at the size the card gives it (a
// ResizeObserver measures it), so the text in it never stretches. Hover, a
// finger or the arrow keys show one day's count.
export default function ActivityChart({ chart }: { chart: ActivityChartData }) {
  const { points, total, rates } = chart;
  const boxRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [active, setActive] = useState<number | null>(null);
  // How the line comes in once the chart has its size: hidden for the
  // first frames, then drawn in, or simply there for a viewer who asked for
  // less motion.
  const [reveal, setReveal] = useState<null | "animate" | "instant">(null);
  const gradientId = useId().replace(/:/g, "");
  const empty = total === 0;

  useEffect(() => {
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    // Fires once right away, then on every resize.
    const ro = new ResizeObserver(([entry]) => {
      const w = Math.round(entry.contentRect.width);
      const h = Math.round(entry.contentRect.height);
      setSize((s) => (s && s.w === w && s.h === h ? s : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Two frames after the first paint, so the hidden line is on screen
  // before it's drawn in.
  useEffect(() => {
    if (!size || reveal) return;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setReveal(prefersReducedMotion() ? "instant" : "animate"));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [size, reveal]);

  const plotW = size ? Math.max(0, size.w - PAD.left - PAD.right) : 0;
  const plotH = size ? Math.max(0, size.h - PAD.top - PAD.bottom) : 0;
  const max = Math.max(0, ...points.map((p) => p.calls));
  const { top, ticks } = niceScale(max);
  const x = (i: number) => PAD.left + (points.length > 1 ? (i / (points.length - 1)) * plotW : plotW / 2);
  const y = (v: number) => PAD.top + plotH - (v / top) * plotH;
  const pts = points.map((p, i) => ({ x: x(i), y: y(p.calls) }));
  const line = monotonePath(pts);
  const baseline = PAD.top + plotH;
  const area = pts.length > 1 ? `${line}L${pts[pts.length - 1].x},${baseline}L${pts[0].x},${baseline}Z` : "";
  const labelAt = xLabelIndexes(points.length, size && size.w < 360 ? 3 : 5);

  function pick(e: PointerEvent<HTMLDivElement>) {
    if (!size || points.length === 0 || empty) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left - PAD.left;
    const i = points.length > 1 ? Math.round((px / Math.max(1, plotW)) * (points.length - 1)) : 0;
    setActive(Math.min(points.length - 1, Math.max(0, i)));
  }

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (points.length === 0 || empty) return;
    const last = points.length - 1;
    const at = active ?? last;
    let next: number | null = null;
    if (e.key === "ArrowLeft") next = Math.max(0, at - 1);
    else if (e.key === "ArrowRight") next = Math.min(last, at + 1);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = last;
    else if (e.key === "Escape") {
      setActive(null);
      return;
    }
    if (next === null) return;
    e.preventDefault();
    setActive(next);
  }

  const shown = active !== null ? points[active] : null;
  const tipLeft = active !== null && size ? Math.min(Math.max(x(active), 60), size.w - 60) : 0;
  const busiest = points.reduce<(typeof points)[number] | null>((b, p) => (!b || p.calls > b.calls ? p : b), null);
  const summary = empty
    ? "No calls in the last 30 days."
    : `${plural(total, "call", "calls")} in the last 30 days${busiest ? `, the most on ${busiest.label} with ${plural(busiest.calls, "call", "calls")}` : ""}.`;
  const lineStyle = reveal === "instant" ? undefined : reveal === "animate" ? { strokeDasharray: 1, strokeDashoffset: 0, transition: "stroke-dashoffset 700ms ease-out" } : { strokeDasharray: 1, strokeDashoffset: 1 };
  const areaStyle = reveal === "instant" ? undefined : reveal === "animate" ? { opacity: 1, transition: "opacity 600ms ease-out 150ms" } : { opacity: 0 };
  const tipTop = shown ? (y(shown.calls) - 44 >= 0 ? y(shown.calls) - 44 : y(shown.calls) + 12) : 0;

  return (
    <section className="glass-card glass-card-solid flex min-h-[300px] min-w-0 flex-col p-4 sm:p-5 lg:col-span-2" aria-labelledby="activity-title">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <div className="flex items-baseline gap-2">
            <h2 id="activity-title" className="text-[15px] font-medium">Calls</h2>
            <span className="text-[12.5px]" style={{ color: "var(--ink-muted)" }}>Last 30 days</span>
          </div>
        </div>
        {rates.length > 0 && (
          <div className="flex w-full gap-2 sm:w-auto">
            {rates.map((r) => (
              <Rate key={r.label} rate={r} />
            ))}
          </div>
        )}
      </div>

      <p className="sr-only">{summary}</p>

      <div
        ref={boxRef}
        className="relative mt-4 min-h-[170px] flex-1 select-none"
        style={{ touchAction: "pan-y" }}
        tabIndex={empty ? -1 : 0}
        role="group"
        aria-label="Calls a day. Use the left and right arrow keys to read each day."
        onPointerMove={pick}
        onPointerDown={pick}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse") setActive(null);
        }}
        onFocus={() => setActive((a) => a ?? (empty ? null : points.length - 1))}
        onBlur={() => setActive(null)}
        onKeyDown={onKey}
      >
        {size && plotW > 0 && plotH > 0 && (
          <svg aria-hidden width={size.w} height={size.h} className="absolute inset-0 block overflow-visible">
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--ink)" stopOpacity={0.14} />
                <stop offset="100%" stopColor="var(--ink)" stopOpacity={0} />
              </linearGradient>
            </defs>

            {ticks.map((t) => (
              <g key={t}>
                <line x1={PAD.left} x2={PAD.left + plotW} y1={y(t)} y2={y(t)} stroke="var(--hairline-soft)" strokeWidth={1} strokeDasharray={t === 0 ? undefined : "3 4"} />
                <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--ink-muted)" className="font-mono-tab">
                  {shortCount(t)}
                </text>
              </g>
            ))}

            {labelAt.map((i, k) => (
              <text
                key={i}
                x={x(i)}
                y={size.h - 6}
                textAnchor={k === 0 ? "start" : k === labelAt.length - 1 ? "end" : "middle"}
                fontSize={11}
                fill="var(--ink-muted)"
              >
                {points[i].label}
              </text>
            ))}

            {empty ? (
              <line x1={PAD.left} x2={PAD.left + plotW} y1={baseline} y2={baseline} stroke="var(--ink-muted)" strokeOpacity={0.5} strokeWidth={2} strokeLinecap="round" />
            ) : (
              <>
                <path d={area} fill={`url(#${gradientId})`} style={areaStyle} />
                <path
                  d={line}
                  fill="none"
                  stroke="var(--ink)"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  pathLength={1}
                  style={lineStyle}
                />
              </>
            )}

            {shown && active !== null && (
              <g>
                <line x1={x(active)} x2={x(active)} y1={PAD.top} y2={baseline} stroke="var(--ink-muted)" strokeOpacity={0.6} strokeWidth={1} />
                <circle cx={x(active)} cy={y(shown.calls)} r={4.5} fill="var(--surface-1)" stroke="var(--ink)" strokeWidth={2} />
              </g>
            )}
          </svg>
        )}

        {shown && active !== null && size && (
          <div
            className="pointer-events-none absolute z-10 -translate-x-1/2 whitespace-nowrap rounded-[10px] px-2.5 py-1.5 text-[12px] font-medium"
            style={{ left: tipLeft, top: tipTop, background: "var(--surface-inverted)", color: "var(--on-surface-inverted)", boxShadow: "var(--shadow-pop)" }}
          >
            {shown.label} · {plural(shown.calls, "call", "calls")}
          </div>
        )}
        <div className="sr-only" aria-live="polite">
          {shown ? `${shown.label}: ${plural(shown.calls, "call", "calls")}` : ""}
        </div>

        {empty && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-4 text-center" style={{ paddingBottom: PAD.bottom }}>
            <div className="text-[13.5px]" style={{ color: "var(--ink-muted)" }}>No calls in the last 30 days</div>
            <StartCallLink className="btn btn-secondary btn-sm">Start a call</StartCallLink>
          </div>
        )}
      </div>
    </section>
  );
}
