"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { activeTreeIds, type DockNode } from "@/lib/nav-config";
import { Icon } from "./icons";
import d from "./dock.module.css";

type QueryLike = { get(name: string): string | null };
const NO_QUERY: QueryLike = { get: () => null };

function Count({ count, label }: { count?: number; label?: string }) {
  if (count === undefined) return null;
  return <span className={d.count}>{label ?? count.toLocaleString("en-US")}</span>;
}

// The section's own pages, with their counts: a parent row and the pages
// under it on connector lines. The lit row follows the page and its query
// (?tab=, ?kind=, ?period=); the parent of a lit row is lit with it.
export function TreeView({ tree, label, pathname, query }: { tree: DockNode[]; label: string; pathname: string; query: QueryLike }) {
  const lit = activeTreeIds(tree, pathname, query);
  const [folded, setFolded] = useState<Record<string, boolean>>({});

  return (
    <nav aria-label={label}>
      <ul className={d.tree} role="list">
        {tree.map((node) => {
          const kids = node.kids ?? [];
          const open = kids.length > 0 && !folded[node.id];
          const on = lit.node === node.id;
          return (
            <li key={node.id} className={d.treeNode}>
              <Link
                href={node.href}
                className={`${d.treeItem} ${on ? d.isActive : ""} ${kids.length ? d.hasKids : ""}`}
                aria-current={lit.current === node.id ? "page" : undefined}
              >
                <Icon name={node.icon} size={19} />
                <span className={d.treeLabel}>{node.label}</span>
                <Count count={node.count} label={node.countLabel} />
              </Link>
              {kids.length > 0 && (
                <button
                  type="button"
                  className={`${d.chevBtn} ${on ? d.chevOnActive : ""}`}
                  aria-expanded={open}
                  aria-label={open ? `Fold ${node.label}` : `Unfold ${node.label}`}
                  onClick={() => setFolded((prev) => ({ ...prev, [node.id]: open }))}
                >
                  <span className={open ? `${d.chev} ${d.isOpen}` : d.chev}>
                    <Icon name="chevDown" size={16} stroke={1.8} />
                  </span>
                </button>
              )}
              {open && (
                <ul className={d.treeKids} role="list">
                  {kids.map((kid, i) => (
                    <li key={kid.id}>
                      <Link
                        href={kid.href}
                        className={`${d.treeKid} ${lit.kid === kid.id ? d.isActive : ""} ${i === kids.length - 1 ? d.isLast : ""}`}
                        aria-current={lit.current === kid.id ? "page" : undefined}
                      >
                        <span className={d.treeLabel}>{kid.label}</span>
                        <Count count={kid.count} label={kid.countLabel} />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function TreeWithQuery(props: { tree: DockNode[]; label: string }) {
  const pathname = usePathname();
  const query = useSearchParams();
  return <TreeView {...props} pathname={pathname} query={query} />;
}

function TreeWithoutQuery(props: { tree: DockNode[]; label: string }) {
  const pathname = usePathname();
  return <TreeView {...props} pathname={pathname} query={NO_QUERY} />;
}

export default function DockTree(props: { tree: DockNode[]; label: string }) {
  if (props.tree.length === 0) return null;
  return (
    <Suspense fallback={<TreeWithoutQuery {...props} />}>
      <TreeWithQuery {...props} />
    </Suspense>
  );
}
