import type { CSSProperties } from "react";
import type { Metric, MetricDelta, MetricVisual } from "@/lib/dashboard-overview";
import { monotonePath } from "./chart-math";

// .chip's own padding and size win over utilities (globals.css isn't in a
// layer), so the small chip is sized inline.
const SMALL_CHIP: CSSProperties = { padding: "2px 8px 2px 6px", fontSize: 11.5, gap: 3 };

// A long value gets a smaller size so it never runs out of a narrow card:
// two a row on a phone, four a row at 1024px.
export function valueSize(value: string): number {
  if (value.length <= 7) return 26;
  if (value.length <= 9) return 21;
  return 17;
}

function Arrow({ dir }: { dir: "up" | "down" }) {
  return (
    <svg aria-hidden viewBox="0 0 10 10" width={9} height={9} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
      {dir === "up" ? <path d="M5 8.5V1.8M2.2 4.4 5 1.6l2.8 2.8" /> : <path d="M5 1.5v6.7M2.2 5.6 5 8.4l2.8-2.8" />}
    </svg>
  );
}

// Up is green, down red, flat and new plain. On the dark card the colors
// would be hard to read, so it keeps to the card's own ink and the arrow
// says which way it went.
export function DeltaChip({ delta, inverted = false }: { delta: MetricDelta; inverted?: boolean }) {
  const arrow = delta.dir === "up" || delta.dir === "down" ? <Arrow dir={delta.dir} /> : null;
  if (inverted) {
    return (
      <span className="chip font-mono-tab" style={{ ...SMALL_CHIP, background: "color-mix(in srgb, var(--on-surface-inverted) 14%, transparent)", color: "var(--on-surface-inverted)" }}>
        {arrow}
        {delta.label}
      </span>
    );
  }
  if (delta.dir === "down") {
    return (
      <span className="chip font-mono-tab" style={{ ...SMALL_CHIP, background: "color-mix(in srgb, var(--tone-urgent) 12%, transparent)", color: "var(--tone-urgent)" }}>
        {arrow}
        {delta.label}
      </span>
    );
  }
  return (
    <span className={`chip font-mono-tab ${delta.dir === "up" ? "chip-success" : "chip-neutral"}`} style={SMALL_CHIP}>
      {arrow}
      {delta.label}
    </span>
  );
}

// Calls a day over the last week: the last bar (today) in full ink.
function Bars({ values }: { values: number[] }) {
  const max = Math.max(1, ...values);
  return (
    <div aria-hidden className="flex h-7 flex-none items-end gap-[3px]">
      {values.map((v, i) => (
        <span
          key={i}
          className="block w-[5px] rounded-full"
          style={{
            height: v > 0 ? `${Math.max(18, Math.round((v / max) * 100))}%` : 3,
            background: i === values.length - 1 ? "var(--ink)" : "color-mix(in srgb, var(--ink) 20%, transparent)",
          }}
        />
      ))}
    </div>
  );
}

function Sparkline({ values }: { values: number[] }) {
  const W = 64;
  const H = 26;
  const max = Math.max(...values, 0);
  const pts = values.map((v, i) => ({ x: values.length > 1 ? (i / (values.length - 1)) * W : W, y: max > 0 ? H - 2 - (v / max) * (H - 4) : H - 2 }));
  return (
    <svg aria-hidden viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="flex-none overflow-visible">
      <path d={monotonePath(pts)} fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Icon({ icon }: { icon: "proposal" | "signed" }) {
  return (
    <span aria-hidden className="flex h-8 w-8 flex-none items-center justify-center rounded-full" style={{ background: "var(--surface-2)", color: "var(--ink)" }}>
      <svg viewBox="0 0 16 16" width={15} height={15} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
        {icon === "proposal" ? (
          <>
            <path d="M9.5 1.75H4.25a1 1 0 0 0-1 1v10.5a1 1 0 0 0 1 1h7.5a1 1 0 0 0 1-1V5L9.5 1.75Z" />
            <path d="M9.5 1.75V5h3.25M5.75 8.25h4.5M5.75 10.75h3" />
          </>
        ) : (
          <>
            <path d="M2 12.5c1.6-1.4 2.6-4.4 3.9-4.4 1.2 0 .4 3 1.6 3 1 0 1.5-1.8 2.5-1.8.8 0 .9 1.1 1.8 1.1" />
            <path d="M2 14.5h12M10.5 2.5l2.5 2.5-4.5 4.5H6V7l4.5-4.5Z" />
          </>
        )}
      </svg>
    </span>
  );
}

function Visual({ visual }: { visual: MetricVisual }) {
  if (visual.kind === "bars") return <Bars values={visual.values} />;
  if (visual.kind === "line") return <Sparkline values={visual.values} />;
  return <Icon icon={visual.icon} />;
}

// One number on the top row of the Dashboard: what it is, the number, how
// it compares with the 30 days before, and a small picture of it in the
// corner. Value signed is the one dark card.
export default function MetricCard({ metric }: { metric: Metric }) {
  const { label, value, delta, sub, visual, highlight } = metric;
  const muted = highlight ? "var(--on-surface-inverted-muted)" : "var(--ink-muted)";
  return (
    <div
      role="group"
      aria-label={label}
      className={`glass-card flex min-h-[128px] min-w-0 flex-col justify-between gap-3 p-4 sm:p-5${highlight ? "" : " glass-card-solid"}`}
      style={highlight ? { background: "var(--surface-inverted)", color: "var(--on-surface-inverted)", borderColor: "transparent" } : undefined}
    >
      <div className="flex min-w-0 items-start justify-between gap-2">
        <div className="min-w-0 pt-0.5 text-[12.5px] font-medium leading-tight" style={{ color: muted }}>{label}</div>
        <Visual visual={visual} />
      </div>
      <div className="min-w-0">
        <div className="font-mono-tab overflow-hidden text-ellipsis whitespace-nowrap font-medium leading-none" style={{ fontSize: valueSize(value), letterSpacing: "-0.5px" }} title={value}>
          {value}
        </div>
        {sub && (
          <div className="mt-1 truncate text-[11.5px]" style={{ color: muted }} title={sub}>
            {sub}
          </div>
        )}
        {delta && (
          <div className="mt-2.5 flex min-w-0 items-center gap-1.5">
            <DeltaChip delta={delta} inverted={highlight} />
            {/* Spelled out where the card is wide enough; screen readers always get it. */}
            <span aria-hidden className="hidden truncate text-[12px] sm:inline lg:hidden xl:inline" style={{ color: muted }}>
              vs last 30 days
            </span>
            <span className="sr-only">vs last 30 days</span>
          </div>
        )}
      </div>
    </div>
  );
}
