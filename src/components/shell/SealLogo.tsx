import Image from "next/image";
import s from "./bar.module.css";

// SealMe's seal: black on light grounds, white on dark. Both files are in
// the page and the theme attribute shows one (the head script in app/layout.tsx sets it
// before the first paint), so there's no flash and nothing to hydrate.
export default function SealLogo({ width, className }: { width: number; className?: string }) {
  return (
    <span className={`${s.seal} ${className ?? ""}`} style={{ width }}>
      <Image className={s.sealLight} src="/seal-black.png" alt="" width={360} height={136} style={{ width, height: "auto" }} />
      <Image className={s.sealDark} src="/seal-white.png" alt="" width={360} height={140} style={{ width, height: "auto" }} />
    </span>
  );
}
