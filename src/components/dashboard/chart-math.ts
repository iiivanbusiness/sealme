// The small bits of math behind the Dashboard's charts, kept apart so they
// can be tested without a browser. No chart library: the charts are a few
// SVG paths.

export type Pt = { x: number; y: number };

const f = (v: number) => (Math.round(v * 100) / 100).toString();

// A smooth line through the points that never swings past them (a monotone
// cubic, Fritsch-Butland): a day with no calls stays on the baseline instead
// of dipping under it, and a peak is never drawn higher than it was.
export function monotonePath(p: Pt[]): string {
  const n = p.length;
  if (n === 0) return "";
  if (n === 1) return `M${f(p[0].x)},${f(p[0].y)}`;
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const dx = p[i + 1].x - p[i].x;
    d.push(dx === 0 ? 0 : (p[i + 1].y - p[i].y) / dx);
  }
  const t: number[] = new Array(n);
  t[0] = d[0];
  t[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) {
      t[i] = 0;
    } else {
      const h0 = p[i].x - p[i - 1].x;
      const h1 = p[i + 1].x - p[i].x;
      const w1 = 2 * h1 + h0;
      const w2 = h1 + 2 * h0;
      t[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
    }
  }
  let s = `M${f(p[0].x)},${f(p[0].y)}`;
  for (let i = 0; i < n - 1; i++) {
    const third = (p[i + 1].x - p[i].x) / 3;
    s += `C${f(p[i].x + third)},${f(p[i].y + third * t[i])} ${f(p[i + 1].x - third)},${f(p[i + 1].y - third * t[i + 1])} ${f(p[i + 1].x)},${f(p[i + 1].y)}`;
  }
  return s;
}

const STEPS = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];

// The top of the y axis and its gridlines: a round number a little above
// the busiest day, split in two whole steps (0, step, top). Counts are
// whole numbers, so a step never is a fraction.
export function niceScale(max: number): { top: number; ticks: number[] } {
  const raw = Math.max(1, Math.ceil(max)) / 2;
  let step = 1;
  if (raw > 1) {
    const mag = 10 ** Math.floor(Math.log10(raw));
    step = 10 * mag;
    for (const m of STEPS) {
      const s = m * mag;
      if (s >= raw && Number.isInteger(s)) {
        step = s;
        break;
      }
    }
  }
  return { top: step * 2, ticks: [0, step, step * 2] };
}

// Which points get a date under the chart: the first, the last and a few
// evenly between them, fewer when the chart is narrow.
export function xLabelIndexes(count: number, labels: number): number[] {
  if (count <= 0) return [];
  if (count === 1 || labels <= 1) return [count - 1];
  const k = Math.min(labels, count);
  const out = new Set<number>();
  for (let i = 0; i < k; i++) out.add(Math.round((i * (count - 1)) / (k - 1)));
  return [...out];
}

// Short, readable numbers for the y labels: 1200 reads 1.2K.
export function shortCount(v: number): string {
  if (v >= 1_000_000) return `${Math.round(v / 100_000) / 10}M`;
  if (v >= 1_000) return `${Math.round(v / 100) / 10}K`;
  return v.toLocaleString("en-US");
}
