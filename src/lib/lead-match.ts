import { prisma } from "@/lib/db";
import type { Lead, Prisma } from "@/generated/prisma/client";

// How a call can be told to be with someone already on file: the email or
// phone it heard (or the rep typed). A name never settles it on its own:
// two people can share a name, and the email tells them apart.
export type LeadProbe = {
  email: string | null; // lowercased
  phone: string | null; // E.164
};

type Candidate = Pick<Lead, "id" | "email" | "phone" | "lastContactedAt" | "updatedAt">;

// The lead on file a call belongs to, or null for a new one: the same email
// (any case) or the same phone. With several, the one worked most recently
// wins.
export function pickLeadMatch<T extends Candidate>(candidates: T[], probe: LeadProbe): T | null {
  const byRecent = [...candidates].sort(
    (a, b) => (b.lastContactedAt?.getTime() ?? 0) - (a.lastContactedAt?.getTime() ?? 0) || b.updatedAt.getTime() - a.updatedAt.getTime(),
  );
  if (probe.email) {
    const email = probe.email.toLowerCase();
    const hit = byRecent.find((c) => c.email?.toLowerCase() === email);
    if (hit) return hit;
  }
  if (probe.phone) {
    const hit = byRecent.find((c) => c.phone === probe.phone);
    if (hit) return hit;
  }
  return null;
}

// Looks the probe up among the leads this rep can see (all of them for a
// call logged without a rep), leaving out the lead the call is on now.
export async function findLeadForCall(args: { workspaceId: string; userId: string | null; excludeId: string; probe: LeadProbe }): Promise<Lead | null> {
  const { workspaceId, userId, excludeId, probe } = args;
  const or: Prisma.LeadWhereInput[] = [];
  if (probe.email) or.push({ email: { equals: probe.email, mode: "insensitive" } });
  if (probe.phone) or.push({ phone: probe.phone });
  if (!or.length) return null;

  let visible: Prisma.LeadWhereInput = {};
  if (userId) {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: { select: { canViewAllDeals: true } } } });
    if (!user?.role?.canViewAllDeals) visible = { OR: [{ ownerId: userId }, { tasks: { some: { assigneeId: userId } } }] };
  }
  const candidates = await prisma.lead.findMany({
    where: { workspaceId, id: { not: excludeId }, AND: [visible, { OR: or }] },
    orderBy: { updatedAt: "desc" },
    take: 50,
  });
  return pickLeadMatch(candidates, probe);
}

// Two "a; b" lists as one, newest first, without repeats.
export function mergeList(newer: string | null, older: string | null): string | null {
  const items = [newer, older].flatMap((s) => (s ? s.split(";") : [])).map((s) => s.trim()).filter(Boolean);
  const seen = new Set<string>();
  const out = items.filter((s) => {
    const key = s.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return out.length ? out.join("; ").slice(0, 2000) : null;
}
