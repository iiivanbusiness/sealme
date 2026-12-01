import Link from "next/link";
import type { PaperCard } from "@/lib/dashboard-overview";
import WaxSeal from "@/components/WaxSeal";
import { Icon } from "./icons";
import d from "./dashboard.module.css";
import p from "./papers.module.css";
import ui from "./ui.module.css";

const CHIP: Record<PaperCard["status"]["tone"], string> = { good: ui.chipGood, new: ui.chipNew, due: ui.chipDue, urgent: ui.chipUrgent, quiet: ui.chipQuiet };
// The made-up lines of text on the paper, a little uneven like real ones.
const LINES = ["94%", "80%", "88%", "56%"];

// "Valid until Dec 12" as a clause on the paper: the words and the date.
function validParts(valid: string): [string, string] {
  const m = /^(Valid until)\s+(.+)$/.exec(valid);
  return m ? [m[1], m[2]] : [valid, ""];
}

// One proposal or contract, drawn as the paper itself: what it is, between
// whom, the fee, and where it stands (a DRAFT stamp, Sign here, names on
// the signature lines, or our wax seal once it's signed). The whole card
// opens the deal.
function Paper({ paper, workspace, index }: { paper: PaperCard; workspace: string | null; index: number }) {
  const { href, kind, title, client, amount, status, when, opened, validUntil, signers, sealed, signHere, draft } = paper;
  const proposal = kind === "Proposal";
  const us = workspace?.trim() || null;
  const said = `See details: ${title}, ${client}. ${status.label}${when ? `, ${when}` : ""}`;
  return (
    <li className={p.item} style={{ animationDelay: `${120 + index * 60}ms` }} data-paper={paper.id}>
      <Link href={href} className={p.card} aria-label={said}>
        <span className={p.stack} aria-hidden>
          <span className={p.paper}>
            <span className={p.fold} />
            <span className={p.kind}>{kind}</span>
            <span className={p.title}>{title}</span>
            <span className={p.parties}>{us ? `${client} and ${us}` : client}</span>
            <span className={p.lines}>
              {LINES.map((w) => (
                <i key={w} style={{ width: w }} />
              ))}
            </span>
            {amount && (
              <span className={p.clause} data-clause="fee">
                Fee<em>{amount}</em>
              </span>
            )}
            {!proposal && validUntil && (
              <span className={p.clause} data-clause="valid">
                {validParts(validUntil)[0]}
                <em>{validParts(validUntil)[1]}</em>
              </span>
            )}
            <span className={p.bottom}>
              {proposal ? (
                (validUntil || opened) && (
                  <span className={p.valid}>
                    <span>{validUntil}</span>
                    {opened && (
                      <span className={p.views} data-opened>
                        <Icon name="eye" size={11} stroke={2} />
                        Opened
                      </span>
                    )}
                  </span>
                )
              ) : (
                <span className={p.sign}>
                  <span className={p.sig}>
                    <span className={p.sigName} data-signed={signers.client ? "client" : undefined}>{signers.client ?? ""}</span>
                    <i />
                    <small>{client}</small>
                  </span>
                  <span className={p.sig}>
                    <span className={p.sigName} data-signed={signers.us ? "us" : undefined}>{signers.us ?? ""}</span>
                    <i />
                    <small>{us ?? "Your team"}</small>
                  </span>
                </span>
              )}
            </span>
            {!proposal && opened && !sealed && (
              <span className={`${p.views} ${p.viewsFloat}`} data-opened>
                <Icon name="eye" size={11} stroke={2} />
                Opened
              </span>
            )}
            {signHere && (
              <span className={p.signHere} data-sign-here>
                Sign here
              </span>
            )}
            {draft && (
              <span className={p.draft} data-draft>
                DRAFT
              </span>
            )}
            {sealed && (
              <span className={p.seal} data-sealed>
                <WaxSeal size={52} />
              </span>
            )}
          </span>
          <span className={p.details}>
            See details
            <Icon name="arrowUR" size={14} stroke={2} />
          </span>
        </span>
        <span className={p.meta}>
          <span className={p.name}>{client}</span>
          <span className={p.row}>
            <span className={`${ui.chip} ${CHIP[status.tone]}`}>{status.label}</span>
            {when && <span className={p.when}>{when}</span>}
          </span>
        </span>
      </Link>
    </li>
  );
}

// "Proposals and contracts" on the Dashboard: the last few, newest first,
// as paper. With none yet, one short line in their place, so the menu's
// link here (/dashboard#papers) always lands on something; the page's
// Upload or paste a call is the way to a first one. The page leaves the
// strip out in the iPhone app, which has no contracts. No count and no
// See all: there is no page that lists them all yet.
export default function PaperStrip({ papers, workspace }: { papers: PaperCard[]; workspace: string | null }) {
  return (
    <section id="papers" aria-labelledby="papers-h" className={`scroll-mt-4 ${d.block}`}>
      <div className={d.blockHead}>
        <h2 id="papers-h" className={d.blockTitle}>
          Proposals and contracts
        </h2>
      </div>
      {papers.length === 0 ? (
        <p className={`${ui.card} ${p.empty}`} data-empty>
          <span className={p.emptyIcon} aria-hidden>
            <Icon name="doc" />
          </span>
          Proposals and contracts you send show up here.
        </p>
      ) : (
        <ul className={p.papers}>
          {papers.map((paper, i) => (
            <Paper key={paper.id} paper={paper} workspace={workspace} index={i} />
          ))}
        </ul>
      )}
    </section>
  );
}
