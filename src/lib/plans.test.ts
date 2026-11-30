import { describe, expect, it } from "vitest";
import {
  EXTRA_MINUTE_USD,
  FREE_MINUTES,
  PLANS,
  extraMinutesPrice,
  formatMinutes,
  formatPrice,
  mergeRequestNote,
  parsePlanRequest,
  planKey,
  planOf,
  planRequestNote,
  planWarning,
  requestNote,
  requestedChange,
  usageLevel,
  usagePercent,
} from "./plans";

describe("The plans", () => {
  it("are what the owner set: Starter 300 minutes for $27.99, Pro 1,000 for $89.99, extra minutes $0.09", () => {
    expect(PLANS.Starter).toMatchObject({ minutes: 300, priceUsd: 27.99 });
    expect(PLANS.Pro).toMatchObject({ minutes: 1000, priceUsd: 89.99 });
    expect(EXTRA_MINUTE_USD).toBe(0.09);
    expect(FREE_MINUTES).toBe(300);
  });

  it("read anything that isn't Starter, Pro or Custom as Free, like the old default Growth", () => {
    expect(planKey("Starter")).toBe("Starter");
    expect(planKey("Pro")).toBe("Pro");
    expect(planKey("Custom")).toBe("Custom");
    expect(planKey("Free")).toBe("Free");
    expect(planKey("Growth")).toBe("Free");
    expect(planKey("pro")).toBe("Free");
    expect(planKey(null)).toBe("Free");
  });
});

describe("A workspace's plan", () => {
  it("gives Free 300 minutes, whatever the old limit column says", () => {
    expect(planOf({ plan: "Growth", customMinutes: 15, bonusMinutes: 0 })).toEqual({ key: "Free", name: "Free", monthlyMinutes: 300, bonusMinutes: 0, allowance: 300 });
  });

  it("gives Starter and Pro their own minutes, plus what was bought this month", () => {
    expect(planOf({ plan: "Starter", customMinutes: 15, bonusMinutes: 0 }).allowance).toBe(300);
    expect(planOf({ plan: "Pro", customMinutes: 15, bonusMinutes: 250 })).toEqual({ key: "Pro", name: "Pro", monthlyMinutes: 1000, bonusMinutes: 250, allowance: 1250 });
  });

  it("gives Custom the minutes the admin set", () => {
    expect(planOf({ plan: "Custom", customMinutes: 5000, bonusMinutes: 100 })).toMatchObject({ key: "Custom", monthlyMinutes: 5000, allowance: 5100 });
  });

  it("never counts a negative number of minutes", () => {
    expect(planOf({ plan: "Custom", customMinutes: -10, bonusMinutes: -5 })).toMatchObject({ monthlyMinutes: 0, bonusMinutes: 0, allowance: 0 });
  });
});

describe("Extra minutes", () => {
  it("cost $0.09 each, rounded to cents", () => {
    expect(extraMinutesPrice(100)).toBe(9);
    expect(extraMinutesPrice(500)).toBe(45);
    expect(extraMinutesPrice(333)).toBe(29.97);
    expect(extraMinutesPrice(100000)).toBe(9000);
  });

  it("show as prices, always with cents", () => {
    expect(formatPrice(27.99)).toBe("$27.99");
    expect(formatPrice(45)).toBe("$45.00");
    expect(formatPrice(9000)).toBe("$9,000.00");
  });
});

describe("Minutes", () => {
  it("read as a count", () => {
    expect(formatMinutes(1)).toBe("1 minute");
    expect(formatMinutes(1000)).toBe("1,000 minutes");
  });
});

describe("How close a workspace is to its minutes", () => {
  it("is ok under 80%", () => {
    expect(usageLevel(0, 300)).toBe("ok");
    expect(usageLevel(239, 300)).toBe("ok");
  });

  it("is near from 80% up to the whole allowance", () => {
    expect(usageLevel(240, 300)).toBe("near");
    expect(usageLevel(299, 300)).toBe("near");
    expect(usageLevel(300, 300)).toBe("near");
  });

  it("is over once more than the allowance is used", () => {
    expect(usageLevel(301, 300)).toBe("over");
  });

  it("with no minutes at all, is over as soon as anything is used", () => {
    expect(usageLevel(0, 0)).toBe("ok");
    expect(usageLevel(1, 0)).toBe("over");
  });

  it("fills the bar up to 100%, never past it", () => {
    expect(usagePercent(150, 300)).toBe(50);
    expect(usagePercent(450, 300)).toBe(100);
    expect(usagePercent(0, 0)).toBe(0);
    expect(usagePercent(3, 0)).toBe(100);
  });
});

