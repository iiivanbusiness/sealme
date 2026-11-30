import { after, NextResponse } from "next/server";
import { callAction, deleteRecording, verifyTelnyxSignature, type TelnyxEvent } from "@/lib/telnyx";
import { handleTelnyxEvent } from "@/lib/telnyx-calls";
import { processPhoneCallAutomatically } from "@/lib/call-inbox";
import { phoneCallsEnabled } from "@/lib/phone-calls";
import { reportError } from "@/lib/error-report";

// Telnyx calls this for every event on the SealMe number's Voice API app
// (call.initiated, call.answered, call.hangup, call.recording.saved...);
// see telnyx-calls.ts for what each one does. Only while calls through
// SealMe are on (phone-calls.ts); off, every event is turned away below.
// Fails closed: an event that isn't signed with the account's key does
// nothing.

// A finished call is transcribed and written up after the response.
export const maxDuration = 300;

export async function POST(req: Request) {
  const body = await req.text();

  // Without the key there's no telling a real event from anyone who found
  // this URL, so nothing is done. Calls through SealMe can't be on without
  // it (phone-calls.ts), so Telnyx just gets its 200 and stops sending.
  const publicKey = process.env.TELNYX_PUBLIC_KEY;
  if (!publicKey) return NextResponse.json({ ok: true, ignored: true });
  const verified = verifyTelnyxSignature({
    body,
    signature: req.headers.get("telnyx-signature-ed25519"),
    timestamp: req.headers.get("telnyx-timestamp"),
    publicKey,
  });
  if (!verified) return NextResponse.json({ error: "Invalid signature" }, { status: 401 });

  let event: TelnyxEvent;
  try {
    event = JSON.parse(body) as TelnyxEvent;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (!phoneCallsEnabled()) {
    await turnAway(event);
    return NextResponse.json({ ok: true, ignored: true });
  }

  // Handled before answering: the caller is waiting on SealMe to pick up.
  // A failure is reported, not retried; a resent event could repeat a
  // command that already went through.
  try {
    const { processCallId } = await handleTelnyxEvent(event);
    if (processCallId) after(() => processPhoneCallAutomatically(processCallId));
  } catch (err) {
    await reportError(err, "Telnyx event", { event: event.data?.event_type ?? "unknown", callControlId: event.data?.payload?.call_control_id ?? null });
  }
  return NextResponse.json({ ok: true });
}

// Calls through SealMe are off (phone-calls.ts): nothing is answered,
// recorded or saved, and no call is written up. Someone dialing the SealMe
// number is turned away at once instead of ringing out. A leg SealMe dialed
// just before calls were turned off (the rep's phone, or the client) is hung
// up when it's picked up, since nothing will join it and it would sit on a
// silent, billed line. A recording that still comes in (a call that was live
// when calls were turned off) is deleted at Telnyx, since nothing will ever
// process it. All best effort: Telnyx still gets its 200, so it doesn't send
// the event again.
async function turnAway(event: TelnyxEvent): Promise<void> {
  const type = event.data?.event_type;
  const p = event.data?.payload;
  const id = p?.call_control_id;
  if (type === "call.initiated" && p?.direction === "incoming" && id) {
    await callAction(id, "reject", { cause: "CALL_REJECTED", command_id: `reject-${id}` }).catch(() => {});
  }
  if (type === "call.answered" && id) {
    await callAction(id, "hangup", { command_id: `off-hangup-${id}` }).catch(() => {});
  }
  if (type === "call.recording.saved" && p?.recording_id) {
    await deleteRecording(p.recording_id).catch(() => {});
  }
}
