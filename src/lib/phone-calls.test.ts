import { afterEach, describe, expect, it, vi } from "vitest";
import { phoneCallsEnabled } from "./phone-calls";

describe("phoneCallsEnabled", () => {
  afterEach(() => vi.unstubAllEnvs());

  const keys = () => {
    vi.stubEnv("TELNYX_API_KEY", "KEY_test");
    vi.stubEnv("TELNYX_PUBLIC_KEY", "pub_test");
  };

  it("is off by default, even with the Telnyx keys set (as in production)", () => {
    vi.stubEnv("PHONE_CALLS_ENABLED", undefined);
    keys();
    expect(phoneCallsEnabled()).toBe(false);
    vi.stubEnv("PHONE_CALLS_ENABLED", "");
    expect(phoneCallsEnabled()).toBe(false);
  });

  it("is off with the flag but without the Telnyx keys", () => {
    vi.stubEnv("PHONE_CALLS_ENABLED", "1");
    vi.stubEnv("TELNYX_API_KEY", "");
    vi.stubEnv("TELNYX_PUBLIC_KEY", "");
    expect(phoneCallsEnabled()).toBe(false);
    vi.stubEnv("TELNYX_API_KEY", "KEY_test");
    expect(phoneCallsEnabled()).toBe(false);
  });

  it("is on only with the flag set to 1 and both keys", () => {
    keys();
    vi.stubEnv("PHONE_CALLS_ENABLED", "1");
    expect(phoneCallsEnabled()).toBe(true);
    for (const value of ["true", "yes", "0", " 1"]) {
      vi.stubEnv("PHONE_CALLS_ENABLED", value);
      expect(phoneCallsEnabled()).toBe(false);
    }
  });
});
