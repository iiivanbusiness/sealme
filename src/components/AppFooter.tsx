import InstagramIcon from "./InstagramIcon";

// The website's footer, under the page. It lines up with the page's own
// width and padding (the shell's <main>); on a phone the shell's column
// already leaves room for the tab bar, so it needs none of its own.
export default function AppFooter() {
  return (
    <footer className="mt-6 flex flex-col">
      <div className="mx-auto w-full max-w-[1280px] px-4 md:px-7">
        <div
          className="flex flex-wrap items-center justify-between gap-3 border-t py-4 text-[12.5px]"
          style={{ borderColor: "var(--hairline)", color: "var(--ink-muted)" }}
        >
          <span>© {new Date().getFullYear()} SealMe</span>
          <div className="flex items-center gap-4">
            <a
              href="mailto:ivan@sealme.net"
              className="transition-colors hover:opacity-70"
              style={{ color: "var(--ink-muted)" }}
            >
              ivan@sealme.net
            </a>
            <a
              href="https://www.instagram.com/sealme.app/"
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1.5 transition-colors hover:opacity-70"
              style={{ color: "var(--ink-muted)" }}
            >
              <InstagramIcon />
              @sealme.app
            </a>
          </div>
        </div>
      </div>

      <div
        className="relative flex select-none justify-center overflow-hidden"
        style={{ height: "12vw", minHeight: 80, maxHeight: 220, background: "var(--canvas)" }}
        aria-hidden="true"
      >
        <span
          className="font-brand absolute top-0"
          style={{ fontSize: "clamp(72px, 17vw, 260px)", lineHeight: 1, fontWeight: 800, opacity: 0.06, color: "var(--ink)" }}
        >
          SealMe
        </span>
      </div>
    </footer>
  );
}
