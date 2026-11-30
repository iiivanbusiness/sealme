import { beforeEach, describe, expect, it, vi } from "vitest";

const { prisma, runCallProcessing, cookieTimeZone } = vi.hoisted(() => ({
  prisma: {
    lead: { findFirst: vi.fn(), create: vi.fn() },
    phoneCall: { findFirst: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
    contractTemplate: { findFirst: vi.fn() },
  },
  runCallProcessing: vi.fn(),
  cookieTimeZone: vi.fn(async () => "UTC"),
}));
vi.mock("@/lib/db", () => ({ prisma }));
vi.mock("next/server", () => ({ after: (fn: () => unknown) => fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/prospecting", () => ({ requireProspecting: async () => ({ id: "w1" }) }));
vi.mock("@/lib/lead-visibility", () => ({ leadAccess: async () => ({ userId: "u1", canViewAll: false, canAssign: false, where: {} }) }));
vi.mock("@/lib/extract-deal", () => ({ isExtractionConfigured: () => true }));
vi.mock("@/lib/call-inbox", () => ({ runCallProcessing, dropRecording: vi.fn() }));
// The zone of whoever clicks, which isn't always the rep's.
vi.mock("@/lib/viewer-time", () => ({ cookieTimeZone }));
vi.mock("@/lib/cold-call", () => ({ NEW_LEAD_NAME: "New lead" }));

import { addUploadedCall, processCall } from "./actions";

beforeEach(() => {
  vi.clearAllMocks();
  prisma.lead.findFirst.mockResolvedValue({ id: "l1", stage: "new" });
  prisma.phoneCall.updateMany.mockResolvedValue({ count: 1 });
});

describe("Processing a call from the inbox", () => {
  it("writes up notes that failed whatever their voices when they're processed again as notes", async () => {
    prisma.phoneCall.findFirst.mockResolvedValue({ status: "failed", mode: "notes", source: "paste" });
    await processCall("p1", { leadId: "l1", mode: "notes" });
    expect(runCallProcessing).toHaveBeenCalledWith("p1", "UTC", { force: true });
  });

  it("still checks a failed phone call for a voicemail when it's processed again as notes", async () => {
    prisma.phoneCall.findFirst.mockResolvedValue({ status: "failed", mode: "notes", source: "phone" });
    await processCall("p1", { leadId: "l1", mode: "notes" });
    expect(runCallProcessing).toHaveBeenCalledWith("p1", "UTC", { force: false });
  });

  it("still sets aside a voicemail on a first Process", async () => {
    prisma.phoneCall.findFirst.mockResolvedValue({ status: "pending", mode: null, source: "upload" });
    await processCall("p1", { leadId: "l1", mode: "notes" });
    expect(runCallProcessing).toHaveBeenCalledWith("p1", "UTC", { force: false });
  });

  it("doesn't force a failed sales call", async () => {
    prisma.phoneCall.findFirst.mockResolvedValue({ status: "failed", mode: "sales", source: "upload" });
    await processCall("p1", { leadId: "l1", mode: "sales" });
    expect(runCallProcessing).toHaveBeenCalledWith("p1", "UTC", { force: false });
  });

  it("still writes up failed notes whatever their voices when a contract is picked on the try again", async () => {
    prisma.phoneCall.findFirst.mockResolvedValue({ status: "failed", mode: "notes", source: "paste" });
    await processCall("p1", { leadId: "l1", mode: "sales" });
    expect(runCallProcessing).toHaveBeenCalledWith("p1", "UTC", { force: true });
  });
});

describe("What a processed call makes", () => {
  // What the call's row is set to when it's sent off.
  const written = () => prisma.phoneCall.updateMany.mock.calls[0][0].data;

  it("keeps the proposal and template the call asked for on Process again, and the contract follows the pick", async () => {
    prisma.phoneCall.findFirst.mockResolvedValue({ status: "failed", mode: "auto", source: "phone" });
    await processCall("p1", { leadId: "l1", mode: "notes" });
    expect(written()).toEqual({ status: "processing", leadId: "l1", mode: "notes", wantsContract: false });

    vi.clearAllMocks();
    prisma.lead.findFirst.mockResolvedValue({ id: "l1" });
    prisma.phoneCall.updateMany.mockResolvedValue({ count: 1 });
    await processCall("p1", { leadId: "l1", mode: "sales" });
    expect(written()).toEqual({ status: "processing", leadId: "l1", mode: "sales", wantsContract: true });
  });

  it("leaves a notes call's mode alone, so only the ticks decide what it makes", async () => {
    prisma.phoneCall.findFirst.mockResolvedValue({ status: "failed", mode: "notes", source: "upload" });
    await processCall("p1", { leadId: "l1", mode: "notes" });
    expect(written()).toEqual({ status: "processing", leadId: "l1", wantsContract: false });
  });

  it("keeps everything the call asked for when nothing is picked", async () => {
    prisma.phoneCall.findFirst.mockResolvedValue({ status: "pending", mode: "auto", source: "phone" });
    await processCall("p1", { leadId: "l1" });
    expect(written()).toEqual({ status: "processing", leadId: "l1" });
  });

  it("keeps everything on Process anyway, which picks nothing", async () => {
    prisma.phoneCall.findFirst.mockResolvedValue({ status: "skipped", mode: "cold", source: "phone" });
    await processCall("p1", { leadId: "l1", force: true });
    expect(written()).toEqual({ status: "processing", leadId: "l1" });
    expect(prisma.phoneCall.updateMany.mock.calls[0][0].where.status).toEqual({ in: ["pending", "failed", "skipped"] });
    expect(runCallProcessing).toHaveBeenCalledWith("p1", "UTC", { force: true });
  });
});

describe("Whose clock a processed call is read on", () => {
  it("is the rep's whose call it is, not the clicker's, so \"next Tuesday\" is the rep's Tuesday", async () => {
    prisma.phoneCall.findFirst.mockResolvedValue({ status: "pending", mode: null, source: "upload", user: { timezone: "America/Los_Angeles" } });
    await processCall("p1", { leadId: "l1", mode: "notes" });
    expect(runCallProcessing).toHaveBeenCalledWith("p1", "America/Los_Angeles", { force: false });
    expect(prisma.phoneCall.findFirst.mock.calls[0][0].select.user).toEqual({ select: { timezone: true } });
  });

  it("is the clicker's when the call has no rep or the rep's zone isn't a real one", async () => {
    for (const user of [null, { timezone: null }, { timezone: "" }, { timezone: "Mars/Olympus" }]) {
      vi.clearAllMocks();
      cookieTimeZone.mockResolvedValueOnce("Europe/Belgrade");
      prisma.lead.findFirst.mockResolvedValue({ id: "l1" });
      prisma.phoneCall.updateMany.mockResolvedValue({ count: 1 });
      prisma.phoneCall.findFirst.mockResolvedValue({ status: "pending", mode: null, source: "phone", user });
      await processCall("p1", { leadId: "l1" });
      expect(runCallProcessing).toHaveBeenCalledWith("p1", "Europe/Belgrade", { force: false });
    }
  });
});

describe("Adding a recording on the Calls page", () => {
  const started = () => prisma.phoneCall.create.mock.calls[0][0].data.startedAt as Date;

  it("dates the call when it happened, as guessed from the file, even days back", async () => {
    await addUploadedCall({ transcript: "Rep: Hi", seconds: 1800, startedAt: "2026-11-10T13:30:00.000Z" });
    expect(started()).toEqual(new Date("2026-11-10T13:30:00Z"));
  });

  it("dates the call now, without an error, when the time is missing or can't be right", async () => {
    for (const startedAt of [undefined, "", "soon", "1999-01-01T00:00:00Z", new Date(Date.now() + 60 * 60_000).toISOString()]) {
      vi.clearAllMocks();
      const before = Date.now();
      await addUploadedCall({ transcript: "Rep: Hi", seconds: 60, startedAt });
      expect(started().getTime()).toBeGreaterThanOrEqual(before);
      expect(started().getTime()).toBeLessThanOrEqual(Date.now());
    }
  });
});
