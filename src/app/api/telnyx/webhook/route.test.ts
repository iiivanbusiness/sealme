import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { telnyx, handleTelnyxEvent, processPhoneCallAutomatically, afterFns } = vi.hoisted(() => ({
  telnyx: { verifyTelnyxSignature: vi.fn(), callAction: vi.fn(), deleteRecording: vi.fn() },
  handleTelnyxEvent: vi.fn(),
  processPhoneCallAutomatically: vi.fn(),
  afterFns: [] as (() => unknown)[],
}));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), after: (fn: () => unknown) => void afterFns.push(fn) }));
vi.mock("@/lib/telnyx", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/telnyx")>()), ...telnyx }));
vi.mock("@/lib/telnyx-calls", () => ({ handleTelnyxEvent }));
vi.mock("@/lib/call-inbox", () => ({ processPhoneCallAutomatically }));
vi.mock("@/lib/error-report", () => ({ reportError: async () => {} }));

import { POST } from "./route";

const post = (event: object) =>
  POST(new Request("https://app.test/api/telnyx/webhook", { method: "POST", body: JSON.stringify(event), headers: { "telnyx-signature-ed25519": "sig", "telnyx-timestamp": "1" } }));
const incoming = { data: { event_type: "call.initiated", payload: { call_control_id: "cc-1", direction: "incoming", from: "+15125550123" } } };
const recorded = { data: { event_type: "call.recording.saved", payload: { call_control_id: "cc-1", recording_id: "rec-1" } } };

beforeEach(() => {
  vi.resetAllMocks();
  afterFns.length = 0;
  vi.stubEnv("TELNYX_API_KEY", "KEY_test");
  vi.stubEnv("TELNYX_PUBLIC_KEY", "pub_test");
  telnyx.verifyTelnyxSignature.mockReturnValue(true);
  telnyx.callAction.mockResolvedValue({});
  telnyx.deleteRecording.mockResolvedValue(undefined);
  handleTelnyxEvent.mockResolvedValue({});
});
afterEach(() => vi.unstubAllEnvs());

describe("Telnyx webhook with calls through SealMe off", () => {
  beforeEach(() => vi.stubEnv("PHONE_CALLS_ENABLED", undefined));

  it("turns a call to the SealMe number away: no answer, no recording, no call saved", async () => {
    const res = await post(incoming);
    expect(res.status).toBe(200);
    expect(telnyx.callAction).toHaveBeenCalledTimes(1);
    expect(telnyx.callAction).toHaveBeenCalledWith("cc-1", "reject", expect.objectContaining({ cause: "CALL_REJECTED" }));
    expect(handleTelnyxEvent).not.toHaveBeenCalled();
    expect(afterFns).toHaveLength(0);
  });

  it("still answers 200 when turning the call away fails, so Telnyx doesn't resend", async () => {
    telnyx.callAction.mockRejectedValue(new Error("Telnyx POST /calls failed: 422"));
    expect((await post(incoming)).status).toBe(200);
  });

  it("deletes a recording that still comes in and writes nothing up", async () => {
    const res = await post(recorded);
    expect(res.status).toBe(200);
    expect(telnyx.deleteRecording).toHaveBeenCalledWith("rec-1");
    expect(handleTelnyxEvent).not.toHaveBeenCalled();
    expect(processPhoneCallAutomatically).not.toHaveBeenCalled();
    expect(afterFns).toHaveLength(0);
  });

  it("hangs up a leg SealMe dialed just before calls were turned off, once it's picked up", async () => {
    const res = await post({ data: { event_type: "call.answered", payload: { call_control_id: "cc-2", client_state: Buffer.from(JSON.stringify({ k: "rep", c: "call-1" })).toString("base64") } } });
    expect(res.status).toBe(200);
    expect(telnyx.callAction).toHaveBeenCalledTimes(1);
    expect(telnyx.callAction).toHaveBeenCalledWith("cc-2", "hangup", expect.any(Object));
    expect(handleTelnyxEvent).not.toHaveBeenCalled();
  });

  it("does nothing at all with the other events", async () => {
    const res = await post({ data: { event_type: "call.hangup", payload: { call_control_id: "cc-1" } } });
    expect(res.status).toBe(200);
    expect(telnyx.callAction).not.toHaveBeenCalled();
    expect(telnyx.deleteRecording).not.toHaveBeenCalled();
    expect(handleTelnyxEvent).not.toHaveBeenCalled();
  });

  it("answers 200 and does nothing without the public key", async () => {
    vi.stubEnv("TELNYX_PUBLIC_KEY", undefined);
    expect((await post(incoming)).status).toBe(200);
    expect(telnyx.verifyTelnyxSignature).not.toHaveBeenCalled();
    expect(telnyx.callAction).not.toHaveBeenCalled();
  });

  it("acts on nothing that isn't signed by Telnyx", async () => {
    telnyx.verifyTelnyxSignature.mockReturnValue(false);
    expect((await post(incoming)).status).toBe(401);
    expect(telnyx.callAction).not.toHaveBeenCalled();
  });
});

describe("Telnyx webhook with calls through SealMe on", () => {
  beforeEach(() => vi.stubEnv("PHONE_CALLS_ENABLED", "1"));

  it("hands the event on and writes the call up after answering", async () => {
    handleTelnyxEvent.mockResolvedValue({ processCallId: "call-1" });
    expect((await post(recorded)).status).toBe(200);
    expect(handleTelnyxEvent).toHaveBeenCalledTimes(1);
    expect(telnyx.deleteRecording).not.toHaveBeenCalled();
    await Promise.all(afterFns.map((fn) => fn()));
    expect(processPhoneCallAutomatically).toHaveBeenCalledWith("call-1");
  });
});
