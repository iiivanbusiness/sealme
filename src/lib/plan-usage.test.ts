import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@/generated/prisma/client";

const { db } = vi.hoisted(() => ({ db: { $queryRaw: vi.fn() } }));
vi.mock("@/lib/db", () => ({ prisma: db }));

import { callMinutes, minutesUsedByWorkspace, minutesUsedThisMonth, monthStart, nextMonthStart } from "./plan-usage";

// The query as Postgres gets it: the tagged template put back together.
function sentQuery(call = 0) {
  const [strings, ...values] = db.$queryRaw.mock.calls[call] as [TemplateStringsArray, ...unknown[]];
  const query = Prisma.sql(strings, ...values);
  return { text: query.sql.replace(/\s+/g, " "), values: query.values };
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("The month minutes are counted in", () => {
  it("starts on the 1st at midnight UTC", () => {
    expect(monthStart(new Date("2026-11-26T22:30:00Z"))).toEqual(new Date("2026-11-01T00:00:00Z"));
    expect(monthStart(new Date("2026-11-01T00:00:00Z"))).toEqual(new Date("2026-11-01T00:00:00Z"));
  });

  it("starts over on the 1st of the next month, across a year too", () => {
    expect(nextMonthStart(new Date("2026-11-26T22:30:00Z"))).toEqual(new Date("2026-12-01T00:00:00Z"));
    expect(nextMonthStart(new Date("2026-12-31T23:59:59Z"))).toEqual(new Date("2027-01-01T00:00:00Z"));
  });
});

describe("A call's minutes", () => {
  const at = new Date("2026-11-10T15:00:00Z");
  const after = (seconds: number) => new Date(at.getTime() + seconds * 1000);

  it("are its recorded length, rounded up to the minute", () => {
    expect(callMinutes({ durationSec: 60 })).toBe(1);
    expect(callMinutes({ durationSec: 61 })).toBe(2);
    expect(callMinutes({ durationSec: 1 })).toBe(1);
    expect(callMinutes({ durationSec: 600, startedAt: at, endedAt: after(1800), transcriptLength: 90000 })).toBe(10);
  });

  it("without a length, run from when it started to when it ended", () => {
    expect(callMinutes({ durationSec: null, startedAt: at, endedAt: after(150) })).toBe(3);
    expect(callMinutes({ durationSec: 0, startedAt: at, endedAt: after(150), transcriptLength: 50000 })).toBe(3);
  });

  it("without either, come from the transcript, about 1,000 characters a minute and at least one", () => {
    expect(callMinutes({ transcriptLength: 2500 })).toBe(3);
    expect(callMinutes({ transcriptLength: 40 })).toBe(1);
    // Stamped with the same moment twice: that's not how long it was.
    expect(callMinutes({ startedAt: at, endedAt: at, transcriptLength: 12000 })).toBe(12);
    expect(callMinutes({ startedAt: at, endedAt: after(1), transcriptLength: 12000 })).toBe(12);
  });

  it("are none with nothing to go on", () => {
    expect(callMinutes({})).toBe(0);
    expect(callMinutes({ startedAt: at, endedAt: null, transcriptLength: 0 })).toBe(0);
  });
});

describe("Minutes used this month", () => {
  it("counts written-up phone calls and deal recordings for the workspace, from the 1st", async () => {
    db.$queryRaw.mockResolvedValue([{ minutes: 42 }]);

    expect(await minutesUsedThisMonth("w1", new Date("2026-11-26T12:00:00Z"))).toBe(42);

    const { text, values } = sentQuery();
    expect(text).toContain(`FROM "PhoneCall" pc`);
    expect(text).toContain(`pc."status" = 'processed'`);
    expect(text).toContain(`COALESCE(pc."processedAt", pc."updatedAt") >=`);
    expect(text).toContain(`FROM "Call" c JOIN "Deal" d ON d."id" = c."dealId"`);
    expect(text).toContain(`c."startedAt" >=`);
    expect(values).toEqual(["w1", new Date("2026-11-01T00:00:00Z"), "w1", new Date("2026-11-01T00:00:00Z")]);
  });

  it("leaves out a call another dialer logged with just its outcome", async () => {
    db.$queryRaw.mockResolvedValue([{ minutes: 0 }]);
    await minutesUsedThisMonth("w1");

    // "no answer, 28 s" through the API is saved as written up, with no
    // transcript: SealMe heard nothing, so its 28 s use no minutes.
    const { text } = sentQuery();
    expect(text).toContain(`pc."status" = 'processed' AND length(pc."transcript") > 0 AND COALESCE(pc."processedAt", pc."updatedAt") >=`);
  });

  it("counts only deal recordings that are calls of their own, never a copy of a phone call", async () => {
    db.$queryRaw.mockResolvedValue([{ minutes: 0 }]);
    await minutesUsedThisMonth("w1");

    // A deal sent in through the API, or a call continued on a deal ("Continue
    // call" gives its Call row an upload token). A proposal or contract made
    // from a phone call holds a copy of it that is neither, and still isn't
    // counted once the call or its lead is deleted and the deal loses its link.
    const { text } = sentQuery();
    expect(text).toContain(`AND (c."source" = 'api' OR EXISTS (SELECT 1 FROM "LocalCaptureToken" t WHERE t."callId" = c."id")) AND c."startedAt" >=`);
    expect(text).not.toContain(`"phoneCallId"`);
  });

  it("rounds each call up and reads only how long a transcript is, never its text", async () => {
    db.$queryRaw.mockResolvedValue([{ minutes: 0 }]);
    await minutesUsedThisMonth("w1");

    const { text } = sentQuery();
    expect(text).toContain(`CEIL(pc."durationSec" / 60.0)`);
    expect(text).toContain(`CEIL(EXTRACT(EPOCH FROM (c."endedAt" - c."startedAt")) / 60.0)`);
    expect(text).toContain(`GREATEST(1, CEIL(length(pc."transcript") / 1000.0))`);
    expect(text.replace(/length\((pc|c)\."transcript"\)/g, "")).not.toContain(`"transcript"`);
  });

  it("is 0 when nothing came back", async () => {
    db.$queryRaw.mockResolvedValue([]);
    expect(await minutesUsedThisMonth("w1")).toBe(0);
  });
});

describe("Minutes used by every workspace", () => {
  it("comes from one query, grouped by workspace", async () => {
    db.$queryRaw.mockResolvedValue([
      { workspaceId: "w1", minutes: 120 },
      { workspaceId: "w2", minutes: 7 },
    ]);
    const since = new Date("2026-11-01T00:00:00Z");

    const used = await minutesUsedByWorkspace(since);

    expect(db.$queryRaw).toHaveBeenCalledTimes(1);
    expect(used).toEqual(new Map([["w1", 120], ["w2", 7]]));
    const { text, values } = sentQuery();
    expect(text).toContain("UNION ALL");
    expect(text).toContain(`GROUP BY u."workspaceId"`);
    // The same calls as for one workspace: no outcome-only logs, no copies.
    expect(text).toContain(`pc."status" = 'processed' AND length(pc."transcript") > 0 AND COALESCE(pc."processedAt", pc."updatedAt") >=`);
    expect(text).toContain(`WHERE (c."source" = 'api' OR EXISTS (SELECT 1 FROM "LocalCaptureToken" t WHERE t."callId" = c."id")) AND c."startedAt" >=`);
    expect(text).not.toContain(`"phoneCallId"`);
    expect(values).toEqual([since, since]);
  });
});
