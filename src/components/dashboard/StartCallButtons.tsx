"use client";

import Link from "next/link";
import { useInDesktopApp } from "@/lib/native-shell";
import { Icon } from "./icons";
import d from "./dashboard.module.css";
import ui from "./ui.module.css";

// The buttons at the top right of the Dashboard. In the desktop app a call
// is recorded right there, so Start a call goes straight to recording, with
// Upload for a recording made elsewhere. A browser can't record a call, so
// it offers the upload or paste for after the call. The server can't tell
// the two apart: until the page knows (null), both are in the page and
// globals.css shows the right one (the inline script in app/layout.tsx sets
// data-desktop before the first paint), so neither flashes. The iPhone app
// (phone) records a meeting on the phone itself.
export default function StartCallButtons({ phone }: { phone: boolean }) {
  const desktop = useInDesktopApp();

  if (phone) {
    return (
      <div className={d.actions}>
        <div>
          <Link href="/record" className={`${ui.btn} record-button`}>
            <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: "#fff" }} />
            Record a meeting
          </Link>
          <Link href="/deals/new" className={`${ui.btn} ${ui.btnGhost}`}>
            <Icon name="upload" size={17} />
            Upload
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className={d.actions}>
      {desktop !== false && (
        <div className="desktop-app-only">
          <Link href="/deals/new" className={`${ui.btn} ${ui.btnGhost}`}>
            <Icon name="upload" size={17} />
            Upload
          </Link>
          <Link href="/deals/new?mode=local" className={`${ui.btn} ${ui.btnPrimary}`}>
            <Icon name="mic" size={17} />
            Start a call
          </Link>
        </div>
      )}
      {desktop !== true && (
        <div className="browser-only">
          <Link href="/deals/new" className={`${ui.btn} ${ui.btnPrimary}`}>
            <Icon name="upload" size={17} />
            Upload or paste a call
          </Link>
        </div>
      )}
    </div>
  );
}
