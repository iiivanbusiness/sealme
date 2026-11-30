import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { phoneCall, task, salesforce, ghl, reportError } = vi.hoisted(() => ({
  phoneCall: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn(async () => ({})) },
  task: { findFirst: vi.fn() },
  salesforce: { get: vi.fn(), request: vi.fn(), convertedStatuses: vi.fn() },
  ghl: { addNote: vi.fn(async () => "note1"), addTask: vi.fn(async () => {}), callNote: vi.fn(() => "note body") },
  reportError: vi.fn(async () => {}),
}));
vi.mock("@/lib/db", () => ({ prisma: { phoneCall, task, lead: { update: vi.fn() } } }));
vi.mock("@/lib/error-report", () => ({ reportError }));
vi.mock("@/lib/gohighlevel", () => ({
  addGhlNote: ghl.addNote,
  addGhlTask: ghl.addTask,
  createGhlOpportunity: vi.fn(),
  ghlCallNote: ghl.callNote,
  upsertGhlContact: vi.fn(),
}));
vi.mock("@/lib/salesforce", () => ({
  salesforceGet: salesforce.get,
  salesforceRequest: salesforce.request,
  salesforceConvertedLeadStatuses: salesforce.convertedStatuses,
  SALESFORCE_API_VERSION: "v62.0",
}));

import { callDay, hubspotLeadStatusFor, nextStepSince, pushCallToCrm, salesforceLeadStatusFor } from "./crm-call-sync";

const DEFAULT_SALESFORCE = ["Open - Not Contacted", "Working - Contacted", "Closed - Converted", "Closed - Not Converted"];

describe("Call outcome to CRM lead status", () => {
  it("uses HubSpot's built-in lead statuses", () => {
    expect(hubspotLeadStatusFor("voicemail")).toBe("ATTEMPTED_TO_CONTACT");
    expect(hubspotLeadStatusFor("no_answer")).toBe("ATTEMPTED_TO_CONTACT");
    expect(hubspotLeadStatusFor("meeting_booked")).toBe("IN_PROGRESS");
    expect(hubspotLeadStatusFor("follow_up")).toBe("CONNECTED");
    expect(hubspotLeadStatusFor("not_interested")).toBe("UNQUALIFIED");
    expect(hubspotLeadStatusFor("something_new")).toBeNull();
  });

  it("picks from the org's own Salesforce statuses", () => {
    expect(salesforceLeadStatusFor("interested", DEFAULT_SALESFORCE)).toBe("Working - Contacted");
    expect(salesforceLeadStatusFor("voicemail", DEFAULT_SALESFORCE)).toBe("Working - Contacted");
    expect(salesforceLeadStatusFor("not_interested", DEFAULT_SALESFORCE)).toBe("Closed - Not Converted");
    expect(salesforceLeadStatusFor("interested", ["New", "Nurturing", "Qualified"])).toBeNull();
    expect(salesforceLeadStatusFor("not_interested", ["Open", "Disqualified"])).toBe("Disqualified");
  });
});

describe("The day a call is logged on", () => {
  it("uses the rep's clock, not UTC", () => {
    // 18:30 in California on Nov 5 is 02:30 UTC on Nov 6.
    const evening = new Date("2026-11-06T02:30:00Z");
    expect(callDay(evening, "America/Los_Angeles")).toBe("2026-11-05");
    expect(callDay(evening, "UTC")).toBe("2026-11-06");
    expect(callDay(evening, "Europe/Belgrade")).toBe("2026-11-06");
  });
});

