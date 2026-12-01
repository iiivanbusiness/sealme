import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { currentUserWithRole } from "@/lib/permissions";
import { isPhoneApp } from "@/lib/phone-app-server";
import { cookieTimeZone } from "@/lib/viewer-time";
import { reportError } from "@/lib/error-report";
import { loadShellData } from "@/lib/shell-data";
import type { ShellData } from "@/lib/shell-types";

// The dock's counts, Recent leads, the plan meter and who's on a call, for
// the app shell. The layout doesn't re-render on navigation, so the shell
// fetches this itself on route changes. A GET, not a server action: those
// queue one at a time behind the other polls. Reads the session, headers
// and cookies, so it's never cached.
const NO_STORE = { "Cache-Control": "no-store" };

export async function GET() {
  const session = await auth();
  const workspaceId = session?.user?.workspaceId;
  if (!workspaceId) return NextResponse.json({ error: "Not signed in" }, { status: 401, headers: NO_STORE });

  const [user, phone, tz] = await Promise.all([currentUserWithRole().catch(() => null), isPhoneApp(), cookieTimeZone()]);
  if (!user || user.workspaceId !== workspaceId) return NextResponse.json({ error: "Not signed in" }, { status: 401, headers: NO_STORE });

  try {
    const data: ShellData = await loadShellData(user, { phone, tz });
    return NextResponse.json(data, { headers: NO_STORE });
  } catch (err) {
    await reportError(err, "Shell data", { workspaceId });
    return NextResponse.json({ error: "Couldn't load the menu" }, { status: 500, headers: NO_STORE });
  }
}
