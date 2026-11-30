import Link from "next/link";
import { startCallFor, type MeetingPerson } from "@/lib/meeting-person";
import StartCallLink from "@/components/StartCallLink";

// One meeting on the Calendar: when (or Now while it runs), what, who it's
// with (their lead when SealMe knows them), then Join and Start call. The
// Dashboard's own month card (MiniCalendar) has a smaller row of its own.
//   detail  more after who it's with, like the length
//   over    it has ended: faded, and nothing to join
//   remove  for a meeting added by hand
export function MeetingRow({
  title,
  time,
  running,
  over = false,
  person,
  detail,
  meetingUrl,
  remove,
}: {
  title: string;
  time: string | null;
  running: boolean;
  over?: boolean;
  person: MeetingPerson | undefined;
  detail?: string | null;
  meetingUrl: string | null;
  remove?: (() => Promise<void>) | null;
}) {
  const lead = person?.lead;
  const other = person?.name ?? person?.email ?? null;
  const extra = [lead?.company, detail].filter(Boolean).join(" · ");
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 border-t px-4 py-3.5 first:border-t-0 sm:px-5" style={{ borderColor: "var(--hairline-soft)" }}>
      <div className="flex min-w-0 flex-1 basis-[240px] items-center gap-3.5" style={over ? { opacity: 0.6 } : undefined}>
        <div
          className={`font-mono-tab flex w-[58px] flex-none justify-center rounded-[10px] px-2 py-1.5 text-[12.5px] font-medium${running ? " chip-success" : ""}`}
          style={running ? undefined : { background: "var(--surface-2)" }}
        >
          {running ? "Now" : (time ?? "Today")}
        </div>
        <div className="min-w-0">
          <div className="truncate text-[14px] font-medium" title={title}>{title}</div>
          {(lead || other || extra) && (
            <div className="flex min-w-0 items-center gap-1.5 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
              {lead ? (
                <>
                  <Link href={`/leads/${lead.id}`} className="truncate font-medium" style={{ color: "var(--accent-blue)" }}>{lead.name}</Link>
                  {lead.isClient && <span className="chip chip-success flex-none text-[11px]">Client</span>}
                </>
              ) : (
                other && <span className="truncate">{other}</span>
              )}
              {extra && <span className="min-w-0 truncate">{lead || other ? `· ${extra}` : extra}</span>}
            </div>
          )}
        </div>
      </div>
      <div className="flex flex-none flex-wrap items-center gap-2">
        {meetingUrl && !over && (
          <a href={meetingUrl} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-sm">
            Join
          </a>
        )}
        <StartCallLink {...startCallFor(person)} className="btn btn-primary btn-sm">
          Start call
        </StartCallLink>
        {remove && (
          <form action={remove}>
            <button type="submit" className="px-1 text-[12px] font-medium" style={{ color: "var(--ink-muted)" }}>
              Remove
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
