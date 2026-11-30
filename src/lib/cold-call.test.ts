import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { db, extract, findLead, leadChanges } = vi.hoisted(() => ({
  db: {
    task: { findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
    phoneCall: { update: vi.fn(), create: vi.fn(), findUnique: vi.fn(), findFirst: vi.fn() },
    lead: { update: vi.fn(), deleteMany: vi.fn() },
    deal: { updateMany: vi.fn() },
    client: { findFirst: vi.fn() },
    $executeRaw: vi.fn(),
    $transaction: vi.fn(),
  },
  extract: vi.fn(),
  findLead: vi.fn(),
  leadChanges: vi.fn(() => ({ leadId: "", changed: [], previousStage: null })),
}));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/extract-cold-call", () => ({ extractColdCall: extract }));
vi.mock("@/lib/lead-match", () => ({ findLeadForCall: findLead, mergeList: (a: string | null) => a }));
vi.mock("@/lib/viewer-time", () => ({ dayInZone: (d: Date) => d.toISOString().slice(0, 10) }));
vi.mock("@/lib/webhook-events", () => ({
  dispatchCallCompleted: async () => {},
  dispatchLeadsUpdated: async () => {},
  dispatchMeetingsBooked: async () => {},
  dispatchTasksCompleted: async () => {},
  leadChanges,
}));
vi.mock("@/lib/lead-overview", () => ({ refreshLeadOverview: async () => {} }));
vi.mock("@/lib/lead-pipeline", () => ({ refreshLeadPipeline: async () => {}, wentOutWhere: { sentAt: "went out" }, INACTIVE_STAGES: ["lost", "not_now", "not_signed"] }));

import { applyColdCall, LEAD_FROM_NAME, leadAfterCall, NEW_LEAD_NAME } from "./cold-call";
import type { Lead } from "@/generated/prisma/client";

// The placeholder lead a live call started on, with the "New client" its
// documents went to.
const placeholder = { id: "l-new", name: NEW_LEAD_NAME, company: null, email: null, phone: null, title: null, summary: null, stage: "new", pipelineStage: "new", convertedClientId: "c-new" } as unknown as Lead;
const heard = {
  outcome: "interested",
  connected: true,
  summary: "Wants five seats",
  notes: null,
  contactName: "Dana Reyes",
  title: null,
  company: "Northwind",
  email: "dana@northwind.test",
  phone: null,
  isDecisionMaker: null,
  interest: null,
  painPoints: null,
  objections: null,
  nextStep: null,
  nextStepDate: null,
  nextStepTime: null,
  usage: { inputTokens: 900, outputTokens: 120, costUsd: 0.0015 },
  raw: { outcome: "interested" },
};

function run() {
  return applyColdCall({ workspaceId: "w1", userId: "u1", lead: placeholder, transcript: "Client: I'm Dana.", timeZone: "UTC", phoneCallId: "pc1", mode: "sales", closesMeeting: true, deferCompleted: true });
}

// The real today, for every test; the calls below happened on it unless
// they say otherwise.
const NOW = new Date("2026-11-14T15:00:00Z");

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  db.phoneCall.findUnique.mockResolvedValue({ startedAt: new Date("2026-11-14T14:30:00Z"), extracted: null });
  // No newer call on the lead: this one is its latest.
  db.phoneCall.findFirst.mockResolvedValue(null);
  extract.mockResolvedValue(heard);
  db.task.findFirst.mockResolvedValue(null);
  db.task.findMany.mockResolvedValue([]);
  db.phoneCall.update.mockImplementation(() => ({ id: "pc1" }));
  db.lead.update.mockImplementation(() => ({ id: "lead" }));
  db.deal.updateMany.mockImplementation(() => ({ count: 1 }));
  db.lead.deleteMany.mockImplementation(() => ({ count: 1 }));
  db.$executeRaw.mockImplementation(() => ({ raw: true }));
  db.$transaction.mockImplementation(async (ops: unknown[]) => ops);
  db.client.findFirst.mockImplementation(async ({ where }: { where: { id: string } }) => (where.id === "c-dana" ? { id: "c-dana" } : null));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("A live call whose placeholder lead turns out to be someone on file", () => {
  it("moves the call's documents to that lead's own client, and drops the duplicate client once nothing has it", async () => {
    findLead.mockResolvedValue({ ...placeholder, id: "l-dana", name: "Dana Reyes", convertedClientId: "c-dana" });

    expect((await run()).leadId).toBe("l-dana");

    expect(db.client.findFirst).toHaveBeenCalledWith({ where: { id: "c-dana", workspaceId: "w1" }, select: { id: true } });
    // A document that already went out keeps its client (its portal link lists it).
    expect(db.deal.updateMany).toHaveBeenCalledWith({
      where: { phoneCallId: "pc1", leadId: "l-new", OR: [{ contract: null }, { contract: { NOT: { sentAt: "went out" } } }] },
      data: { clientId: "c-dana" },
    });
    expect(db.deal.updateMany).toHaveBeenCalledWith({ where: { phoneCallId: "pc1", leadId: "l-new" }, data: { leadId: "l-dana" } });
    const ops = db.$transaction.mock.calls[0][0] as unknown[];
    const [sql, ...values] = db.$executeRaw.mock.calls[0] as [string[], ...unknown[]];
    const text = sql.join("?");
    expect(text).toContain('DELETE FROM "Client"');
    // Only when no deal, no lead, no portal link and no CRM record has it.
    expect(text).toContain('NOT EXISTS (SELECT 1 FROM "Deal" d WHERE d."clientId" = c.id)');
    expect(text).toContain('NOT EXISTS (SELECT 1 FROM "Lead" l WHERE l."convertedClientId" = c.id)');
    expect(text).toContain('"portalToken" IS NULL');
    expect(values).toEqual(["c-new", "w1"]);
    // After the deals move and the placeholder lead goes, in the same transaction.
    const moved = db.deal.updateMany.mock.results[0].value;
    const leadGone = db.lead.deleteMany.mock.results[0].value;
    const clientGone = db.$executeRaw.mock.results[0].value;
    expect(ops.indexOf(moved)).toBeLessThan(ops.indexOf(leadGone));
    expect(ops.indexOf(leadGone)).toBeLessThan(ops.indexOf(clientGone));
  });

  it("brings the placeholder's client along to a lead that has none (or whose client is gone), and keeps it", async () => {
    for (const convertedClientId of [null, "c-deleted"]) {
      vi.clearAllMocks();
      findLead.mockResolvedValue({ ...placeholder, id: "l-dana", name: "Dana Reyes", convertedClientId });

      await run();

      expect(db.deal.updateMany).toHaveBeenCalledTimes(1);
      expect(db.deal.updateMany).toHaveBeenCalledWith({ where: { phoneCallId: "pc1", leadId: "l-new" }, data: { leadId: "l-dana" } });
      expect(db.lead.update.mock.calls[0][0]).toMatchObject({ where: { id: "l-dana" }, data: { convertedClientId: "c-new" } });
      expect(db.$executeRaw).not.toHaveBeenCalled();
    }
  });

  it("leaves a call's model use to the caller, which adds it to what the call already took", async () => {
    findLead.mockResolvedValue(null);

    await run();

    const data = db.phoneCall.update.mock.calls[0][0].data;
    expect(data).not.toHaveProperty("aiInputTokens");
    expect(data).not.toHaveProperty("aiOutputTokens");
    expect(db.deal.updateMany).not.toHaveBeenCalled();
    expect(db.$executeRaw).not.toHaveBeenCalled();
  });
});

describe("Who a call is with: the email or phone, never the name", () => {
  // A lead Start a call made from a name the rep typed, before the call
  // heard anything else.
  const typed = { ...placeholder, id: "l-typed", name: "Dana Reyes", convertedClientId: null } as unknown as Lead;
  const runOn = (lead: Lead) => applyColdCall({ workspaceId: "w1", userId: "u1", lead, transcript: "Client: I'm Dana.", timeZone: "UTC", phoneCallId: "pc1" });

  it("asks only by the email or phone heard, for a placeholder too", async () => {
    findLead.mockResolvedValue(null);
    await run();
    expect(findLead).toHaveBeenCalledWith({ workspaceId: "w1", userId: "u1", excludeId: "l-new", probe: { email: "dana@northwind.test", phone: null } });
  });

  it("moves a call whose lead came from a typed name onto the lead on file with the email it heard, and drops the lead it made", async () => {
    db.phoneCall.findUnique.mockResolvedValue({ startedAt: NOW, extracted: { [LEAD_FROM_NAME]: "l-typed" } });
    findLead.mockResolvedValue({ ...placeholder, id: "l-dana", name: "Dana R.", email: "dana@northwind.test", convertedClientId: null });

    const done = await runOn(typed);

    expect(done).toMatchObject({ leadId: "l-dana", leadName: "Dana R.", matched: true });
    // Read before the call is written over.
    expect(db.phoneCall.findUnique).toHaveBeenCalledWith({ where: { id: "pc1" }, select: { startedAt: true, extracted: true } });
    expect(db.phoneCall.update.mock.calls[0][0].data.leadId).toBe("l-dana");
    expect(db.deal.updateMany).toHaveBeenCalledWith({ where: { phoneCallId: "pc1", leadId: "l-typed" }, data: { leadId: "l-dana" } });
    // Not named NEW_LEAD_NAME: its id, and only once nothing else is on it.
    expect(db.lead.deleteMany).toHaveBeenCalledWith({ where: { id: "l-typed", phoneCalls: { none: {} }, tasks: { none: {} }, callIntents: { none: {} }, deals: { none: {} } } });
  });

  it("keeps the typed lead, with the email it heard, when nobody on file has it", async () => {
    db.phoneCall.findUnique.mockResolvedValue({ startedAt: NOW, extracted: { [LEAD_FROM_NAME]: "l-typed" } });
    findLead.mockResolvedValue(null);

    const done = await runOn(typed);

    expect(done).toMatchObject({ leadId: "l-typed", matched: false });
    expect(db.lead.update.mock.calls[0][0]).toMatchObject({ where: { id: "l-typed" }, data: { email: "dana@northwind.test" } });
    expect(db.lead.deleteMany).not.toHaveBeenCalled();
  });

  it("leaves a lead the rep picked (or one an earlier call made) where it is", async () => {
    await runOn(typed);
    expect(findLead).not.toHaveBeenCalled();
    expect(db.lead.update.mock.calls[0][0].where).toEqual({ id: "l-typed" });
  });

  it("leaves a lead picked in the Calls inbox on a try again alone, though the call first made its own from a name", async () => {
    // Start a call made l-typed from a name; the rep then processed the call
    // again on a lead from their list.
    db.phoneCall.findUnique.mockResolvedValue({ startedAt: NOW, extracted: { [LEAD_FROM_NAME]: "l-typed" } });
    findLead.mockResolvedValue({ ...placeholder, id: "l-dana", name: "Dana R.", email: "dana@northwind.test", convertedClientId: null });

    const done = await runOn({ ...typed, id: "l-picked", name: "Dana Reyes (Acme)" } as Lead);

    expect(findLead).not.toHaveBeenCalled();
    expect(done).toMatchObject({ leadId: "l-picked", matched: false });
    expect(db.lead.deleteMany).not.toHaveBeenCalled();
  });
});

describe("A call that happened before it was saved", () => {
  const lastWeek = new Date("2026-11-06T16:00:00Z");
  const on = (lead: Partial<Lead> = {}) => applyColdCall({ workspaceId: "w1", userId: "u1", lead: { ...placeholder, name: "Dana", ...lead } as Lead, transcript: "x", timeZone: "UTC", phoneCallId: "pc1" });

  beforeEach(() => {
    db.phoneCall.findUnique.mockResolvedValue({ startedAt: lastWeek, extracted: null });
  });

  it("reads relative days from the call's day, and makes it the last contact", async () => {
    await on();
    expect(extract.mock.calls[0][2]).toBe("2026-11-06");
    expect(db.lead.update.mock.calls[0][0].data.lastContactedAt).toEqual(lastWeek);
  });

  it("never moves the last contact back", async () => {
    await on({ lastContactedAt: new Date("2026-11-10T10:00:00Z") });
    expect(db.lead.update.mock.calls[0][0].data).not.toHaveProperty("lastContactedAt");
  });

  it("makes a follow-up only for a day still ahead of today", async () => {
    extract.mockResolvedValue({ ...heard, nextStep: "Call back", nextStepDate: "2026-11-10", nextStepTime: null });
    await on();
    expect(db.task.create).not.toHaveBeenCalled();

    vi.clearAllMocks();
    db.task.create.mockImplementation(() => ({ id: "t1" }));
    extract.mockResolvedValue({ ...heard, nextStep: "Call back", nextStepDate: "2026-11-17", nextStepTime: null });
    const done = await on();
    expect(done.followUp).toEqual({ type: "follow_up", date: "2026-11-17", time: null });
    expect(db.task.create.mock.calls[0][0].data).toMatchObject({ dueDate: new Date("2026-11-17T00:00:00Z") });
  });

  it("counts a call saved here for the first time from now", async () => {
    db.phoneCall.create.mockImplementation(() => ({ id: "pc2" }));
    await applyColdCall({ workspaceId: "w1", userId: "u1", lead: { ...placeholder, name: "Dana" } as Lead, transcript: "x", timeZone: "UTC" });
    expect(db.phoneCall.findUnique).not.toHaveBeenCalled();
    // Nothing on the lead can be newer than now.
    expect(db.phoneCall.findFirst).not.toHaveBeenCalled();
    expect(extract.mock.calls[0][2]).toBe("2026-11-14");
    expect(db.phoneCall.create.mock.calls[0][0].data.startedAt).toEqual(NOW);
  });

  it("marks it written up after the model call, moments before the follow-up it sets", async () => {
    const later = new Date(NOW.getTime() + 45_000);
    extract.mockImplementation(async () => {
      vi.setSystemTime(later);
      return { ...heard, nextStep: "Call back", nextStepDate: "2026-11-17", nextStepTime: null };
    });
    db.task.create.mockImplementation(() => ({ id: "t1" }));
    await on();
    expect(db.phoneCall.update.mock.calls[0][0].data.processedAt).toEqual(later);
    // Relative days still count from the call's own day.
    expect(extract.mock.calls[0][2]).toBe("2026-11-06");
    expect(db.task.create).toHaveBeenCalled();
  });

  it("never closes a task made after the call happened", async () => {
    await on();
    expect(db.task.findFirst.mock.calls[0][0].where).toMatchObject({ status: "open", createdAt: { lte: lastWeek } });
    await applyColdCall({ workspaceId: "w1", userId: "u1", lead: { ...placeholder, name: "Dana" } as Lead, transcript: "x", timeZone: "UTC", phoneCallId: "pc1", closesMeeting: true });
    expect(db.task.findMany.mock.calls[0][0].where).toMatchObject({ type: "sales_call", createdAt: { lte: lastWeek } });
  });

  describe("written up after a newer call on the same lead", () => {
    // What the newer call (and the rep) left on the lead.
    const after = { summary: "Booked a demo for Friday", interest: "hot", isDecisionMaker: true, painPoints: "Manual invoicing", objections: null, nextStep: "Demo", nextStepAt: new Date("2026-11-20T00:00:00Z"), stage: "meeting", pipelineStage: "lost" };
    const olderReading = { ...heard, outcome: "not_interested", summary: "Not now, too busy", interest: "cold", isDecisionMaker: false, painPoints: "Old CRM", objections: "Price", nextStep: "Call back", nextStepDate: "2026-11-17", nextStepTime: null };

    beforeEach(() => {
      db.phoneCall.findFirst.mockResolvedValue({ id: "pc-newer" });
      extract.mockResolvedValue(olderReading);
    });

    it("is just history: what the newer call left stays, and only blanks are filled in", async () => {
      const done = await on(after as Partial<Lead>);

      expect(db.phoneCall.findFirst).toHaveBeenCalledWith({ where: { leadId: "l-new", status: "processed", id: { not: "pc1" }, startedAt: { gt: lastWeek } }, select: { id: true } });
      const data = db.lead.update.mock.calls[0][0].data;
      expect(data.summary).toBe("Booked a demo for Friday");
      for (const key of ["interest", "isDecisionMaker", "painPoints", "nextStep", "nextStepAt", "stage", "pipelineStage"]) expect(data).not.toHaveProperty(key);
      // Nothing was on the lead for these.
      expect(data).toMatchObject({ objections: "Price", company: "Northwind" });
      expect(done.stage).toBeNull();
      // Its next step isn't the lead's: no to-do from it.
      expect(done.followUp).toBeNull();
      expect(db.task.create).not.toHaveBeenCalled();
      // The call itself keeps its own reading.
      expect(db.phoneCall.update.mock.calls[0][0].data).toMatchObject({ summary: "Not now, too busy", outcome: "not_interested" });
    });

    it("fills in a lead that has nothing yet, next step and its to-do included", async () => {
      db.task.create.mockImplementation(() => ({ id: "t1" }));
      extract.mockResolvedValue({ ...olderReading, outcome: "follow_up" });
      const done = await on({ summary: null, interest: null, isDecisionMaker: null, painPoints: null, nextStep: null });

      expect(db.lead.update.mock.calls[0][0].data).toMatchObject({ summary: "Not now, too busy", interest: "cold", isDecisionMaker: false, painPoints: "Old CRM", nextStep: "Call back", nextStepAt: new Date("2026-11-17T00:00:00Z") });
      expect(done.followUp).toEqual({ type: "follow_up", date: "2026-11-17", time: null });
    });

    it("writes over the lead as usual when no newer call is on it", async () => {
      db.phoneCall.findFirst.mockResolvedValue(null);
      const done = await on(after as Partial<Lead>);

      expect(db.lead.update.mock.calls[0][0].data).toMatchObject({ summary: "Not now, too busy", interest: "cold", isDecisionMaker: false, painPoints: "Old CRM", nextStep: "Call back", stage: "lost", pipelineStage: "lost" });
      expect(done.stage).toBe("lost");
    });
  });
});

describe("Where a call puts the lead on the Leads list", () => {
  it("takes a lead that wasn't interested off Active, and brings one set aside back for any other answer", async () => {
    findLead.mockResolvedValue(null);
    extract.mockResolvedValue({ ...heard, outcome: "not_interested" });
    await run();
    expect(db.lead.update.mock.calls[0][0].data).toMatchObject({ stage: "lost", pipelineStage: "lost" });

    // A lead already lost hears "not interested" again: still lost.
    vi.clearAllMocks();
    extract.mockResolvedValue({ ...heard, outcome: "not_interested" });
    await applyColdCall({ workspaceId: "w1", userId: "u1", lead: { ...placeholder, name: "Dana", stage: "lost", pipelineStage: "lost" } as unknown as Lead, transcript: "x", timeZone: "UTC", phoneCallId: "pc1", mode: "sales", closesMeeting: true, deferCompleted: true });
    expect(db.lead.update.mock.calls[0][0].data.pipelineStage).toBe("lost");

    // Interested this time: back on Active.
    vi.clearAllMocks();
    extract.mockResolvedValue(heard);
    await applyColdCall({ workspaceId: "w1", userId: "u1", lead: { ...placeholder, name: "Dana", stage: "lost", pipelineStage: "lost" } as unknown as Lead, transcript: "x", timeZone: "UTC", phoneCallId: "pc1", mode: "sales", closesMeeting: true, deferCompleted: true });
    expect(db.lead.update.mock.calls[0][0].data.pipelineStage).toBe("new");

    // A client stays a client.
    vi.clearAllMocks();
    extract.mockResolvedValue({ ...heard, outcome: "not_interested" });
    await applyColdCall({ workspaceId: "w1", userId: "u1", lead: { ...placeholder, name: "Dana", stage: "converted", pipelineStage: "client", isClient: true } as unknown as Lead, transcript: "x", timeZone: "UTC", phoneCallId: "pc1", mode: "sales", closesMeeting: true, deferCompleted: true });
    expect(db.lead.update.mock.calls[0][0].data).not.toHaveProperty("pipelineStage");
  });
});

describe("Where a call leaves a lead", () => {
  const at = (stage: string, pipelineStage: string, isClient = false) => ({ stage, pipelineStage, isClient });

  it("takes a lead off Active when it's not interested, but never a client", () => {
    expect(leadAfterCall(at("contacted", "proposal_sent"), "not_interested")).toEqual({ stage: "lost", pipelineStage: "lost" });
    expect(leadAfterCall(at("lost", "not_now"), "not_interested")).toEqual({ pipelineStage: "lost" });
    expect(leadAfterCall(at("converted", "client", true), "not_interested")).toEqual({});
  });

  it("brings a set-aside lead back for any other call, and a lost one is contacted unless the call moved it further", () => {
    expect(leadAfterCall(at("lost", "lost"), "voicemail")).toEqual({ stage: "contacted", pipelineStage: "new" });
    expect(leadAfterCall(at("lost", "lost"), null)).toEqual({ stage: "contacted", pipelineStage: "new" });
    expect(leadAfterCall(at("lost", "not_now"), "interested")).toEqual({ stage: "interested", pipelineStage: "new" });
    expect(leadAfterCall(at("contacted", "not_signed"), "no_answer")).toEqual({ pipelineStage: "new" });
    expect(leadAfterCall(at("new", "proposal_sent"), "follow_up")).toEqual({ stage: "contacted" });
    expect(leadAfterCall(at("meeting", "new"), "voicemail")).toEqual({});
  });

  it("makes a lost lead a voicemail brings back contacted for the API too", async () => {
    findLead.mockResolvedValue(null);
    extract.mockResolvedValue({ ...heard, outcome: "voicemail", connected: false });
    const lost = { ...placeholder, name: "Dana", stage: "lost", pipelineStage: "lost" } as unknown as Lead;
    const done = await applyColdCall({ workspaceId: "w1", userId: "u1", lead: lost, transcript: "x", timeZone: "UTC", phoneCallId: "pc1" });
    expect(db.lead.update.mock.calls[0][0].data).toMatchObject({ stage: "contacted", pipelineStage: "new" });
    expect(done.stage).toBe("contacted");
    // lead.updated goes out with the stage change.
    expect(leadChanges).toHaveBeenCalledWith("l-new", lost, expect.objectContaining({ stage: "contacted" }));
  });
});
