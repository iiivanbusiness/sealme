"use client";

import { useRouter } from "next/navigation";
import { useVisibleInterval } from "@/lib/use-visible-interval";

// Re-reads the page every few seconds while it's rendered: for a list
// that's waiting on work in the background (a call being written up).
// Rendered only while there's something to wait for. Each refresh renders
// the whole page and the app frame again on the server, so it pauses while
// the window is hidden and catches up the moment it's back.
export default function RefreshWhile({ everyMs = 4000 }: { everyMs?: number }) {
  const router = useRouter();
  useVisibleInterval(() => router.refresh(), everyMs);
  return null;
}
