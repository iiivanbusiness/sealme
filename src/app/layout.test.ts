import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/font/google", () => {
  const font = () => ({ variable: "font" });
  return { Geist: font, Geist_Mono: font, Inter: font, Baloo_2: font, Caveat: font };
});

import { readFileSync } from "node:fs";
import path from "node:path";
import RootLayout from "./layout";

const html = renderToStaticMarkup(RootLayout({ children: null } as LayoutProps<"/">));
const head = html.slice(html.indexOf("<head>"), html.indexOf("</head>"));
const script = head.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? "";

// Runs the script the way the browser would, against a stand-in <html>.
function run(opts: { window?: object; userAgent?: string; theme?: string | null; storageThrows?: boolean } = {}) {
  const attrs = new Map<string, string>();
  const root = { setAttribute: (name: string, value: string) => void attrs.set(name, value) };
  const localStorage = {
    getItem: () => {
      if (opts.storageThrows) throw new Error("blocked");
      return opts.theme ?? null;
    },
  };
  const navigator = { userAgent: opts.userAgent ?? "Mozilla/5.0 Safari" };
  const runOnce = () => new Function("window", "document", "navigator", "localStorage", script)(opts.window ?? {}, { documentElement: root }, navigator, localStorage);
  runOnce();
  runOnce();
  return Object.fromEntries(attrs);
}

describe("root layout's theme script", () => {
  // next/script's beforeInteractive only queues the script (self.__next_s)
  // until the main JS bundle loads, after the first paint.
  it("is a plain inline script in <head>, so it runs before the first paint", () => {
    expect(script).toContain("data-desktop");
    expect(html).not.toContain("__next_s");
  });

  it("sets nothing in a browser with the light theme", () => {
    expect(run()).toEqual({});
  });

  it("applies the saved dark theme", () => {
    expect(run({ theme: "dark" })).toEqual({ "data-theme": "dark" });
  });

  it("marks the desktop app", () => {
    expect(run({ window: { __TAURI_INTERNALS__: {} } })).toEqual({ "data-desktop": "" });
  });

  it("marks the iPhone app by its window flag or its user agent", () => {
    expect(run({ window: { __TAURI_INTERNALS__: {}, __SEALME_MOBILE__: true } })).toEqual({ "data-desktop": "", "data-mobile-app": "" });
    expect(run({ userAgent: "Mozilla/5.0 iPhone SealMeMobile" })).toEqual({ "data-mobile-app": "" });
  });

  it("still marks the app when storage is blocked", () => {
    expect(run({ window: { __TAURI_INTERNALS__: {} }, storageThrows: true })).toEqual({ "data-desktop": "" });
  });
});

describe("root layout's status-bar backdrop", () => {
  const globals = readFileSync(path.join(__dirname, "globals.css"), "utf8");
  const backdrop = html.match(/<div class="([^"]*status-bar-backdrop[^"]*)"/)?.[1] ?? "";

  // Login, sign and proposal pages draw on .sm-theme alone; a violet strip
  // over a black sign-in page in the dark theme gave it away.
  it("takes the plain theme, so pages outside the app keep their own colors", () => {
    expect(backdrop.split(" ").sort()).toEqual(["sm-theme", "status-bar-backdrop"]);
    expect(html).not.toContain("sm-app");
  });

  it("turns violet only while the app frame is on the page", () => {
    expect(globals).toMatch(/html:has\(\[data-shell-root\]\) \.status-bar-backdrop \{ background: #f4f2fa; \}/);
    expect(globals).toMatch(/:root\[data-theme="dark"\]:has\(\[data-shell-root\]\) \.status-bar-backdrop \{ background: #0d0a17; \}/);
  });
});

describe("the app frame's top chrome offset", () => {
  const globals = readFileSync(path.join(__dirname, "globals.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  // Every declaration block whose selector is exactly this one (inside a
  // media query or not).
  const rules = (selector: string) =>
    [...globals.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].trim() === selector).map((m) => m[2]).join("\n");

  // The bar is sticky, so anchors and scrollIntoView land under it unless
  // the document's scroll padding leaves room for it.
  it("pads the document's scroll by the bar while the frame is on the page", () => {
    const frame = rules("html:has([data-shell-root])");
    expect(frame).toContain("--shell-bar: 73px;");
    expect(frame).toContain("--shell-top: var(--shell-bar);");
    expect(frame).toContain("scroll-padding-top: var(--shell-top);");
    expect(frame).toContain("--shell-bar: 59px;");
  });

  it("counts the clock in the iPhone app, where the phone header sits below it", () => {
    expect(rules("html[data-mobile-app]:has([data-shell-root])")).toContain("--shell-top: calc(var(--shell-bar) + env(safe-area-inset-top));");
  });

  // Sign-in and client pages have no bar. Not .sm-app either: the
  // backdrop used to carry it, so the frame's own root attribute is what
  // marks a page in the app.
  it("never pads pages without the frame", () => {
    expect(globals).not.toMatch(/(^|\n)\s*(html|:root)\s*\{[^}]*scroll-padding-top/);
  });
});
