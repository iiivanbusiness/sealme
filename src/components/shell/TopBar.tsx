"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { activeNavHref, dockTreeFor, type NavItem } from "@/lib/nav-config";
import CompanionToggleButton from "@/components/CompanionToggleButton";
import { LiveCallPill } from "./LiveCall";
import { Icon } from "./icons";
import { useShell } from "./ShellFrame";
import Breadcrumbs from "./Breadcrumbs";
import MinutesMeter from "./MinutesMeter";
import ThemeButton from "./ThemeButton";
import s from "./shell.module.css";
import b from "./bar.module.css";

export type ShellUser = { name: string; initials: string; color: string };

// The computer's top bar, sticky over the page: the way back to the menu
// when it's folded, where you are, then the call being recorded, the
// month's minutes, the theme, the companion and your account.
export default function TopBar({ items, phone, canManageTemplates, members, showPlan, user }: { items: NavItem[]; phone: boolean; canManageTemplates: boolean; members: number | null; showPlan: boolean; user: ShellUser }) {
  const pathname = usePathname();
  const { data, openMenu, overlayOpen } = useShell();
  const section = activeNavHref(pathname, items.map((i) => i.href));
  const tree = dockTreeFor(section, { phone, canManageTemplates, counts: data?.counts ?? null, members });

  return (
    <header className={s.topbar}>
      <div className={b.topLeft}>
        <button
          type="button"
          className={`${b.iconBtn} ${s.panelOpen}`}
          aria-label="Show the menu"
          title="Show the menu"
          aria-controls="sm-dock"
          aria-expanded={overlayOpen}
          onClick={openMenu}
        >
          <Icon name="chevsRight" size={18} stroke={1.7} />
        </button>
        <Breadcrumbs items={items} tree={tree} />
      </div>
      <div className={b.topRight}>
        <LiveCallPill variant="topbar" />
        {showPlan && <MinutesMeter plan={data?.plan ?? null} pending={!data} />}
        <span className={b.vsep} aria-hidden="true" />
        <ThemeButton />
        <CompanionToggleButton />
        <Link href="/settings" className={b.avatarBtn} aria-label={`Your account, ${user.name}`} title={user.name}>
          <span className={b.avatar} style={{ background: user.color }} aria-hidden="true">
            {user.initials}
          </span>
        </Link>
      </div>
    </header>
  );
}
