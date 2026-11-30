import { describe, expect, it } from "vitest";
import { dueOnDays, formatTaskDueFor, isValidTimeZone, taskInZone, taskOnClock } from "./tasks";

const day = (d: string) => new Date(`${d}T00:00:00Z`);
const task = (d: string, time: string | null, timezone: string) => ({ dueDate: day(d), dueTime: time, timezone });

describe("taskInZone", () => {
  it("shows a time set in New York on a Los Angeles clock", () => {
    expect(taskInZone(task("2026-11-14", "14:00", "America/New_York"), "America/Los_Angeles")).toEqual({ day: "2026-11-14", time: "11:00" });
  });

  it("moves the day when the time crosses midnight", () => {
    // 23:30 in New York is 05:30 the next morning in Belgrade.
    expect(taskInZone(task("2026-11-14", "23:30", "America/New_York"), "Europe/Belgrade")).toEqual({ day: "2026-11-15", time: "05:30" });
    // 01:00 in Tokyo is 11:00 the day before in New York.
    expect(taskInZone(task("2026-11-15", "01:00", "Asia/Tokyo"), "America/New_York")).toEqual({ day: "2026-11-14", time: "11:00" });
  });

  it("leaves a task with no time on its own day for everyone", () => {
    expect(taskInZone(task("2026-11-15", null, "Asia/Tokyo"), "America/Los_Angeles")).toEqual({ day: "2026-11-15", time: null });
  });

  it("keeps the time as typed in the same zone, or when the task has no zone", () => {
    expect(taskInZone(task("2026-11-14", "14:00", "America/New_York"), "America/New_York")).toEqual({ day: "2026-11-14", time: "14:00" });
    expect(taskInZone({ dueDate: day("2026-11-14"), dueTime: "14:00" }, "Europe/Belgrade")).toEqual({ day: "2026-11-14", time: "14:00" });
    expect(taskInZone({ dueDate: "2026-11-14", dueTime: "09:05", timezone: "UTC" }, "Europe/Belgrade")).toEqual({ day: "2026-11-14", time: "10:05" });
  });

  it("reads an unknown zone as UTC", () => {
    expect(taskInZone(task("2026-11-14", "12:00", "Mars/Base"), "Europe/Belgrade")).toEqual({ day: "2026-11-14", time: "13:00" });
  });

  it("uses the offsets of the task's day, not today's", () => {
    // The US moves its clocks on March 8, 2026, the UK only on March 29.
    expect(taskInZone(task("2026-03-02", "09:00", "America/New_York"), "Europe/London")).toEqual({ day: "2026-03-02", time: "14:00" });
    expect(taskInZone(task("2026-03-09", "09:00", "America/New_York"), "Europe/London")).toEqual({ day: "2026-03-09", time: "13:00" });
    // Europe goes back on October 25, the US on November 1.
    expect(taskInZone(task("2026-10-28", "15:00", "Europe/Belgrade"), "America/New_York")).toEqual({ day: "2026-10-28", time: "10:00" });
    expect(taskInZone(task("2026-11-04", "15:00", "Europe/Belgrade"), "America/New_York")).toEqual({ day: "2026-11-04", time: "09:00" });
  });

  it("handles the hour that's skipped or repeated when the clocks change", () => {
    // 02:30 never happens in New York on March 8: it moves on to 03:30 EDT.
    expect(taskInZone(task("2026-03-08", "02:30", "America/New_York"), "UTC")).toEqual({ day: "2026-03-08", time: "07:30" });
    // 01:30 happens twice on November 1: the first one, still EDT.
    expect(taskInZone(task("2026-11-01", "01:30", "America/New_York"), "UTC")).toEqual({ day: "2026-11-01", time: "05:30" });
  });
});

describe("taskOnClock", () => {
  it("gives the task with its day and time on the viewer's clock, once", () => {
    const t = { id: "t1", ...task("2026-11-15", "01:00", "Asia/Tokyo") };
    const local = taskOnClock(t, "America/New_York");
    expect(local).toEqual({ id: "t1", dueDate: day("2026-11-14"), dueTime: "11:00", timezone: "America/New_York" });
    expect(taskOnClock(local, "America/New_York")).toEqual(local);
    expect(t.dueTime).toBe("01:00");
  });
});

describe("dueOnDays", () => {
  it("reads timed tasks two days wider than the days asked for", () => {
    expect(dueOnDays({ gte: day("2026-11-14"), lt: day("2026-11-15") })).toEqual({
      OR: [
        { dueTime: null, dueDate: { gte: day("2026-11-14"), lt: day("2026-11-15") } },
        { dueTime: { not: null }, dueDate: { gte: day("2026-11-12"), lt: day("2026-11-17") } },
      ],
    });
    expect(dueOnDays({ lt: day("2026-11-15") }).OR[1]).toEqual({ dueTime: { not: null }, dueDate: { lt: day("2026-11-17") } });
  });
});

describe("formatTaskDueFor", () => {
  it("shows the time on the person's clock when their zone is known", () => {
    expect(formatTaskDueFor(task("2026-11-12", "14:00", "America/New_York"), "America/Los_Angeles")).toBe("Thu, Nov 12 · 11:00");
    expect(formatTaskDueFor(task("2026-11-12", "23:30", "America/New_York"), "Europe/Belgrade")).toBe("Fri, Nov 13 · 05:30");
  });

  it("names the zone when theirs isn't known", () => {
    expect(formatTaskDueFor(task("2026-11-12", "14:00", "America/New_York"), null)).toBe("Thu, Nov 12 · 14:00 EST");
    expect(formatTaskDueFor(task("2026-07-09", "14:00", "America/New_York"), null)).toBe("Thu, Jul 9 · 14:00 EDT");
  });

  it("leaves a day with no time as it is", () => {
    expect(formatTaskDueFor(task("2026-11-12", null, "America/New_York"), null)).toBe("Thu, Nov 12");
    expect(formatTaskDueFor(task("2026-11-12", null, "Asia/Tokyo"), "America/Los_Angeles")).toBe("Thu, Nov 12");
  });
});

describe("isValidTimeZone", () => {
  it("knows a zone once it's been used, and still turns down ones that don't exist", () => {
    expect(isValidTimeZone("Pacific/Chatham")).toBe(true);
    taskInZone(task("2026-11-12", "14:00", "Pacific/Chatham"), "UTC");
    expect(isValidTimeZone("Pacific/Chatham")).toBe(true);
    expect(isValidTimeZone("Mars/Base")).toBe(false);
    expect(isValidTimeZone("")).toBe(false);
  });
});
