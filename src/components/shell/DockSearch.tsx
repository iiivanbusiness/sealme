"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState, useSyncExternalStore } from "react";
import type { SearchResponse, SearchResult } from "@/lib/shell-types";
import { matchPages, type SearchPage } from "@/lib/nav-config";
import { Icon } from "./icons";
import { useShell } from "./ShellFrame";
import d from "./dock.module.css";

const DEBOUNCE_MS = 200;
const MIN_SERVER_CHARS = 2;

const noSubscription = () => () => {};
const isApple = () => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

type Found = { q: string; results: SearchResult[] };

// What's shown for the words typed: the server's leads, companies and
// documents (from the last answer while a newer one is on its way, when it
// was for the same words with a letter more or less), then the pages.
export function searchResults(term: string, found: Found | null, pages: SearchPage[]): { results: SearchResult[]; loading: boolean } {
  const pageHits: SearchResult[] = matchPages(pages, term).map((p) => ({ kind: "Page", label: p.label, sub: p.sub, href: p.href }));
  if (term.length < MIN_SERVER_CHARS) return { results: pageHits, loading: false };
  const fresh = found?.q === term;
  const related = found && (term.startsWith(found.q) || found.q.startsWith(term));
  const server = fresh || related ? found!.results.slice(0, 6) : [];
  return { results: [...server, ...pageHits], loading: !fresh };
}

// The dock's search box: Cmd+K (Ctrl+K) from anywhere, results as you type,
// arrow keys to move, Enter to open, Escape to clear.
export default function DockSearch({ pages, phone }: { pages: SearchPage[]; phone: boolean }) {
  const router = useRouter();
  const { searchInputRef, closeOverlay } = useShell();
  const [q, setQ] = useState("");
  const [focused, setFocused] = useState(false);
  const [found, setFound] = useState<Found | null>(null);
  const [active, setActive] = useState(0);
  const apple = useSyncExternalStore(noSubscription, isApple, () => true);
  const listId = useId();
  const term = q.trim();

  useEffect(() => {
    if (term.length < MIN_SERVER_CHARS) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(term)}`, { signal: ctrl.signal, cache: "no-store" })
        .then((res) => (res.ok ? (res.json() as Promise<SearchResponse>) : { results: [] }))
        .then((body) => setFound({ q: term, results: Array.isArray(body.results) ? body.results : [] }))
        .catch(() => {
          // Aborted by the next keystroke, or offline: the pages still show.
        });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [term]);

  const { results, loading } = searchResults(term, found, pages);
  const open = focused && term.length > 0;
  const current = results.length ? Math.min(active, results.length - 1) : -1;
  const optionId = (i: number) => `${listId}-opt-${i}`;

  function go(href: string) {
    setQ("");
    setActive(0);
    searchInputRef.current?.blur();
    closeOverlay();
    router.push(href);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" && results.length) {
      e.preventDefault();
      setActive((current + 1) % results.length);
    } else if (e.key === "ArrowUp" && results.length) {
      e.preventDefault();
      setActive((current - 1 + results.length) % results.length);
    } else if (e.key === "Enter" && current >= 0) {
      e.preventDefault();
      go(results[current].href);
    } else if (e.key === "Escape") {
      if (q) {
        // Clears the words without also closing the menu around it.
        e.preventDefault();
        e.stopPropagation();
        setQ("");
        setActive(0);
      } else {
        e.currentTarget.blur();
      }
    }
  }

  return (
    <div
      className={d.search}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
      }}
    >
      <label className={d.searchBox}>
        <Icon name="search" size={17} stroke={1.7} />
        <input
          ref={searchInputRef}
          type="search"
          className={d.searchInput}
          placeholder={phone ? "Search leads and pages" : "Search leads, contracts, pages"}
          aria-label="Search"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && current >= 0 ? optionId(current) : undefined}
          autoComplete="off"
          spellCheck={false}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
        />
        <kbd className={d.kbd} aria-hidden="true">
          {apple ? "⌘K" : "Ctrl K"}
        </kbd>
      </label>

      {open && (
        // Clicking a result mustn't blur the box first, or the list would
        // close before the click lands.
        <div className={d.searchPop} onMouseDown={(e) => e.preventDefault()}>
          <div id={listId} role="listbox" aria-label="Search results" className={d.searchList}>
            {results.map((r, i) => (
              <Link
                key={`${r.kind}:${r.href}:${i}`}
                id={optionId(i)}
                href={r.href}
                role="option"
                aria-selected={i === current}
                tabIndex={-1}
                className={i === current ? `${d.searchItem} ${d.searchItemOn}` : d.searchItem}
                onMouseEnter={() => setActive(i)}
                onClick={(e) => {
                  e.preventDefault();
                  go(r.href);
                }}
              >
                <span className={d.searchKind}>{r.kind}</span>
                <span className={d.searchLabel}>{r.label}</span>
                {r.sub && <span className={d.searchSub}>{r.sub}</span>}
              </Link>
            ))}
          </div>
          {results.length === 0 &&
            (loading ? (
              <div className={d.searchEmpty} role="status">
                Searching...
              </div>
            ) : term.length < MIN_SERVER_CHARS ? (
              <div className={d.searchEmpty} role="status">
                Keep typing to search leads
              </div>
            ) : (
              <div className={d.searchEmpty} role="status">
                No matches for &quot;{term}&quot;
              </div>
            ))}
        </div>
      )}
    </div>
  );
}
