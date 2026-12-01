"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useId, useRef, useState } from "react";
import { activeNavHref, activeTreeIds, activeTreeLabel, getScreenLabel, type DockNode, type NavItem } from "@/lib/nav-config";
import { Icon } from "./icons";
import b from "./bar.module.css";

type QueryLike = { get(name: string): string | null };
const NO_QUERY: QueryLike = { get: () => null };

export type CrumbProps = { items: NavItem[]; tree: DockNode[] };

// The section, then the page: "Leads / Active 61". The page's crumb opens a
// small menu of the section's pages when it has more than one.
export function CrumbsView({ items, tree, pathname, query }: CrumbProps & { pathname: string; query: QueryLike }) {
  const section = items.find((i) => i.href === activeNavHref(pathname, items.map((x) => x.href)));
  const lit = activeTreeLabel(tree, pathname, query);
  const page = lit?.label ?? getScreenLabel(pathname);
  const root = section && section.label !== page ? section : null;
  const count = lit?.countLabel ?? (lit?.count !== undefined ? lit.count.toLocaleString("en-US") : null);
  const current = activeTreeIds(tree, pathname, query).current;
  const links = tree.flatMap((n) => [{ id: n.id, label: n.label, href: n.href, kid: false }, ...(n.kids ?? []).map((k) => ({ id: k.id, label: k.label, href: k.href, kid: true }))]);

  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  // A new page closes the menu.
  const [lastPath, setLastPath] = useState(pathname);
  if (lastPath !== pathname) {
    setLastPath(pathname);
    setOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    function onPointer(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
        buttonRef.current?.focus();
      }
    }
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const countPill = count !== null && <span className={b.crumbCount}>{count}</span>;

  return (
    <nav className={b.crumbs} aria-label="Breadcrumb">
      {root && (
        <>
          <Link href={root.href} className={`${b.crumb} ${b.crumbRoot}`}>
            {root.label}
          </Link>
          <span className={`${b.crumbSep} ${b.crumbRoot}`} aria-hidden="true">
            /
          </span>
        </>
      )}
      {links.length > 1 ? (
        <div ref={wrapRef} className={b.crumbMenu}>
          <button
            ref={buttonRef}
            type="button"
            className={`${b.crumbBtn} ${b.crumbCurrent}`}
            aria-expanded={open}
            aria-controls={open ? menuId : undefined}
            onClick={() => setOpen((v) => !v)}
          >
            <span className={b.crumbText}>{page}</span>
            {countPill}
            <span className="sr-only">, the other pages{section ? ` in ${section.label}` : ""}</span>
            <Icon name="chevDown" size={15} stroke={1.8} />
          </button>
          {open && (
            <ul id={menuId} className={b.menuPop} role="list">
              {links.map((l) => (
                <li key={l.id}>
                  <Link
                    href={l.href}
                    className={l.kid ? `${b.menuItem} ${b.menuKid}` : b.menuItem}
                    aria-current={l.id === current ? "page" : undefined}
                    onClick={() => setOpen(false)}
                  >
                    {l.label}
                    {l.id === current && <Icon name="check" size={16} stroke={2} />}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <span className={b.crumbCurrent} aria-current="page">
          <span className={b.crumbText}>{page}</span>
          {countPill}
        </span>
      )}
    </nav>
  );
}

function CrumbsWithQuery(props: CrumbProps) {
  return <CrumbsView {...props} pathname={usePathname()} query={useSearchParams()} />;
}

function CrumbsWithoutQuery(props: CrumbProps) {
  return <CrumbsView {...props} pathname={usePathname()} query={NO_QUERY} />;
}

export default function Breadcrumbs(props: CrumbProps) {
  return (
    <Suspense fallback={<CrumbsWithoutQuery {...props} />}>
      <CrumbsWithQuery {...props} />
    </Suspense>
  );
}