describe("Logging a call to a Salesforce Lead", () => {
  const LEAD = "00Q000000000001AAA";
  // Signed clients here sit at "Customer", the only status the org marks
  // converted, and nothing in the name says so.
  const CUSTOMER_ORG = ["New", "Working - Contacted", "Customer", "Closed - Not Converted"];

  function processedCall(outcome: string) {
    return {
      id: "call1",
      status: "processed",
      source: "phone",
      mode: "cold",
      outcome,
      summary: "Talked through renewal timing.",
      notes: null,
      durationSec: 240,
      startedAt: new Date("2026-11-05T15:00:00Z"),
      processedAt: new Date("2026-11-05T15:05:00Z"),
      hubspotCallId: null,
      salesforceTaskId: null,
      ghlNoteId: null,
      user: { timezone: "America/New_York" },
      lead: {
        id: "lead1",
        name: "Laura Chen",
        email: "laura@brightline.com",
        phone: null,
        company: "Brightline",
        hubspotContactId: null,
        salesforceRecordId: LEAD,
        salesforceRecordType: "Lead",
        ghlContactId: null,
        ghlOpportunityId: null,
      },
      workspace: {
        id: "ws1",
        hubspotEnabled: false,
        hubspotAccessToken: null,
        salesforceEnabled: true,
        salesforceRefreshToken: "refresh",
        ghlEnabled: false,
        ghlLocationId: null,
        ghlAccessToken: null,
        ghlPipelineId: null,
        ghlStageId: null,
      },
    };
  }

  // Answers the org's Lead Status picklist, the Lead at `current`, and the
  // statuses it marks converted (or fails that query), and records writes.
  function mockOrg(current: string, { convertedQueryFails = false }: { convertedQueryFails?: boolean } = {}) {
    const writes: { path: string; body: unknown }[] = [];
    salesforce.request.mockImplementation(async (_workspaceId: string, path: string, init: RequestInit) => {
      writes.push({ path, body: JSON.parse(String(init.body)) });
      return path.endsWith("/Task") ? Response.json({ id: "00T000000000001AAA" }, { status: 201 }) : new Response(null, { status: 204 });
    });
    salesforce.get.mockImplementation(async (_workspaceId: string, path: string) => {
      if (path.endsWith("/Lead/describe")) return { fields: [{ name: "Status", picklistValues: CUSTOMER_ORG.map((value) => ({ value, active: true })) }] };
      return { Status: current, IsConverted: false };
    });
    salesforce.convertedStatuses.mockImplementation(async () => {
      if (convertedQueryFails) throw new Error("Salesforce /services/data/v62.0/query failed: 403 INSUFFICIENT_ACCESS");
      return [{ ApiName: "Customer", MasterLabel: "Customer" }];
    });
    return writes;
  }
  const leadPatches = (writes: { path: string; body: unknown }[]) => writes.filter((w) => w.path.endsWith(`/sobjects/Lead/${LEAD}`)).map((w) => w.body);
  const taskSaved = () => expect(phoneCall.update).toHaveBeenCalledWith({ where: { id: "call1" }, data: { salesforceTaskId: "00T000000000001AAA" } });

  beforeEach(() => {
    vi.clearAllMocks();
    // No newer call on the lead: this one is the newest.
    phoneCall.findFirst.mockResolvedValue(null);
  });

  it("doesn't move a signed client back to Working", async () => {
    phoneCall.findUnique.mockResolvedValue(processedCall("follow_up"));
    const writes = mockOrg("Customer");
    await pushCallToCrm("call1");
    expect(writes.filter((w) => w.path.endsWith("/sobjects/Task"))).toHaveLength(1);
    expect(leadPatches(writes)).toEqual([]);
    taskSaved();
    expect(reportError).not.toHaveBeenCalled();
  });

  it("still moves a lead that hasn't signed", async () => {
    phoneCall.findUnique.mockResolvedValue(processedCall("not_interested"));
    let writes = mockOrg("Working - Contacted");
    await pushCallToCrm("call1");
    expect(leadPatches(writes)).toEqual([{ Status: "Closed - Not Converted" }]);
    expect(phoneCall.findFirst).toHaveBeenCalledWith({
      where: { leadId: "lead1", status: "processed", id: { not: "call1" }, startedAt: { gt: new Date("2026-11-05T15:00:00Z") } },
      select: { id: true },
    });

    phoneCall.findUnique.mockResolvedValue(processedCall("follow_up"));
    writes = mockOrg("New");
    await pushCallToCrm("call1");
    expect(leadPatches(writes)).toEqual([{ Status: "Working - Contacted" }]);
    expect(reportError).not.toHaveBeenCalled();
  });

  it("leaves the status alone and says so when the converted statuses can't be read", async () => {
    phoneCall.findUnique.mockResolvedValue(processedCall("follow_up"));
    const writes = mockOrg("Customer", { convertedQueryFails: true });
    await pushCallToCrm("call1");
    expect(leadPatches(writes)).toEqual([]);
    // The call is logged and kept, so a retry won't log it again.
    taskSaved();
    expect(reportError).toHaveBeenCalledOnce();
    expect(reportError).toHaveBeenCalledWith(expect.any(Error), "Salesforce lead status after a call", { workspaceId: "ws1", callId: "call1" });
  });

  it("logs an older call on its own day but leaves the status to the newer call", async () => {
    // Last Thursday's "not interested", uploaded after Monday's meeting.
    phoneCall.findUnique.mockResolvedValue(processedCall("not_interested"));
    phoneCall.findFirst.mockResolvedValue({ id: "call-monday" });
    const writes = mockOrg("Working - Contacted");
    await pushCallToCrm("call1");
    const tasks = writes.filter((w) => w.path.endsWith("/sobjects/Task"));
    expect(tasks).toHaveLength(1);
    expect(tasks[0].body).toMatchObject({ WhoId: LEAD, ActivityDate: "2026-11-05" });
    expect(leadPatches(writes)).toEqual([]);
    // Not even asked: nothing about the status is read for an older call.
    expect(salesforce.get).not.toHaveBeenCalled();
    taskSaved();
    expect(reportError).not.toHaveBeenCalled();
  });
});

