import { useSyncExternalStore } from "react";

// Light or dark: data-theme="dark" on <html>, saved in localStorage under
// "sealme-theme". The inline script in app/layout.tsx puts it on <html>
// before the first paint; this reads it (and follows it when another
// button, or another tab's ThemeToggle, changes it) without an effect.

const THEME_KEY = "sealme-theme";

function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}

const isDarkNow = () => document.documentElement.getAttribute("data-theme") === "dark";

// null while the page hydrates (the server can't know), then the theme.
export function useIsDark(): boolean | null {
  return useSyncExternalStore(subscribe, isDarkNow, () => null);
}

export function setTheme(dark: boolean) {
  const root = document.documentElement;
  if (dark) root.setAttribute("data-theme", "dark");
  else root.removeAttribute("data-theme");
  try {
    localStorage.setItem(THEME_KEY, dark ? "dark" : "light");
  } catch {
    // Private mode or blocked storage: the switch still works for this page.
  }
}

export function toggleTheme() {
  setTheme(!isDarkNow());
}
