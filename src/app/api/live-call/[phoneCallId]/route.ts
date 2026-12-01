import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { currentUserWithRole } from "@/lib/permissions";
import { leadAccess } from "@/lib/lead-visibility";
import { reportError } from "@/lib/error-report";
import { loadLiveCallState } from "@/lib/live-call-state";

// What SealMe has of a call on a lead while the desktop app records it
// (see useLiveCallState): polled about every 15 seconds by the Recording
// pill, the floating panel and the "A call is still recording" card. A GET,
// not a server action, so a poll never queues ahead of the rep's own
// actions and the client can abort one it no longer needs. Only calls on
// leads this rep can see; any other call is a 404. Never cached.
const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(_req: Request, { params }: { params: Promise<{ phoneCallId: string }> }) {
  const session = await auth();
  const workspaceId = session?.user?.workspaceId;
  if (!workspaceId) return NextResponse.json({ error: "Not signed in" }, { status: 401, headers: NO_STORE });

  const user = await currentUserWithRole().catch(() => null);
  if (!user || user.workspaceId !== workspaceId) return NextResponse.json({ error: "Not signed in" }, { status: 401, headers: NO_STORE });

  const { phoneCallId } = await params;
  try {
    const access = await leadAccess(user);
    const state = await loadLiveCallState(phoneCallId, { workspaceId, leadWhere: access.where });
    if (!state) return NextResponse.json({ error: "This call isn't available" }, { status: 404, headers: NO_STORE });
    return NextResponse.json(state, { headers: NO_STORE });
  } catch (err) {
    await reportError(err, "Live call state", { workspaceId, phoneCallId });
    return NextResponse.json({ error: "Couldn't check the call" }, { status: 500, headers: NO_STORE });
  }
}