describe("A plan request", () => {
  it("takes Starter or Pro", () => {
    expect(parsePlanRequest("Starter", null)).toEqual({ kind: "Starter" });
    expect(parsePlanRequest("Pro", "")).toEqual({ kind: "Pro" });
  });

  it("takes a whole number of extra minutes from 50 to 100,000", () => {
    expect(parsePlanRequest("minutes", "500")).toEqual({ kind: "minutes", minutes: 500 });
    expect(parsePlanRequest("minutes", " 50 ")).toEqual({ kind: "minutes", minutes: 50 });
    expect(parsePlanRequest("minutes", "100000")).toEqual({ kind: "minutes", minutes: 100000 });
  });

  it("turns down anything else", () => {
    for (const minutes of ["49", "100001", "12.5", "-100", "abc", "", null]) {
      expect(parsePlanRequest("minutes", minutes)).toHaveProperty("error");
    }
    expect(parsePlanRequest("Custom", null)).toHaveProperty("error");
    expect(parsePlanRequest("Free", null)).toHaveProperty("error");
    expect(parsePlanRequest(null, null)).toHaveProperty("error");
  });

  it("reads plainly for the admin", () => {
    expect(planRequestNote({ kind: "Pro" })).toBe("Pro plan: 1,000 minutes, $89.99/month");
    expect(planRequestNote({ kind: "Starter" })).toBe("Starter plan: 300 minutes, $27.99/month");
    expect(planRequestNote({ kind: "minutes", minutes: 500 })).toBe("Extra minutes: 500, $45.00, this month");
  });
});

const PRO = "Pro plan: 1,000 minutes, $89.99/month";
const STARTER = "Starter plan: 300 minutes, $27.99/month";

describe("Asking again while a request is still waiting", () => {
  it("adds minutes to a plan request, and a plan to a minutes request, plan first", () => {
    expect(mergeRequestNote(PRO, { kind: "minutes", minutes: 200 })).toBe(`${PRO}; Extra minutes: 200, $18.00, this month`);
    expect(mergeRequestNote("Extra minutes: 200, $18.00, this month", { kind: "Pro" })).toBe(`${PRO}; Extra minutes: 200, $18.00, this month`);
  });

  it("replaces only the part of the same kind", () => {
    const both = `${STARTER}; Extra minutes: 200, $18.00, this month`;
    expect(mergeRequestNote(both, { kind: "Pro" })).toBe(`${PRO}; Extra minutes: 200, $18.00, this month`);
    expect(mergeRequestNote(both, { kind: "minutes", minutes: 1500 })).toBe(`${STARTER}; Extra minutes: 1,500, $135.00, this month`);
    expect(mergeRequestNote(STARTER, { kind: "Pro" })).toBe(PRO);
    expect(mergeRequestNote("Extra minutes: 200, $18.00, this month", { kind: "minutes", minutes: 50 })).toBe("Extra minutes: 50, $4.50, this month");
  });

  it("replaces an old free text note, and starts fresh with none", () => {
    expect(mergeRequestNote("We need more calls", { kind: "Pro" })).toBe(PRO);
    expect(mergeRequestNote(null, { kind: "minutes", minutes: 500 })).toBe("Extra minutes: 500, $45.00, this month");
    expect(mergeRequestNote(undefined, { kind: "Starter" })).toBe(STARTER);
  });
});

describe("What a request asked for, read back on /admin", () => {
  it("is the plan or the minutes in its note", () => {
    expect(requestedChange(planRequestNote({ kind: "Pro" }))).toEqual({ plan: "Pro" });
    expect(requestedChange(planRequestNote({ kind: "Starter" }))).toEqual({ plan: "Starter" });
    expect(requestedChange(planRequestNote({ kind: "minutes", minutes: 2500 }))).toEqual({ minutes: 2500 });
  });

  it("is both when the note asks for both", () => {
    expect(requestedChange(`${PRO}; Extra minutes: 2,500, $225.00, this month`)).toEqual({ plan: "Pro", minutes: 2500 });
    expect(requestedChange(requestNote({ plan: "Starter", minutes: 100 }))).toEqual({ plan: "Starter", minutes: 100 });
  });

  it("is nothing for an old note or none", () => {
    expect(requestedChange("We need more calls")).toEqual({});
    expect(requestedChange("We need more calls. Extra minutes: 500, please")).toEqual({});
    expect(requestedChange(null)).toEqual({});
  });
});

describe("The Dashboard's warning", () => {
  it("stays away while there's room", () => {
    expect(planWarning(100, 300)).toBeNull();
  });

  it("says how many minutes are used once 80% are", () => {
    expect(planWarning(250, 300)).toBe("You've used 250 of 300 minutes this month.");
    expect(planWarning(300, 300)).toBe("You've used 300 of 300 minutes this month.");
  });

  it("says calls keep working once it's over", () => {
    expect(planWarning(1320, 1250)).toBe("You're over your 1,250 minutes this month. Calls keep working.");
  });
});
