import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { NEW_LEAD_NAME } from "@/lib/cold-call";
import type { DealKind } from "@/lib/call-deal";

// Server only (it reads the database). What SealMe has of a call on a lead
// while the desktop app records it, for the Recording pill, the floating
// panel and the "A call is still recording" card. Read by GET
// /api/live-call/[phoneCallId] (the poll) and the liveCallState server
// action. The caller checks who's asking and passes the workspace and the
// leads they can see; a call outside those is null.

export type LiveDoc = { kind: DealKind; dealId: string; template: string | null; filled: number; total: number; missing: string[]; reading: boolean };
// A term the newest document already has, for the chips on the Recording
// popover ("Payment: Net 45").
export type LiveField = { label: string; value: string };
export type LiveCallState = {
  status: string;
  leadId: string | null;
  leadName: string | null;
  leadCompany: string | null;
  startedAt: string;
  heard: string; // the last few lines said, for "it's hearing us"
  words: number;
  docs: LiveDoc[];
  // Up to LIVE_FIELDS_SHOWN filled terms of the newest document, in the
  // document's order. Who the call is with is left out: the popover names
  // them already.
  filledFields: LiveField[];
  canMake: Record<DealKind, boolean>;
};

export type LiveCallScope = { workspaceId: string; leadWhere: Prisma.LeadWhereInput };

const LIVE_FIELDS_SHOWN = 4;
const LIVE_FIELD_CHARS = 40;

// A value short enough for a chip: one line, about 40 characters.
function chipValue(value: string): string {
  const flat = value.replace(/\s+/g, " ").trim();
  return flat.length > LIVE_FIELD_CHARS ? `${flat.slice(0, LIVE_FIELD_CHARS - 1).trimEnd()}…` : flat;
}

// Who it's on, what's been heard lately, and each proposal or contract with
// how many of its terms are in and which are still missing, so the rep can
// ask before the call ends.
export async function loadLiveCallState(phoneCallId: unknown, scope: LiveCallScope): Promise<LiveCallState | null> {
  if (typeof phoneCallId !== "string" || !phoneCallId) return null;
  const call = await prisma.phoneCall.findFirst({
    where: { id: phoneCallId, workspaceId: scope.workspaceId, lead: scope.leadWhere },
    select: { id: true, workspaceId: true, status: true, startedAt: true, transcript: true, leadId: true, lead: { select: { name: true, company: true } } },
  });
  if (!call) return null;
  const [deals, kinds] = await Promise.all([
    prisma.deal.findMany({
      where: { phoneCallId: call.id, trashedAt: null },
      select: { id: true, kind: true, status: true, template: { select: { name: true } }, fields: { where: { fieldKey: { not: "clientEmail" } }, select: { label: true, status: true, fieldKey: true, value: true }, orderBy: { orderIndex: "asc" } } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.contractTemplate.groupBy({ by: ["kind"], where: { workspaceId: call.workspaceId }, _count: true }),
  ]);
  const transcript = (call.transcript ?? "").trim();
  const docs: LiveDoc[] = deals.map((d) => ({
    kind: d.kind === "proposal" ? "proposal" : "contract",
    dealId: d.id,
    template: d.template?.name ?? null,
    filled: d.fields.filter((f) => f.status !== "missing").length,
    total: d.fields.length,
    missing: d.fields.filter((f) => f.status === "missing").map((f) => f.label),
    reading: d.status === "processing",
  }));
  const has = (kind: DealKind) => kinds.some((t) => (kind === "proposal" ? t.kind === "proposal" : t.kind !== "proposal"));
  const newest = deals.at(-1);
  const filledFields: LiveField[] = (newest?.fields ?? [])
    .filter((f) => f.status !== "missing" && f.fieldKey !== "clientName" && !!f.value?.trim())
    .slice(0, LIVE_FIELDS_SHOWN)
    .map((f) => ({ label: f.label, value: chipValue(f.value ?? "") }));
  return {
    status: call.status,
    leadId: call.leadId,
    leadName: call.lead && call.lead.name !== NEW_LEAD_NAME ? call.lead.name : null,
    leadCompany: call.lead?.company?.trim() || null,
    startedAt: call.startedAt.toISOString(),
    heard: transcript.split("\n").slice(-3).join("\n").slice(-400),
    words: transcript ? transcript.split(/\s+/).length : 0,
    docs,
    filledFields,
    canMake: { proposal: has("proposal") && !docs.some((d) => d.kind === "proposal"), contract: has("contract") && !docs.some((d) => d.kind === "contract") },
  };
}
