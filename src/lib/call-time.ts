// When a call happened, as the browser guesses it and the server checks it.
// Plain functions with no server code, so a client component can use them.

// A call can't have happened before this, or more than a few minutes from
// now (a computer's clock can be a little off).
export const EARLIEST_CALL_MS = Date.UTC(2000, 0, 1);
export const CLOCK_SLACK_MS = 5 * 60 * 1000;

// When a recording's call started: a file is usually saved when the call
// ends, so its length before that. A file with no usable time (none, or
// later than now) says nothing, and it's now. Never an invalid date: the
// Calls page turns it into an ISO time after the file is transcribed, and
// a bad length mustn't throw that away.
export function recordingCallTime(lastModified: number, seconds: number, now: number): Date {
  if (!Number.isFinite(lastModified) || lastModified <= 0 || lastModified > now) return new Date(now);
  const at = new Date(lastModified - (Number.isFinite(seconds) && seconds > 0 ? seconds : 0) * 1000);
  return Number.isNaN(at.getTime()) ? new Date(now) : at;
}

// A call time a browser sent (an ISO time), when it can be one: a real
// time, not before 2000 and at most a few minutes ahead, which counts as
// now. Anything else is null, for the caller to decide what that means.
export function plausibleCallTime(raw: unknown, now: number): Date | null {
  const at = typeof raw === "string" && raw.trim() ? new Date(raw.trim()).getTime() : Number.NaN;
  if (!Number.isFinite(at) || at < EARLIEST_CALL_MS || at > now + CLOCK_SLACK_MS) return null;
  return new Date(Math.min(at, now));
}
