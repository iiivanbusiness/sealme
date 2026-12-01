"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { activeNavHref, type NavItem } from "@/lib/nav-config";
import { useInDesktopApp } from "@/lib/native-shell";
import { Icon, navIcon } from "./icons";
import NotificationBell from "./NotificationBell";
import SealLogo from "./SealLogo";
import { UTILITY_HREFS } from "./Dock";
import s from "./shell.module.css";

function RailLink({ item, active, pathname }: { item: NavItem; active: string | undefined; pathname: string }) {
  const on = item.href === active;
  return (
    <Link
      href={item.href}
      className={on ? `${s.railBtn} ${s.railOn}` : s.railBtn}
      data-tip={item.label}
      aria-label={item.label}
      aria-current={on ? (pathname === item.href ? "page" : "true") : undefined}
    >
      <Icon name={navIcon(item.href)} size={20} />
    </Link>
  );
}

// The icon rail on a computer: the seal home, the sections (the same ones,
// for the same people, as navGroupsFor gives), then Start a call, the
// notifications, Feedback, Settings and Sign out. Each icon names itself
// in a tooltip.
export default function Rail({ items, signOut }: { items: NavItem[]; signOut: () => Promise<void> }) {
  const pathname = usePathname();
  const desktop = useInDesktopApp();
  const active = activeNavHref(pathname, items.map((i) => i.href));
  const sections = items.filter((i) => !UTILITY_HREFS.has(i.href));
  const feedback = items.find((i) => i.href === "/feedback");
  const settings = items.find((i) => i.href === "/settings");

  return (
    <nav className={s.rail} aria-label="Sections">
      <div className={s.railInner}>
        <Link href="/dashboard" className={s.railLogo} aria-label="SealMe, go to the Dashboard">
          <SealLogo width={50} className={s.railSeal} />
        </Link>

        <div className={s.railGroup}>
          {sections.map((item) => (
            <RailLink key={item.href} item={item} active={active} pathname={pathname} />
          ))}
        </div>

        <span className={s.railSep} aria-hidden="true" />

        <div className={s.railGroup}>
          {/* The desktop app records the call right there; a browser can't
              record, so it uploads or pastes one. Both are in the page
              until it knows which it is, and globals.css shows the right
              one (the head script sets data-desktop before the first paint). */}
          {desktop !== false && (
            <Link href="/deals/new?mode=local" className={`desktop-app-only ${s.railBtn} ${s.railPlus}`} data-tip="Start a call" aria-label="Start a call">
              <Icon name="plus" size={20} stroke={2} />
            </Link>
          )}
          {desktop !== true && (
            <Link href="/deals/new" className={`browser-only ${s.railBtn} ${s.railPlus}`} data-tip="Upload a call" aria-label="Upload a call">
              <Icon name="plus" size={20} stroke={2} />
            </Link>
          )}
          <NotificationBell variant="rail" buttonClassName={s.railBtn} />
          {feedback && <RailLink item={feedback} active={active} pathname={pathname} />}
          {settings && <RailLink item={settings} active={active} pathname={pathname} />}
          <form action={signOut} className={s.railForm}>
            <button type="submit" className={s.railBtn} data-tip="Sign out" aria-label="Sign out">
              <Icon name="logout" size={20} />
            </button>
          </form>
        </div>
      </div>
    </nav>
  );
}
