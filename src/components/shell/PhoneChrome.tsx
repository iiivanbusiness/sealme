"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { activeNavHref, type NavItem } from "@/lib/nav-config";
import { LiveCallPill } from "./LiveCall";
import { Icon, navIcon } from "./icons";
import { useShell } from "./ShellFrame";
import NotificationBell from "./NotificationBell";
import SealLogo from "./SealLogo";
import ThemeButton from "./ThemeButton";
import s from "./shell.module.css";
import b from "./bar.module.css";

// A phone's header, sticky at the top (below the clock in the iPhone app):
// the menu, the seal and the name, a call being recorded, the
// notifications and the theme.
export function PhoneHeader() {
  const { openMenu, overlayOpen } = useShell();
  return (
    <header className={s.mtop}>
      <button type="button" className={b.iconBtn} aria-label="Open the menu" aria-controls="sm-dock" aria-expanded={overlayOpen} onClick={openMenu}>
        <Icon name="menu" size={20} stroke={1.7} />
      </button>
      <Link href="/dashboard" className={b.wordmark}>
        <SealLogo width={46} />
        SealMe
      </Link>
      <div className={b.mtopRight}>
        <LiveCallPill variant="mobile" />
        <NotificationBell variant="header" buttonClassName={b.iconBtn} />
        <ThemeButton />
      </div>
    </header>
  );
}

// A phone's tab bar, across the bottom: the everyday sections, then More
// for the drawer with everything else.
export function TabBar({ items, allHrefs }: { items: NavItem[]; allHrefs: string[] }) {
  const pathname = usePathname();
  const { openMenu, overlayOpen } = useShell();
  const active = activeNavHref(pathname, allHrefs);
  return (
    <nav className={s.tabbar} aria-label="Main sections">
      {items.map((item) => {
        const on = item.href === active && !overlayOpen;
        return (
          <Link key={item.href} href={item.href} className={on ? `${s.tab} ${s.tabOn}` : s.tab} aria-current={on ? (pathname === item.href ? "page" : "true") : undefined}>
            <span className={s.tabIcon}>
              <Icon name={navIcon(item.href)} size={20} />
            </span>
            {item.label}
          </Link>
        );
      })}
      <button type="button" className={overlayOpen ? `${s.tab} ${s.tabOn}` : s.tab} aria-controls="sm-dock" aria-expanded={overlayOpen} onClick={openMenu}>
        <span className={s.tabIcon}>
          <Icon name="menu" size={20} />
        </span>
        More
      </button>
    </nav>
  );
}