describe("Logging a call to a HubSpot contact", () => {
  const CONTACT = "HC1";
  let requests: { method: string; path: string; body: Record<string, unknown> | null }[] = [];

  function processedCall(outcome: string) {
    return {
      id: "call3",
      status: "processed",
      source: "upload",
      mode: "cold",
      outcome,
      summary: "Not a fit this year.",
      notes: null,
      durationSec: 120,
      startedAt: new Date("2026-11-13T16:00:00Z"),
      processedAt: new Date("2026-11-18T10:00:00Z"),
      hubspotCallId: null,
      salesforceTaskId: null,
      ghlNoteId: null,
      user: { timezone: "America/New_York" },
      lead: { id: "lead3", name: "Dana Fox", email: "dana@northwind.example", phone: null, company: "Northwind", hubspotContactId: CONTACT, salesforceRecordId: null, salesforceRecordType: null, ghlContactId: null, ghlOpportunityId: null },
      workspace: { id: "ws1", hubspotEnabled: true, hubspotAccessToken: "pat", salesforceEnabled: false, salesforceRefreshToken: null, ghlEnabled: false, ghlLocationId: null, ghlAccessToken: null, ghlPipelineId: null, ghlStageId: null },
    };
  }

  // A portal with the built-in Lead Status options and the contact at
  // `current`; every request is recorded.
  function mockPortal(current: string) {
    requests = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
      const path = new URL(url).pathname;
      requests.push({ method: init?.method ?? "GET", path, body });
      if (path === "/crm/v3/objects/calls") return Response.json({ id: "HSCALL1" });
      if (path === "/crm/v3/properties/contacts/hs_lead_status") {
        return Response.json({ options: ["NEW", "ATTEMPTED_TO_CONTACT", "CONNECTED", "IN_PROGRESS", "UNQUALIFIED"].map((value) => ({ value })) });
      }
      return Response.json({ id: CONTACT, properties: { hs_lead_status: current } });
    });
  }
  const statusPatches = () => requests.filter((r) => r.method === "PATCH" && r.path === `/crm/v3/objects/contacts/${CONTACT}`).map((r) => r.body);
  const loggedCalls = () => requests.filter((r) => r.method === "POST" && r.path === "/crm/v3/objects/calls");

  beforeEach(() => {
    vi.clearAllMocks();
    phoneCall.findFirst.mockResolvedValue(null);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("logs an older call when it happened but doesn't touch the status", async () => {
    phoneCall.findUnique.mockResolvedValue(processedCall("not_interested"));
    phoneCall.findFirst.mockResolvedValue({ id: "call-monday" });
    mockPortal("IN_PROGRESS");
    await pushCallToCrm("call3");
    expect(loggedCalls()).toHaveLength(1);
    expect((loggedCalls()[0].body?.properties as Record<string, string>).hs_timestamp).toBe("2026-11-13T16:00:00.000Z");
    // UNQUALIFIED is settled: written once, no later call could undo it.
    expect(statusPatches()).toEqual([]);
    expect(phoneCall.findFirst).toHaveBeenCalledWith({
      where: { leadId: "lead3", status: "processed", id: { not: "call3" }, startedAt: { gt: new Date("2026-11-13T16:00:00Z") } },
      select: { id: true },
    });
    expect(phoneCall.update).toHaveBeenCalledWith({ where: { id: "call3" }, data: { hubspotCallId: "HSCALL1" } });
    expect(reportError).not.toHaveBeenCalled();
  });

  it("still moves the status for the newest call", async () => {
    phoneCall.findUnique.mockResolvedValue(processedCall("not_interested"));
    mockPortal("IN_PROGRESS");
    await pushCallToCrm("call3");
    expect(loggedCalls()).toHaveLength(1);
    expect(statusPatches()).toEqual([{ properties: { hs_lead_status: "UNQUALIFIED" } }]);
    expect(reportError).not.toHaveBeenCalled();
  });
});

