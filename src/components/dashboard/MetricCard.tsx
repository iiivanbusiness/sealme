import type { CSSProperties } from "react";
import type { Metric, MetricDelta } from "@/lib/dashboard-overview";
import WaxSeal from "@/components/WaxSeal";
import { Icon, type IconName } from "./icons";
import f from "./folders.module.css";
import ui from "./ui.module.css";

const ICONS: Record<Metric["key"], IconName> = { calls: "phone", proposals: "send", signed: "pen", value: "dollar" };

// A long value gets a smaller size so it never runs out of a narrow folder:
// four a row on a laptop, two a row on a phone (where the folder scales it
// down a little more, see folders.module.css).
export function valueSize(value: string): number {
  if (value.length <= 7) return 32;
  if (value.length <= 9) return 26;
  return 21;
}

function Arrow({ dir }: { dir: "up" | "down" }) {
  return (
    <svg aria-hidden viewBox="0 0 10 10" width={9} height={9} fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" style={{ display: "block", flex: "none" }}>
      {dir === "up" ? <path d="M5 8.5V1.8M2.2 4.4 5 1.6l2.8 2.8" /> : <path d="M5 1.5v6.7M2.2 5.6 5 8.4l2.8-2.8" />}
    </svg>
  );
}

// How the number compares with the 30 days before: an arrow and the percent
// (the arrow carries the sign), green up and red down; "New" when there was
// nothing before, a plain 0% when it held. Screen readers get it in words.
export function DeltaChip({ delta }: { delta: MetricDelta }) {
  const pct = delta.label.replace(/^[+-]/, "");
  const tone = delta.dir === "up" ? f.deltaUp : delta.dir === "down" ? f.deltaDown : delta.dir === "new" ? f.deltaNew : f.deltaFlat;
  const said =
    delta.dir === "up"
      ? `Up ${pct} on the 30 days before`
      : delta.dir === "down"
        ? `Down ${pct} on the 30 days before`
        : delta.dir === "new"
          ? "New, none in the 30 days before"
          : "Same as the 30 days before";
  return (
    <span className={`${f.delta} ${tone}`} data-dir={delta.dir}>
      <span aria-hidden className="inline-flex items-center gap-[3px]">
        {(delta.dir === "up" || delta.dir === "down") && <Arrow dir={delta.dir} />}
        {pct}
      </span>
      <span className="sr-only">{said}</span>
    </span>
  );
}

// Who brought the number, most first: up to three faces and "+N".
function Reps({ reps }: { reps: Metric["reps"] }) {
  if (reps.shown.length === 0) return <span aria-hidden className={f.avStack} />;
  const names = reps.shown.map((r) => r.name);
  const said = `By ${names.length > 1 ? `${names.slice(0, -1).join(", ")}${reps.more ? ", " : " and "}${names[names.length - 1]}` : names[0]}${reps.more ? ` and ${reps.more} more` : ""}`;
  return (
    <span className={`${ui.avs} ${f.avStack}`} role="img" aria-label={said} data-reps={reps.shown.length}>
      {reps.shown.map((r) => (
        <span key={r.id} className={`${ui.av} ${ui.avXs}`} style={{ background: r.color }} title={r.name}>
          {r.initials}
        </span>
      ))}
      {reps.more > 0 && <span className={`${ui.av} ${ui.avXs} ${ui.avMore}`}>+{reps.more}</span>}
    </span>
  );
}

// One of the four numbers for the last 30 days, drawn as a folder: the
// icon and the change on top, what it is and the number, then who brought
// it and what it compares with. Value signed is the dark violet one.
export default function MetricCard({ metric, index = 0 }: { metric: Metric; index?: number }) {
  const { key, label, value, delta, sub, highlight, foot, reps } = metric;
  const style = { animationDelay: `${index * 70}ms`, "--value-size": `${valueSize(value)}px` } as CSSProperties;
  return (
    <article className={`${f.folder}${highlight ? ` ${f.hl}` : ""}`} style={style} aria-label={label} data-metric={key}>
      <div className={f.tab} aria-hidden />
      <div className={f.back} aria-hidden />
      <div className={`${f.sheet} ${f.s1}`} aria-hidden />
      <div className={`${f.sheet} ${f.s2}`} aria-hidden />
      <div className={f.front}>
        {highlight && (
          <div className={f.hlMark} aria-hidden>
            <WaxSeal size={120} tone="flat" />
          </div>
        )}
        <div className={f.top}>
          <span className={f.icon}>
            <Icon name={ICONS[key]} />
          </span>
          {delta && <DeltaChip delta={delta} />}
        </div>
        <div>
          <div className={f.label}>{label}</div>
          <div className={f.valueRow}>
            <span className={f.value} title={value}>{value}</span>
            {sub && (
              <span className={f.valueSub} title={sub}>
                {sub}
              </span>
            )}
          </div>
        </div>
        <div className={f.foot}>
          <Reps reps={reps} />
          {foot && (
            <span className={f.sub} title={foot}>
              {foot}
            </span>
          )}
        </div>
      </div>
    </article>
  );
}
