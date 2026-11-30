"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireProspecting } from "@/lib/prospecting";
import { leadAccess } from "@/lib/lead-visibility";
import { isExtractionConfigured } from "@/lib/extract-deal";
import { dropRecording, runCallProcessing } from "@/lib/call-inbox";
import { cookieTimeZone } from "@/lib/viewer-time";
import { isValidTimeZone } from "@/lib/tasks";
import { plausibleCallTime } from "@/lib/call-time";
import { NEW_LEAD_NAME } from "@/lib/cold-call";

const MAX_CHARS = 100_000;

// Where the Notes page's calls come from: a recording or a pasted transcript
// someone sent in on purpose, or a meeting recorded in the iPhone app.
const NOTES_SOURCES = new Set(["upload", "paste", "app"]);

// Whose calls someone may act on: their own, or everyone's for people who
// see all deals or run the team.
async function callScope() {
  const workspace = await requireProspecting();
  const access = await leadAccess();
  const seesAll = access.canViewAll || access.canAssign;
  return { workspace, access, callWhere: { workspaceId: workspace.id, ...(seesAll ? {} : { userId: access.userId }) } };
}

// A recording uploaded on the Calls page, already transcribed in the
// browser, lands in the inbox like a phone call would. startedAt is when the
// call happened, guessed from the file on the browser; nobody can fix that
// by hand, so one that can't be right is now instead of an error.
export async function addUploadedCall(input: { transcript: string; seconds: number; startedAt?: string }): Promise<void> {
  const { workspace, access } = await callScope();
  const transcript = typeof input.transcript === "string" ? input.transcript.trim() : "";
  if (!transcript) throw new Error("That recording has no transcript");
  if (transcript.length > MAX_CHARS) throw new Error("That recording is too long. Upload one call at a time");
  const seconds = Number.isFinite(input.seconds) && input.seconds > 0 ? Math.round(input.seconds) : null;
  const now = Date.now();
  const startedAt = plausibleCallTime(input.startedAt, now) ?? new Date(now);

  await prisma.phoneCall.create({
    data: {
      workspaceId: workspace.id,
      userId: access.userId,
      source: "upload",
      status: "pending",
      transcript,
      durationSec: seconds,
      sttSeconds: seconds,
      startedAt,
    },
  });
  revalidatePath("/calls");
}

// "Process": ties the call to a lead, then the work happens in the
// background (see runCallProcessing). The call always gets notes. The mode
// is the inbox's pick for the contract: "notes" is no contract, "sales" is
// notes and a contract ("cold" from an older call means notes only too).
// Without a pick the call keeps what it asked for. A proposal asked for at
// Start a call, and the template the call was started with, are kept either
// way: "Process again" never drops what the rep asked for. leadId "new"
// makes a lead that the call then names. Also retries a failed call.
export async function processCall(callId: string, input: { leadId: string; mode?: string; force?: boolean }): Promise<void> {
  const { workspace, access, callWhere } = await callScope();
  if (!isExtractionConfigured()) throw new Error("Call processing isn't set up");
  const picked = input.mode === "cold" || input.mode === "sales" || input.mode === "notes" ? input.mode : null;

  // A lead can have any number of calls, proposals and contracts: a new
  // one is named by the call, and a client's call stacks under the client.
  const lead =
    input.leadId === "new"
      ? await prisma.lead.create({ data: { workspaceId: workspace.id, ownerId: access.userId, name: NEW_LEAD_NAME, source: "call" }, select: { id: true } })
      : await prisma.lead.findFirst({ where: { id: input.leadId, workspaceId: workspace.id, AND: [access.where] }, select: { id: true } });
  if (!lead) throw new Error("Pick a lead for this call");

  // "Process again" on notes that couldn't be written up: written up
  // whatever its length or voices, the way Start a call sends it in the
  // first place (see saveCall in deals/new), so one voice in the room
  // doesn't get it set aside this time round. A phone or dialer call still
  // gets the voicemail check its first pass had.
  const before = await prisma.phoneCall.findFirst({ where: { ...callWhere, id: callId }, select: { status: true, mode: true, source: true, user: { select: { timezone: true } } } });
  const force = input.force || (before?.mode === "notes" && before.status === "failed" && NOTES_SOURCES.has(before.source));

  // Notes calls keep their mode, which is what tells them apart on a try
  // again: what they make is up to the ticks alone.
  const contract = picked ? { wantsContract: picked === "sales", ...(before?.mode === "notes" ? {} : { mode: picked }) } : {};
  const allowed = input.force ? ["pending", "failed", "skipped"] : ["pending", "failed"];
  const { count } = await prisma.phoneCall.updateMany({
    where: { ...callWhere, id: callId, status: { in: allowed } },
    data: { status: "processing", leadId: lead.id, ...contract },
  });
  if (count === 0) throw new Error("That call was already handled");

  // What was said on the call ("next Tuesday") is read on the rep's clock,
  // whoever clicks Process: a manager elsewhere still gets the rep's days.
  // A call with no rep, or no saved zone, goes by the clicker's.
  const repZone = before?.user?.timezone;
  const timeZone = repZone && isValidTimeZone(repZone) ? repZone : await cookieTimeZone();
  after(() => runCallProcessing(callId, timeZone, { force }));
  revalidatePath("/calls");
}

// "Discard": nothing is processed, nothing is charged, and the transcript
// (or the phone recording at Telnyx) is gone.
export async function discardCall(callId: string): Promise<void> {
  const { callWhere } = await callScope();
  const call = await prisma.phoneCall.findFirst({ where: { ...callWhere, id: callId }, select: { telnyxRecordingId: true } });
  const { count } = await prisma.phoneCall.updateMany({
    where: { ...callWhere, id: callId, status: { in: ["pending", "failed"] } },
    data: { status: "discarded", transcript: null, summary: null, telnyxRecordingId: null },
  });
  if (count === 0) throw new Error("That call was already handled");
  if (call?.telnyxRecordingId) after(() => dropRecording(call.telnyxRecordingId, callId));
  revalidatePath("/calls");
}
