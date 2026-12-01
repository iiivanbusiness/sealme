"use client";

import Image from "next/image";
import { useId } from "react";

// The wavy wax edge on a 64x64 box (the approved violet prototype).
export const SEAL_EDGE = (() => {
  const pts: string[] = [];
  for (let a = 0; a < 360; a += 3) {
    const rad = (a * Math.PI) / 180;
    const r = 27.4 + 1.9 * Math.sin(rad * 15) + 0.6 * Math.sin(rad * 4 + 1);
    pts.push(`${(32 + r * Math.cos(rad)).toFixed(2)} ${(32 + r * Math.sin(rad)).toFixed(2)}`);
  }
  return `M${pts.join("L")}Z`;
})();

type Props = {
  size: number;
  // "wax": violet wax with the white seal logo pressed in (plan card, signed
  // paper). "flat": a plain white disc with the black logo (the faint mark
  // on the highlighted metric).
  tone?: "wax" | "flat";
  className?: string;
};

// SealMe's wax seal, always with our own seal logo in the middle. A client
// component only for useId: each seal needs its own gradient id, since a
// gradient defined inside a hidden copy (display: none) paints nothing for
// the visible ones that point at it.
export default function WaxSeal({ size, tone = "wax", className }: Props) {
  const id = `wax${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const wax = tone === "wax";
  return (
    <span
      className={className}
      aria-hidden="true"
      style={{ position: "relative", display: "inline-grid", placeItems: "center", flex: "none", width: size, height: size }}
    >
      <svg
        viewBox="0 0 64 64"
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", filter: wax ? "drop-shadow(0 4px 8px rgba(58, 30, 170, .35))" : "none" }}
      >
        {wax && (
          <defs>
            <radialGradient id={id} cx="36%" cy="30%" r="78%">
              <stop offset="0" stopColor="#A994FF" />
              <stop offset="0.5" stopColor="#6A4CF5" />
              <stop offset="1" stopColor="#3A1FAE" />
            </radialGradient>
          </defs>
        )}
        <path d={SEAL_EDGE} fill={wax ? `url(#${id})` : "#FFFFFF"} />
        {wax && (
          <>
            <circle cx="32" cy="32" r="18.5" fill="rgba(30,10,120,0.14)" stroke="rgba(255,255,255,0.42)" strokeWidth="1.3" />
            <ellipse cx="22" cy="19" rx="8" ry="3.6" fill="rgba(255,255,255,0.32)" transform="rotate(-32 22 19)" />
          </>
        )}
      </svg>
      <Image
        src={wax ? "/seal-white.png" : "/seal-black.png"}
        alt=""
        width={360}
        height={wax ? 140 : 136}
        style={{
          position: "relative",
          zIndex: 1,
          width: wax ? "62%" : "64%",
          height: "auto",
          marginTop: -1,
          filter: wax ? "drop-shadow(0 1px 0 rgba(36, 14, 120, .55)) drop-shadow(0 -1px 0 rgba(255, 255, 255, .22))" : "none",
        }}
      />
    </span>
  );
}
