import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";

// Call minutes used this month, counted from the calls themselves (nothing
// is stored per call, see plans.ts for what they're measured against).
// Months run on UTC, from the 1st at 00:00.

export function monthStart(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

// When this month's minutes start over.
export function nextMonthStart(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}

// A pasted transcript has no length in time: about this many characters make
// a minute of talk.
export const CHARS_PER_MINUTE = 1000;

// A start and end closer together than this are a timestamp, not a timed
// call (a transcript sent in is stamped with both at once), so the
// transcript says how long it was instead.
export const MIN_TIMED_SECONDS = 5;

// One call's minutes, each call rounded up to the whole minute: its recorded
// length, else from when it started to when it ended, else from how long its
// transcript is (at least a minute when there is one). The SQL below counts
// the same way.
export function callMinutes(call: { durationSec?: number | null; startedAt?: Date | null; endedAt?: Date | null; transcriptLength?: number | null }): number {
  if (call.durationSec && call.durationSec > 0) return Math.ceil(call.durationSec / 60);
  if (call.startedAt && call.endedAt) {
    const seconds = (call.endedAt.getTime() - call.startedAt.getTime()) / 1000;
    if (seconds >= MIN_TIMED_SECONDS) return Math.ceil(seconds / 60);
  }
  if (call.transcriptLength && call.transcriptLength > 0) return Math.max(1, Math.ceil(call.transcriptLength / CHARS_PER_MINUTE));
  return 0;
}

// The same rules in SQL. Only the transcript's length is read, never its text.
function minutesSql(table: "pc" | "c", withDuration: boolean): Prisma.Sql {
  const t = Prisma.raw(table);
  const span = Prisma.sql`EXTRACT(EPOCH FROM (${t}."endedAt" - ${t}."startedAt"))`;
  return Prisma.sql`CASE
    ${withDuration ? Prisma.sql`WHEN ${t}."durationSec" > 0 THEN CEIL(${t}."durationSec" / 60.0)` : Prisma.empty}
    WHEN ${t}."endedAt" IS NOT NULL AND ${span} >= ${Prisma.raw(String(MIN_TIMED_SECONDS))} THEN CEIL(${span} / 60.0)
    WHEN length(${t}."transcript") > 0 THEN GREATEST(1, CEIL(length(${t}."transcript") / ${Prisma.raw(`${CHARS_PER_MINUTE}.0`)}))
    ELSE 0
  END`;
}

// Phone calls (and desktop, uploaded, pasted and API-sent calls, which
// are all PhoneCall rows) once written up, in the month they were written up.
// Only a call with a transcript: one another dialer logged through the API
// with just its outcome (logCallOutcome, "no answer, 28 s") is saved as
// written up, but SealMe heard and wrote up nothing, so it uses no minutes.
// Exported for the Dashboard's chart (minutes per day): use it with the
// table aliased pc, under the same status and transcript conditions.
export const PHONE_CALL_MINUTES = minutesSql("pc", true);

// Recordings on a deal (Call rows), in the month they started. Most are a
// copy: each proposal and contract made from a phone call gets that call's
// transcript as a Call row of its own (buildDealFromCall), and the call is
// already counted above. The deal's link to its call can't tell the copies:
// deleting the call or its lead only clears the link, the copies stay, and
// the call would then count once per document. So only the two kinds of
// Call row that are a call of their own count: a deal sent in through the
// API with its transcript (v1/deals, source api, no phone call behind it),
// and a call continued on a deal ("Continue call"), which always has its
// own upload token (mintLocalCaptureToken). A copy is never either, and
// tokens are never deleted.
const DEAL_CALL_MINUTES = minutesSql("c", false);
const NOT_A_COPY = Prisma.sql`(c."source" = 'api' OR EXISTS (SELECT 1 FROM "LocalCaptureToken" t WHERE t."callId" = c."id"))`;

export async function minutesUsedThisMonth(workspaceId: string, now: Date = new Date()): Promise<number> {
  const since = monthStart(now);
  const rows = await prisma.$queryRaw<{ minutes: number }[]>`
    SELECT
      (SELECT COALESCE(SUM(${PHONE_CALL_MINUTES}), 0)::int
         FROM "PhoneCall" pc
        WHERE pc."workspaceId" = ${workspaceId}
          AND pc."status" = 'processed'
          AND length(pc."transcript") > 0
          AND COALESCE(pc."processedAt", pc."updatedAt") >= ${since})
    + (SELECT COALESCE(SUM(${DEAL_CALL_MINUTES}), 0)::int
         FROM "Call" c
         JOIN "Deal" d ON d."id" = c."dealId"
        WHERE d."workspaceId" = ${workspaceId}
          AND ${NOT_A_COPY}
          AND c."startedAt" >= ${since}) AS "minutes"
  `;
  return Number(rows[0]?.minutes ?? 0);
}

// Every workspace's minutes since a date, in one query, for the admin table.
export async function minutesUsedByWorkspace(since: Date): Promise<Map<string, number>> {
  const rows = await prisma.$queryRaw<{ workspaceId: string; minutes: number }[]>`
    SELECT u."workspaceId", SUM(u."minutes")::int AS "minutes"
    FROM (
      SELECT pc."workspaceId", ${PHONE_CALL_MINUTES} AS "minutes"
        FROM "PhoneCall" pc
       WHERE pc."status" = 'processed'
         AND length(pc."transcript") > 0
         AND COALESCE(pc."processedAt", pc."updatedAt") >= ${since}
      UNION ALL
      SELECT d."workspaceId", ${DEAL_CALL_MINUTES} AS "minutes"
        FROM "Call" c
        JOIN "Deal" d ON d."id" = c."dealId"
       WHERE ${NOT_A_COPY}
         AND c."startedAt" >= ${since}
    ) u
    GROUP BY u."workspaceId"
  `;
  return new Map(rows.map((r) => [r.workspaceId, Number(r.minutes)]));
}
