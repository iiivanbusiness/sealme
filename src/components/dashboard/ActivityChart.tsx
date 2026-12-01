"use client";

import { useId, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import type { ActivityChart as ActivityChartData, ChartRate } from "@/lib/dashboard-overview";
import StartCallLink from "@/components/StartCallLink";
import { monotonePath, niceScale, shortCount, xLabelIndexes } from "./chart-math";
import c from "./chart.module.css";
import ui from "./ui.module.css";

// The plot is drawn in this box and stretched to the card (the line keeps
// its width with vector-effect), so the chart needs no measuring and draws
// the same on the server.
const W = 300;
const H = 100;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
type Mode = "calls" | "minutes";

const plural = (v: number, one: string, many: string) => `${v.toLocaleString("en-US")} ${v === 1 ? one : many}`;
// "Mon, Nov 30": the weekday from the day itself (already on the viewer's
// calendar), never from the browser's clock.
function dayLabel(day: string, label: string): string {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
  return Number.isNaN(dow) ? label : `${WEEKDAYS[dow]}, ${label}`;
}

// Opened, Win rate: the value, then how it moved (or a short note like
// "7 of 17" when there's nothing to compare), the hint on hover.
function Rate({ rate }: { rate: ChartRate }) {
  const d = rate.delta;
  const chip = d ? (d.dir === "up" ? ui.chipGood : d.dir === "down" ? ui.chipUrgent : ui.chipQuiet) : ui.chipQuiet;
  const tag = d?.label ?? rate.note;
  return (
    <div className={c.rate} title={rate.hint}>
      <span className={c.rateK}>{rate.label}</span>
      <b className={ui.mono}>{rate.value}</b>
      {tag && <span className={`${ui.chip} ${chip} ${ui.mono}`}>{tag}</span>}
      <span className="sr-only">{rate.hint}</span>
    </div>
  );
}

// Calls a day over the last 30 days, or the minutes they took, as a smooth
// area with the last day marked. Hover, a finger or the arrow keys read a
// day out; Opened, Win rate and the average call sit under it.
export default function ActivityChart({ chart }: { chart: ActivityChartData }) {
  const { points, total, minutesTotal, averageCall, rates } = chart;
  const [mode, setMode] = useState<Mode>("calls");
  const [active, setActive] = useState<number | null>(null);
  const gradientId = `area${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const empty = total === 0;
  const calls = mode === "calls";

  const series = points.map((p) => (calls ? p.calls : (p.minutes ?? 0)));
  const n = series.length;
  const { top, ticks } = niceScale(Math.max(0, ...series));
  const xPct = (i: number) => (n > 1 ? (i / (n - 1)) * 100 : 50);
  const yPct = (v: number) => (top > 0 ? (v / top) * 100 : 0);
  const pts = series.map((v, i) => ({ x: (xPct(i) / 100) * W, y: H - (yPct(v) / 100) * H }));
  const line = monotonePath(pts);
  const area = n > 1 ? `${line}L${W},${H}L0,${H}Z` : "";
  const labelAt = xLabelIndexes(n, 5);

  function pick(e: PointerEvent<HTMLDivElement>) {
    if (n === 0 || empty) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const at = n > 1 ? Math.round(((e.clientX - rect.left) / Math.max(1, rect.width)) * (n - 1)) : 0;
    setActive(Math.min(n - 1, Math.max(0, at)));
  }

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (n === 0 || empty) return;
    const last = n - 1;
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
  const busiest = points.reduce<(typeof points)[number] | null>((b, p) => (!b || p.calls > b.calls ? p : b), null);
  const summary = empty
    ? "No calls in the last 30 days."
    : `${plural(total, "call", "calls")} in the last 30 days${busiest ? `, the most on ${busiest.label} with ${plural(busiest.calls, "call", "calls")}` : ""}.${minutesTotal > 0 ? ` ${plural(minutesTotal, "minute", "minutes")} recorded.` : ""}`;
  const said = shown ? `${shown.label}: ${plural(shown.calls, "call", "calls")}, ${plural(shown.minutes ?? 0, "minute", "minutes")}` : "";
  const hoverX = active !== null ? xPct(active) : 0;

  return (
    <section className={`${ui.card} ${c.card}`} aria-labelledby="chart-h" data-mode={mode}>
      <div className={ui.cardHead}>
        <div className="min-w-0">
          <h2 className={ui.cardTitle} id="chart-h">
            {calls ? "Calls per day" : "Minutes per day"}
          </h2>
          <div className={ui.cardSub}>
            <b className={ui.mono}>{(calls ? total : minutesTotal).toLocaleString("en-US")}</b> {calls ? (total === 1 ? "call" : "calls") : minutesTotal === 1 ? "minute" : "minutes"} in the last 30 days
          </div>
        </div>
        {!empty && (
          <div className={c.seg} role="group" aria-label="Show calls or minutes">
            <button type="button" aria-pressed={calls} onClick={() => setMode("calls")}>
              Calls
            </button>
            <button type="button" aria-pressed={!calls} onClick={() => setMode("minutes")}>
              Minutes
            </button>
          </div>
        )}
      </div>

      <p className="sr-only">{summary}</p>

      <div className={c.chart}>
        <div className={c.y} aria-hidden>
          {ticks.map((t, k) => (
            <span key={k} style={{ bottom: `${k * 50}%` }}>
              {shortCount(t)}
            </span>
          ))}
        </div>
        <div
          className={c.plot}
          tabIndex={empty ? -1 : 0}
          role="group"
          aria-label={`${calls ? "Calls" : "Minutes"} a day. Use the left and right arrow keys to read each day.`}
          onPointerMove={pick}
          onPointerDown={pick}
          onPointerLeave={(e) => {
            if (e.pointerType === "mouse") setActive(null);
          }}
          onFocus={() => setActive((a) => a ?? (empty || n === 0 ? null : n - 1))}
          onBlur={() => setActive(null)}
          onKeyDown={onKey}
        >
          <svg className={c.svg} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" className={c.stop0} />
                <stop offset="100%" className={c.stop1} />
              </linearGradient>
            </defs>
            <line className={c.grid} x1="0" y1="0" x2={W} y2="0" vectorEffect="non-scaling-stroke" />
            <line className={c.grid} x1="0" y1={H / 2} x2={W} y2={H / 2} vectorEffect="non-scaling-stroke" />
            <line className={c.base} x1="0" y1={H} x2={W} y2={H} vectorEffect="non-scaling-stroke" />
            {!empty && n > 1 && (
              <>
                <path className={c.area} d={area} style={{ d: `path('${area}')` } as CSSProperties} fill={`url(#${gradientId})`} />
                <path className={c.line} d={line} style={{ d: `path('${line}')` } as CSSProperties} vectorEffect="non-scaling-stroke" />
              </>
            )}
          </svg>
          {!empty && n > 0 && <div className={c.end} style={{ left: "100%", bottom: `${yPct(series[n - 1])}%` }} aria-hidden />}
          {shown && active !== null && (
            <>
              <div className={c.guide} style={{ left: `${hoverX}%` }} aria-hidden />
              <div className={c.dot} style={{ left: `${hoverX}%`, bottom: `${yPct(series[active])}%` }} aria-hidden />
              <div className={c.tip} style={{ left: `${Math.min(86, Math.max(14, hoverX))}%` }} aria-hidden>
                <b>{dayLabel(shown.day, shown.label)}</b>
                <span>
                  {plural(shown.calls, "call", "calls")} · {(shown.minutes ?? 0).toLocaleString("en-US")} min
                </span>
              </div>
            </>
          )}
          <div className="sr-only" aria-live="polite">
            {said}
          </div>
          {empty && (
            <div className={c.empty}>
              <div>No calls in the last 30 days</div>
              <StartCallLink className={`${ui.btn} ${ui.btnXs} ${ui.btnSoft}`}>Start a call</StartCallLink>
            </div>
          )}
        </div>
        <div className={c.x} aria-hidden>
          {labelAt.map((i, k) => (
            <span key={i} data-k={k} data-edge={k === 0 ? "first" : k === labelAt.length - 1 ? "last" : undefined} style={{ left: `${xPct(i)}%` }}>
              {points[i].label}
            </span>
          ))}
        </div>
      </div>

      {(rates.length > 0 || averageCall) && (
        <div className={c.rates}>
          {rates.map((r) => (
            <Rate key={r.label} rate={r} />
          ))}
          {averageCall && (
            <div className={c.rate} title="Minutes per call, counting calls that were recorded">
              <span className={c.rateK}>Average call</span>
              <b className={ui.mono}>{averageCall}</b>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
