"use client";

import Link from "next/link";
import { useId, useState } from "react";
import type { RecentCompany } from "@/lib/shell-types";
import { Icon } from "./icons";
import d from "./dock.module.css";

const TAG_CLASS = { good: d.tagGood, new: d.tagNew, due: d.tagDue } as const;

// The leads worked on last, under their companies: the first two companies
// open, the rest folded. A red dot is a lead on a call right now (live:
// desktop calls from the server, plus the viewer's own recording).
// recent: null while the shell's data loads.
export default function RecentLeads({ recent, live }: { recent: RecentCompany[] | null; live: ReadonlySet<string> }) {
  // Folded or unfolded by hand, by company key; the rest follow the default.
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const isOpen = (key: string, index: number) => toggled[key] ?? index < 2;
  const uid = useId();

  return (
    <section className={d.section} aria-labelledby={`${uid}-label`}>
      <div className={d.label}>
        <span id={`${uid}-label`}>Recent leads</span>
        <Link href="/leads" className={`${d.icon} ${d.iconSm}`} aria-label="All leads">
          <Icon name="arrowUR" size={15} stroke={1.8} />
        </Link>
      </div>

      {recent === null ? (
        <div className={d.tree} aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className={d.skelRow}>
              <span className={d.skelMark} />
              <span className={d.skelLine} style={{ width: `${58 - i * 12}%` }} />
            </div>
          ))}
        </div>
      ) : recent.length === 0 ? (
        <p className={d.empty}>No leads yet. Your latest ones show up here.</p>
      ) : (
        <ul className={d.tree} role="list">
          {recent.map((company, index) => {
            const open = isOpen(company.key, index);
            const kidsId = `${uid}-${index}`;
            return (
              <li key={company.key} className={d.treeNode}>
                <button
                  type="button"
                  className={d.treeItem}
                  aria-expanded={open}
                  aria-controls={kidsId}
                  onClick={() => setToggled((prev) => ({ ...prev, [company.key]: !open }))}
                >
                  <span className={open ? `${d.chevR} ${d.isOpen}` : d.chevR}>
                    <Icon name="chevRight" size={15} stroke={1.8} />
                  </span>
                  <span className={d.coMark} style={{ background: company.color }} aria-hidden="true">
                    {company.mark}
                  </span>
                  <span className={d.treeLabel}>{company.label}</span>
                  <span className={`${d.count} ${d.countQuiet}`} aria-hidden="true">
                    {company.leads.length}
                  </span>
                  <span className="sr-only">
                    , {company.leads.length} {company.leads.length === 1 ? "lead" : "leads"}
                  </span>
                </button>
                {open && (
                  <ul id={kidsId} className={d.treeKids} role="list">
                    {company.leads.map((lead, i) => (
                      <li key={lead.id}>
                        <Link href={lead.href} className={i === company.leads.length - 1 ? `${d.treeKid} ${d.isLast}` : d.treeKid}>
                          <span className={d.av} style={{ background: lead.color }} aria-hidden="true">
                            {lead.initials}
                          </span>
                          <span className={d.treeLabel}>{lead.name}</span>
                          {live.has(lead.id) && (
                            <span className={d.liveDot} title="On a call now">
                              <span className="sr-only">On a call now</span>
                            </span>
                          )}
                          {lead.tag && <span className={`${d.tag} ${TAG_CLASS[lead.tag.tone]}`}>{lead.tag.label}</span>}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <Link href="/leads/new" className={d.newLead}>
        <Icon name="plus" size={16} stroke={1.8} />
        New lead
      </Link>
    </section>
  );
}
