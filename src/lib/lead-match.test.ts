import { beforeEach, describe, expect, it, vi } from "vitest";

const { db } = vi.hoisted(() => ({ db: { lead: { findMany: vi.fn() }, user: { findUnique: vi.fn() } } }));
vi.mock("@/lib/db", () => ({ prisma: db }));

import { findLeadForCall, mergeList, pickLeadMatch } from "./lead-match";
import { overviewLines } from "./lead-overview";

const lead = (id: string, o: Partial<{ name: string; company: string | null; email: string | null; phone: string | null; lastContactedAt: Date | null }> = {}) => ({
  id,
  name: "Megan Ellis",
  company: "Brightwater Coffee Roasters",
  email: null,
  phone: null,
  lastContactedAt: null,
  updatedAt: new Date("2026-10-01T00:00:00Z"),
  ...o,
});
const probe = (o: Partial<{ email: string | null; phone: string | null }> = {}) => ({ email: null, phone: null, ...o });

beforeEach(() => {
  vi.clearAllMocks();
  db.lead.findMany.mockResolvedValue([]);
  db.user.findUnique.mockResolvedValue({ role: { canViewAllDeals: true } });
});

describe("pickLeadMatch", () => {
  it("settles it by email in any case, or by phone, whatever the name", () => {
    expect(pickLeadMatch([lead("a", { email: "Megan@BW.example", name: "M. Ellis" })], probe({ email: "megan@bw.example" }))?.id).toBe("a");
    expect(pickLeadMatch([lead("a", { phone: "+14155550100", company: null })], probe({ phone: "+14155550100" }))?.id).toBe("a");
  });

  it("never goes by the name: the same name with another email or no email is someone else", () => {
    expect(pickLeadMatch([lead("a", { email: "megan@bw.example" })], probe({ email: "megan@other.example" }))).toBeNull();
    expect(pickLeadMatch([lead("a")], probe())).toBeNull();
  });

  it("picks the lead worked most recently when several match", () => {
    const hit = pickLeadMatch(
      [lead("old", { email: "megan@bw.example", lastContactedAt: new Date("2026-09-01T00:00:00Z") }), lead("new", { email: "megan@bw.example", lastContactedAt: new Date("2026-10-06T00:00:00Z") })],
      probe({ email: "megan@bw.example" }),
    );
    expect(hit?.id).toBe("new");
  });
});

describe("findLeadForCall", () => {
  it("looks only at email and phone, never the name", async () => {
    db.lead.findMany.mockResolvedValue([lead("a", { email: "megan@bw.example" })]);
    const hit = await findLeadForCall({ workspaceId: "w1", userId: "u1", excludeId: "l-new", probe: probe({ email: "megan@bw.example", phone: "+14155550100" }) });
    expect(hit?.id).toBe("a");
    const where = db.lead.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ workspaceId: "w1", id: { not: "l-new" } });
    expect(where.AND[1]).toEqual({ OR: [{ email: { equals: "megan@bw.example", mode: "insensitive" } }, { phone: "+14155550100" }] });
    expect(JSON.stringify(where)).not.toContain("name");
  });

  it("finds nothing, without looking, when the call heard no email or phone", async () => {
    expect(await findLeadForCall({ workspaceId: "w1", userId: "u1", excludeId: "l-new", probe: probe() })).toBeNull();
    expect(db.lead.findMany).not.toHaveBeenCalled();
  });

  it("looks only among the leads a rep can see", async () => {
    db.user.findUnique.mockResolvedValue({ role: { canViewAllDeals: false } });
    await findLeadForCall({ workspaceId: "w1", userId: "u1", excludeId: "l-new", probe: probe({ email: "megan@bw.example" }) });
    expect(db.lead.findMany.mock.calls[0][0].where.AND[0]).toEqual({ OR: [{ ownerId: "u1" }, { tasks: { some: { assigneeId: "u1" } } }] });
  });
});

describe("mergeList", () => {
  it("keeps the newer items first and drops repeats", () => {
    expect(mergeList("No budget; Needs legal", "needs legal; Busy season")).toBe("No budget; Needs legal; Busy season");
    expect(mergeList(null, null)).toBeNull();
  });
});

describe("overviewLines", () => {
  it("keeps only bullet lines, as \"- \" bullets, without em dashes", () => {
    expect(overviewLines("Here you go:\n- Agreed on $4,500 — monthly\n* Start Nov 1\nThanks")).toBe("- Agreed on $4,500, monthly\n- Start Nov 1");
    expect(overviewLines("nothing useful")).toBeNull();
  });
});
