import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { currentUserWithRole } from "@/lib/permissions";
import { isPhoneApp } from "@/lib/phone-app-server";
import { reportError } from "@/lib/error-report";
import { searchShell, searchTerm } from "@/lib/shell-data";
import type { SearchResponse } from "@/lib/shell-types";

// The top bar's search box: GET /api/search?q=, as the rep types. A GET,
// not a server action, so a keystroke never waits behind the polls (and the
// client can abort the one before it). Under 2 characters it answers
// without asking the database.
const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(req: Request) {
  const session = await auth();
  const workspaceId = session?.user?.workspaceId;
  if (!workspaceId) return NextResponse.json({ error: "Not signed in" }, { status: 401, headers: NO_STORE });

  const q = new URL(req.url).searchParams.get("q");
  if (!searchTerm(q)) return NextResponse.json({ results: [] } satisfies SearchResponse, { headers: NO_STORE });

  const [user, phone] = await Promise.all([currentUserWithRole().catch(() => null), isPhoneApp()]);
  if (!user || user.workspaceId !== workspaceId) return NextResponse.json({ error: "Not signed in" }, { status: 401, headers: NO_STORE });

  try {
    const data: SearchResponse = await searchShell(user, q, { phone });
    return NextResponse.json(data, { headers: NO_STORE });
  } catch (err) {
    await reportError(err, "Shell search", { workspaceId });
    return NextResponse.json({ error: "Search isn't working right now" }, { status: 500, headers: NO_STORE });
  }
}
