import { NextResponse } from "next/server";
import { scheduleWebhookRetries } from "@/lib/webhooks";
import { loadViewerNotifications } from "@/lib/notifications-data";

// The bell's poll: the unread count and the latest ten, the same answer the
// shell's first paint got from getUnreadNotifications. A GET, not a server
// action: those run one at a time per client, so a poll would hold up
// whatever the rep just clicked. Reads the session, so it's never cached.
const NO_STORE = { "Cache-Control": "no-store" };

export async function GET() {
  try {
    const data = await loadViewerNotifications();
    if (!data) return NextResponse.json({ error: "Not signed in" }, { status: 401, headers: NO_STORE });
    // Open tabs poll this, so it doubles as the clock for webhook retries
    // (the cron runs once a day). It does nothing more than once a minute,
    // and the work happens after the response.
    scheduleWebhookRetries();
    return NextResponse.json(data, { headers: NO_STORE });
  } catch (err) {
    // Every open tab asks every 30 seconds, so this is logged, not reported.
    console.error("Notifications poll failed", err);
    return NextResponse.json({ error: "Couldn't load notifications" }, { status: 500, headers: NO_STORE });
  }
}
