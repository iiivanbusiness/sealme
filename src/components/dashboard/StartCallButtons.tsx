"use client";

import Link from "next/link";
import { useInDesktopApp } from "@/lib/native-shell";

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
      <div className="flex w-full gap-2.5 sm:w-auto">
        <Link href="/record" className="btn record-button flex-1 justify-center gap-2 sm:flex-none">
          <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: "#fff" }} />
          Record a meeting
        </Link>
        <Link href="/deals/new" className="btn btn-secondary flex-1 justify-center sm:flex-none">
          Upload
        </Link>
      </div>
    );
  }

  return (
    <>
      {desktop !== false && (
        <div className="desktop-app-only flex w-full gap-2.5 sm:w-auto">
          <Link href="/deals/new?mode=local" className="btn btn-primary flex-1 justify-center sm:flex-none">
            <span aria-hidden className="record-dot inline-block h-2.5 w-2.5 rounded-full" />
            Start a call
          </Link>
          <Link href="/deals/new" className="btn btn-secondary flex-1 justify-center sm:flex-none">
            Upload
          </Link>
        </div>
      )}
      {desktop !== true && (
        <div className="browser-only flex w-full sm:w-auto">
          <Link href="/deals/new" className="btn btn-primary flex-1 justify-center sm:flex-none">
            Upload or paste a call
          </Link>
        </div>
      )}
    </>
  );
}