describe("The next step a call set, for GoHighLevel", () => {
  // A recording of last week's call, uploaded and written up today.
  const startedAt = new Date("2026-11-05T15:00:00Z");
  const processedAt = new Date("2026-11-12T09:30:00Z");

  function ghlCall(o: { processedAt: Date | null }) {
    return {
      id: "call2",
      status: "processed",
      source: "upload",
      mode: "cold",
      outcome: "follow_up",
      summary: "Wants pricing.",
      notes: null,
      durationSec: 300,
      startedAt,
      processedAt: o.processedAt,
      hubspotCallId: null,
      salesforceTaskId: null,
      ghlNoteId: null,
      user: { timezone: "America/New_York" },
      lead: { id: "lead2", name: "Sam Ortiz", email: null, phone: "+15550100", company: null, hubspotContactId: null, salesforceRecordId: null, salesforceRecordType: null, ghlContactId: "ghl-c1", ghlOpportunityId: null },
      workspace: { id: "ws1", hubspotEnabled: false, hubspotAccessToken: null, salesforceEnabled: false, salesforceRefreshToken: null, ghlEnabled: true, ghlLocationId: "loc1", ghlAccessToken: "tok", ghlPipelineId: null, ghlStageId: null },
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    task.findFirst.mockResolvedValue({ type: "follow_up", note: "Send pricing", dueDate: new Date("2026-11-14T00:00:00Z") });
  });

  it("looks for to-dos made when the call was written up, not when it happened", async () => {
    phoneCall.findUnique.mockResolvedValue(ghlCall({ processedAt }));
    await pushCallToCrm("call2");
    expect(task.findFirst.mock.calls[0][0].where).toEqual({ leadId: "lead2", status: "open", createdAt: { gte: new Date("2026-11-12T09:29:58Z") } });
    expect(ghl.addTask).toHaveBeenCalledWith("tok", "ghl-c1", expect.objectContaining({ title: "Follow up with Sam Ortiz", body: "Send pricing" }));
    expect(phoneCall.update).toHaveBeenCalledWith({ where: { id: "call2" }, data: { ghlNoteId: "note1" } });
  });

  it("falls back to when the call started when it has no written-up time", () => {
    expect(nextStepSince({ startedAt, processedAt: null })).toEqual(startedAt);
    expect(nextStepSince({ startedAt, processedAt })).toEqual(new Date(processedAt.getTime() - 2_000));
  });
});
