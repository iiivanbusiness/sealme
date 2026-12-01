"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useMemo } from "react";
import { activeNavHref, dockTreeFor, getScreenLabel, type NavItem, type SearchPage } from "@/lib/nav-config";
import { useCaptureSession } from "@/lib/live-capture-client";
import { Icon, navIcon } from "./icons";
import { useShell } from "./ShellFrame";
import DockSearch from "./DockSearch";
import DockTree from "./DockTree";
import RecentLeads from "./RecentLeads";
import PlanCard from "./PlanCard";
import s from "./shell.module.css";
import d from "./dock.module.css";

// Settings and Feedback sit at the bottom of the rail, apart from the
// sections (and in the drawer's foot on a phone).
export const UTILITY_HREFS = new Set(["/settings", "/feedback"]);

export type DockProps = {
  items: NavItem[];
  pages: SearchPage[];
  phone: boolean;
  canManageTemplates: boolean;
  members: number | null;
  workspaceName: string;
  workspaceInitials: string;
  showPlan: boolean;
  signOut: () => Promise<void>;
};

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

// The dark menu beside the rail: the section's title and pages, search,
// the recent leads and the plan. At 1100px and below it slides over the
// content, and on a phone it's the drawer (with the sections themselves,
// since there's no rail there).
export default function Dock({ items, pages, phone, canManageTemplates, members, workspaceName, workspaceInitials, showPlan, signOut }: DockProps) {
  const pathname = usePathname();
  const { data, overlayOpen, hideMenu, closeOverlay, dockRef } = useShell();
  const session = useCaptureSession();

  const section = activeNavHref(pathname, items.map((i) => i.href));
  const title = items.find((i) => i.href === section)?.label ?? getScreenLabel(pathname);
  const tree = dockTreeFor(section, { phone, canManageTemplates, counts: data?.counts ?? null, members });
  const sections = items.filter((i) => !UTILITY_HREFS.has(i.href));
  const utility = items.filter((i) => UTILITY_HREFS.has(i.href));

  const liveIds = data?.live;
  const ownLeadId = session?.leadId;
  const live = useMemo(() => {
    const ids = new Set(liveIds ?? []);
    if (ownLeadId) ids.add(ownLeadId);
    return ids;
  }, [liveIds, ownLeadId]);

  // Any link in the overlay closes it, even one to the page already open.
  function onClick(e: React.MouseEvent<HTMLElement>) {
    if (overlayOpen && (e.target as Element).closest("a[href]")) closeOverlay();
  }

  // While it's over the page, Tab stays inside the menu.
  function onKeyDown(e: React.KeyboardEvent<HTMLElement>) {
    if (!overlayOpen || e.key !== "Tab") return;
    const all = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.getClientRects().length > 0);
    if (!all.length) return;
    const first = all[0];
    const last = all[all.length - 1];
    const at = document.activeElement;
    if (e.shiftKey && (at === first || at === e.currentTarget)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && at === last) {
      e.preventDefault();
      first.focus();
    }
  }

  return (
    <aside
      ref={dockRef}
      id="sm-dock"
      tabIndex={-1}
      className={`mobile-drawer ${s.dock}`}
      aria-label="Menu"
      role={overlayOpen ? "dialog" : undefined}
      aria-modal={overlayOpen ? true : undefined}
      onClick={onClick}
      onKeyDown={onKeyDown}
    >
      <div className={s.dockGlow} aria-hidden="true" />

      <div className={d.head}>
        <h2 className={d.title}>{title}</h2>
        <div className={d.headActions}>
          <button type="button" className={d.icon} aria-label="Hide the menu" title="Hide the menu" onClick={hideMenu}>
            <Icon name="chevsLeft" size={18} stroke={1.7} />
          </button>
          <Link href="/settings" className={d.icon} aria-label="Settings" title="Settings">
            <Icon name="gear" size={18} />
          </Link>
        </div>
      </div>

      <DockSearch pages={pages} phone={phone} />

      {/* On a phone there's no rail: the sections come first in the drawer. */}
      <nav className={`${s.phoneOnly} ${d.sections}`} aria-label="Sections">
        {sections.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className={item.href === section ? `${d.sectionTile} ${d.isActive}` : d.sectionTile}
            aria-current={item.href === section ? (pathname === item.href ? "page" : "true") : undefined}
          >
            <Icon name={navIcon(item.href)} size={20} />
            <span>{item.label}</span>
          </Link>
        ))}
      </nav>

      <DockTree tree={tree} label={title} />

      <div className={d.sep} aria-hidden="true" />

      <RecentLeads recent={data ? data.recent : null} live={live} />

      <div className={d.grow} aria-hidden="true" />

      {showPlan && <PlanCard plan={data?.plan ?? null} pending={!data} />}

      <div className={d.foot}>
        <div className={d.ws}>
          <span className={d.wsMark} aria-hidden="true">
            {workspaceInitials}
          </span>
          <span className={d.wsName}>{workspaceName}</span>
        </div>
        {/* Brings the setup guide back after it was hidden. Setting up is
            done on a computer, so the iPhone app has no guide. */}
        {!phone && (
          <Link href="/dashboard?guide=open#setup" className={d.link}>
            Setup guide
          </Link>
        )}
        <div className={`${s.phoneOnly} ${d.footLinks}`}>
          {utility.map((item) => (
            <Link key={item.href} href={item.href} className={d.link} aria-current={pathname === item.href ? "page" : undefined}>
              <Icon name={navIcon(item.href)} size={16} />
              {item.label}
            </Link>
          ))}
          <form action={signOut}>
            <button type="submit" className={d.link}>
              <Icon name="logout" size={16} />
              Sign out
            </button>
          </form>
        </div>
        <button type="button" className={`${d.link} ${s.dockClose}`} onClick={() => closeOverlay(true)}>
          Close the menu
        </button>
      </div>
    </aside>
  );
}
