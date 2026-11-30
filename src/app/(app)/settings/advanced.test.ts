import { describe, expect, it } from "vitest";
import { advancedHint, advancedOpenByDefault } from "./advanced";

describe("advancedOpenByDefault", () => {
  it("stays closed on a plain visit", () => {
    expect(advancedOpenByDefault({})).toBe(false);
  });

  it("opens when Slack just connected, since its channel picker is inside", () => {
    expect(advancedOpenByDefault({ slackConnected: "1" })).toBe(true);
  });

  it("opens for a Slack connect error", () => {
    expect(advancedOpenByDefault({ error: "slack_access_denied" })).toBe(true);
  });

  it("opens for a problem with the sign-up email domain", () => {
    expect(advancedOpenByDefault({ error: "That doesn't look like a domain, e.g. yourcompany.com" })).toBe(true);
  });

  it("stays closed for DocuSign and Salesforce errors, which are outside Advanced", () => {
    expect(advancedOpenByDefault({ error: "docusign_token_exchange" })).toBe(false);
    expect(advancedOpenByDefault({ error: "salesforce_no_code" })).toBe(false);
  });
});

describe("advancedHint", () => {
  it("lists only what this person can see, capitalized", () => {
    expect(
      advancedHint([
        { label: "roles", shown: false },
        { label: "approval backups", shown: true },
        { label: "sending domain", shown: true },
      ]),
    ).toBe("Approval backups, sending domain");
  });

  it("is empty when nothing is shown", () => {
    expect(advancedHint([{ label: "roles", shown: false }])).toBe("");
  });
});
