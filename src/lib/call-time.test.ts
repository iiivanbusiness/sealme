import { describe, expect, it } from "vitest";
import { plausibleCallTime, recordingCallTime } from "./call-time";

describe("When a recording's call was, guessed from its file", () => {
  const now = Date.parse("2026-11-21T15:00:00Z");

  it("is the file's time less the call's length, since a file is saved when the call ends", () => {
    expect(recordingCallTime(Date.parse("2026-11-10T14:00:00Z"), 1800, now)).toEqual(new Date("2026-11-10T13:30:00Z"));
    // Before the length is known: the file's own time.
    expect(recordingCallTime(Date.parse("2026-11-10T14:00:00Z"), 0, now)).toEqual(new Date("2026-11-10T14:00:00Z"));
  });

  it("is now when the file has no usable time", () => {
    for (const lastModified of [0, Number.NaN, now + 60_000]) expect(recordingCallTime(lastModified, 1800, now)).toEqual(new Date(now));
  });

  it("is never an invalid date, whatever length comes back", () => {
    const saved = Date.parse("2026-11-10T14:00:00Z");
    // No usable length: the file's own time.
    for (const seconds of [Number.NaN, Number.POSITIVE_INFINITY, -60]) expect(recordingCallTime(saved, seconds, now)).toEqual(new Date(saved));
    // A length that would land outside any date: now.
    expect(recordingCallTime(saved, 1e14, now)).toEqual(new Date(now));
    expect(() => recordingCallTime(saved, 1e14, now).toISOString()).not.toThrow();
  });
});

describe("A call time sent by a browser", () => {
  const now = Date.parse("2026-11-21T15:00:00Z");

  it("is kept when it's a real time in the past, even days back", () => {
    expect(plausibleCallTime("2026-11-10T13:30:00.000Z", now)).toEqual(new Date("2026-11-10T13:30:00Z"));
  });

  it("counts as now when it's a few minutes ahead, since a clock can be a little off", () => {
    expect(plausibleCallTime(new Date(now + 4 * 60_000).toISOString(), now)).toEqual(new Date(now));
  });

  it("is nothing when it's missing, not a time, too far ahead or before 2000", () => {
    for (const raw of [undefined, null, "", "  ", "soon", 1_700_000_000_000, new Date(now + 10 * 60_000).toISOString(), "1999-12-31T23:59:00Z"]) {
      expect(plausibleCallTime(raw, now)).toBeNull();
    }
  });
});
