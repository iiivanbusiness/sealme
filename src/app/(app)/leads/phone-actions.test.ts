import { beforeEach, describe, expect, it, vi } from "vitest";

const { db, telnyx, callRep, phoneCalls, workspace } = vi.hoisted(() => ({
  db: {
    lead: { findFirst: vi.fn() },
    user: { findUnique: vi.fn() },
    contractTemplate: { findFirst: vi.fn() },
    phoneCall: { create: vi.fn(), update: vi.fn() },
    callIntent: { updateMany: vi.fn(), create: vi.fn() },
  },
  telnyx: { callAction: vi.fn(), sealmeNumber: vi.fn() },
  callRep: vi.fn(),
  phoneCalls: { phoneCallsEnabled: vi.fn() },
  workspace: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/prospecting", () => ({ requireProspecting: workspace }));
vi.mock("@/lib/lead-visibility", () => ({ leadAccess: async () => ({ userId: "u1", where: {} }) }));
vi.mock("@/lib/telnyx", () => telnyx);
vi.mock("@/lib/telnyx-calls", () => ({ callRep }));
vi.mock("@/lib/error-report", () => ({ reportError: async () => {} }));
vi.mock("@/lib/phone-calls", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/phone-calls")>()), ...phoneCalls }));

import { startLeadCall } from "./phone-actions";

// A Texas number: one person's consent is enough, so SealMe may record.
const LEAD = { id: "l1", phone: "+15125550100" };

beforeEach(() => {
  vi.resetAllMocks();
  workspace.mockResolvedValue({ id: "w1", allPartyStatePolicy: "skip" });
  telnyx.sealmeNumber.mockReturnValue("+15125550199");
  db.lead.findFirst.mockResolvedValue(LEAD);
  db.user.findUnique.mockResolvedValue({ phone: "+15125550123", phoneVerifiedAt: new Date() });
  db.phoneCall.create.mockResolvedValue({ id: "c1" });
  callRep.mockResolvedValue("leg-1");
});

describe("startLeadCall", () => {
  it("refuses while calls through SealMe are off: nothing dialed, nothing noted", async () => {
    phoneCalls.phoneCallsEnabled.mockReturnValue(false);
    const plan = await startLeadCall("l1");
    expect(plan).toMatchObject({ kind: "error" });
    expect(plan.kind === "error" && plan.error).toMatch(/turned off/);
    expect(workspace).not.toHaveBeenCalled();
    expect(db.phoneCall.create).not.toHaveBeenCalled();
    expect(db.callIntent.create).not.toHaveBeenCalled();
    expect(callRep).not.toHaveBeenCalled();
  });

  it("never falls back to a plain dial of the lead while off", async () => {
    phoneCalls.phoneCallsEnabled.mockReturnValue(false);
    telnyx.sealmeNumber.mockReturnValue(null);
    expect((await startLeadCall("l1")).kind).toBe("error");
  });

  it("rings a verified rep when the switch is on", async () => {
    phoneCalls.phoneCallsEnabled.mockReturnValue(true);
    expect(await startLeadCall("l1")).toEqual({ kind: "ringing", callId: "c1" });
    expect(callRep).toHaveBeenCalledWith("c1", "+15125550123", false);
  });

  it("notes the tap for a rep who isn't verified yet when the switch is on", async () => {
    phoneCalls.phoneCallsEnabled.mockReturnValue(true);
    db.user.findUnique.mockResolvedValue({ phone: "+15125550123", phoneVerifiedAt: null });
    expect(await startLeadCall("l1")).toMatchObject({ kind: "sealme", dial: "+15125550199" });
    expect(db.callIntent.create).toHaveBeenCalled();
    expect(callRep).not.toHaveBeenCalled();
  });
});
