"use client";

import { useRouter } from "next/navigation";
import { useVisibleInterval } from "@/lib/use-visible-interval";

// Re-renders the page every few seconds while something on it is still
// being worked on in the background, so the result appears on its own.
// Paused while the window is hidden, like RefreshWhile.
export default function RefreshWhileBusy({ busy, everyMs = 3000 }: { busy: boolean; everyMs?: number }) {
  const router = useRouter();
  useVisibleInterval(() => router.refresh(), everyMs, busy);
  return null;
}
