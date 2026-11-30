import { isTelnyxConfigured } from "@/lib/telnyx";

// Calls through the SealMe number (Telnyx) are hidden: calls come in from
// the desktop app, the iPhone app, or as an upload or a pasted transcript.
// The code stays so it can come back, and this one switch brings it back:
// PHONE_CALLS_ENABLED=1 on top of the Telnyx keys. Every place that offers
// a call through SealMe (the Call button, the rep's number in Settings, the
// setup guide, the Telnyx webhook) asks this, never isTelnyxConfigured.
export function phoneCallsEnabled(): boolean {
  return process.env.PHONE_CALLS_ENABLED === "1" && isTelnyxConfigured();
}

// What a server action says when it's asked to call while calls are off.
export const PHONE_CALLS_OFF = "Calls through SealMe are turned off. Record the call in the SealMe app, or upload it after";
