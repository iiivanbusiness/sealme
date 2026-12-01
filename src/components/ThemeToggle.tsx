"use client";

import { setTheme, useIsDark } from "./shell/theme";

// The sliding sun and moon switch on the sign-in, sign-up and onboarding
// pages. Inside the app the top bar has its own icon button; both read and
// write the same data-theme attribute and "sealme-theme" setting.
export default function ThemeToggle() {
  const theme = useIsDark();
  const isDark = theme === true;
  // Until the page knows the theme the thumb doesn't slide in from the left.
  const mounted = theme !== null;

  return (
    <button
      type="button"
      onClick={() => setTheme(!isDark)}
      className="theme-toggle"
      data-on={isDark}
      style={mounted ? undefined : { transition: "none" }}
      role="switch"
      aria-checked={isDark}
      title={isDark ? "Switch to light mode" : "Switch to dark mode"}
    >
      <span className="theme-toggle-track-blur" aria-hidden="true" />
      <span className="theme-toggle-thumb">
        <span className="theme-toggle-thumb-blur" aria-hidden="true" />
        {isDark ? (
          <svg width="12" height="12" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <circle cx="10" cy="10" r="4" />
            <path d="M10 1.8v2M10 16.2v2M18.2 10h-2M3.8 10h-2M15.6 4.4l-1.4 1.4M5.8 14.2l-1.4 1.4M15.6 15.6l-1.4-1.4M5.8 5.8L4.4 4.4" />
          </svg>
        ) : (
          <svg width="12" height="12" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M17 12.5A7.5 7.5 0 018 3a7.5 7.5 0 109 9.5z" />
          </svg>
        )}
      </span>
    </button>
  );
}
