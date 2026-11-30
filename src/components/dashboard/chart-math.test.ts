import { describe, expect, it } from "vitest";
import { monotonePath, niceScale, shortCount, xLabelIndexes } from "./chart-math";

// Every y the path passes through or bends toward, from its M and C commands.
const ys = (d: string) => [...d.matchAll(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)].map((m) => Number(m[2]));

describe("monotonePath", () => {
  it("draws nothing for no points and a single move for one", () => {
    expect(monotonePath([])).toBe("");
    expect(monotonePath([{ x: 5, y: 7 }])).toBe("M5,7");
  });

  it("goes through every point, one curve between each pair", () => {
    const d = monotonePath([
      { x: 0, y: 10 },
      { x: 10, y: 0 },
      { x: 20, y: 5 },
    ]);
    expect(d.startsWith("M0,10")).toBe(true);
    expect(d.match(/C/g)).toHaveLength(2);
    expect(d).toContain(" 10,0C");
    expect(d.endsWith(" 20,5")).toBe(true);
  });

  it("never swings past the points: a quiet day stays on the baseline", () => {
    // y grows downward in SVG: 100 is the baseline (no calls), 0 the busiest day.
    const pts = [0, 0, 8, 0, 0, 3, 0].map((v, i) => ({ x: i * 10, y: 100 - v * 10 }));
    const all = ys(monotonePath(pts));
    expect(Math.max(...all)).toBeLessThanOrEqual(100);
    expect(Math.min(...all)).toBeGreaterThanOrEqual(20);
  });
});

describe("niceScale", () => {
  it("rounds the top up to a whole step a little above the busiest day", () => {
    expect(niceScale(0)).toEqual({ top: 2, ticks: [0, 1, 2] });
    expect(niceScale(5)).toEqual({ top: 6, ticks: [0, 3, 6] });
    expect(niceScale(37)).toEqual({ top: 40, ticks: [0, 20, 40] });
    expect(niceScale(130)).toEqual({ top: 160, ticks: [0, 80, 160] });
    expect(niceScale(1999)).toEqual({ top: 2000, ticks: [0, 1000, 2000] });
  });

  it("always leaves room for the busiest day with whole-number steps", () => {
    for (let max = 0; max <= 500; max++) {
      const { top, ticks } = niceScale(max);
      expect(top).toBeGreaterThanOrEqual(max);
      expect(ticks.every(Number.isInteger)).toBe(true);
    }
  });
});

describe("xLabelIndexes", () => {
  it("spreads the dates from the first day to the last", () => {
    expect(xLabelIndexes(30, 5)).toEqual([0, 7, 15, 22, 29]);
    expect(xLabelIndexes(30, 3)).toEqual([0, 15, 29]);
  });

  it("copes with fewer points than labels", () => {
    expect(xLabelIndexes(0, 5)).toEqual([]);
    expect(xLabelIndexes(1, 5)).toEqual([0]);
    expect(xLabelIndexes(2, 5)).toEqual([0, 1]);
  });
});

describe("shortCount", () => {
  it("keeps the y labels short", () => {
    expect(shortCount(40)).toBe("40");
    expect(shortCount(1200)).toBe("1.2K");
    expect(shortCount(2_500_000)).toBe("2.5M");
  });
});
