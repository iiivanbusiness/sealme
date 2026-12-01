"use client";

import { useState, useSyncExternalStore } from "react";
import { useInDesktopApp } from "@/lib/native-shell";
import { Icon } from "./shell/icons";
import s from "./shell/bar.module.css";

// Manual toggle for the floating icon rail (see desktop-app's
// toggle_companion_rail command): collapses the main window and shows the
// small always-on-top rail instead (content only opens once you pick
// something from it), or the reverse if it's already showing. Only
// rendered inside the desktop app; same isTauri detection pattern as
// ContinueCallButton/LocalCaptureForm. Hidden on Windows for now: the
// floating rail isn't offered there yet, so this stays macOS-only until
// that changes. In the top bar it's the sparkle icon button.
export default function CompanionToggleButton() {
  const isTauri = useInDesktopApp();
  // Same no-subscription read as useInDesktopApp: the platform never changes.
  const isWindows = useSyncExternalStore(
    () => () => {},
    () => navigator.userAgent.includes("Windows"),
    () => false,
  );
  const [error, setError] = useState<string | null>(null);

  if (!isTauri || isWindows) return null;

  async function handleClick() {
    setError(null);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("toggle_companion_rail");
    } catch (err) {
      // Surfaced two ways: a visible dot and tooltip here (there's no room
      // for more in the top bar), and a console.error so it shows up in
      // devtools even if this button re-renders before it's read.
      const message = typeof err === "string" ? err : err instanceof Error ? err.message : "Couldn't open the panel";
      console.error("[companion] toggle_companion_rail failed:", err);
      setError(message);
    }
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      title={error ? `Couldn't open the companion: ${error}` : "Open the companion"}
      aria-label="Open the companion"
      className={error ? `${s.iconBtn} ${s.iconBtnError}` : s.iconBtn}
    >
      <Icon name="sparkle" size={19} />
      {error && <span className={s.errorDot} aria-hidden="true" />}
    </button>
  );
}
