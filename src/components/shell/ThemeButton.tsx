"use client";

import { Icon } from "./icons";
import { toggleTheme, useIsDark } from "./theme";
import s from "./bar.module.css";

// The sun (in dark mode) or moon (in light mode) in the top bar and the
// phone header. Both icons are in the page and the theme attribute picks
// one in CSS, so the right one shows before the page hydrates.
export default function ThemeButton() {
  const dark = useIsDark();
  const label = dark === null ? "Switch the theme" : dark ? "Switch to light" : "Switch to dark";
  return (
    <button type="button" className={s.iconBtn} onClick={toggleTheme} aria-label={label} title={label}>
      <span className={s.themeSun}>
        <Icon name="sun" size={19} />
      </span>
      <span className={s.themeMoon}>
        <Icon name="moon" size={19} />
      </span>
    </button>
  );
}
