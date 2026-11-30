import { beforeEach, describe, expect, it, vi } from "vitest";

const { workspace, isValidOAuthState } = vi.hoisted(() => ({ workspace: { update: vi.fn() }, isValidOAuthState: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { workspace } }));
vi.mock("@/lib/slack", () => ({ exchangeSlackCode: async () => ({ accessToken: "xoxb-test", teamId: "T1", teamName: "Agency" }) }));
vi.mock("@/lib/workspace", () => ({ requireWorkspaceId: async () => "w1" }));
vi.mock("@/lib/permissions", () => ({ requirePermission: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: async () => ({ user: { email: "ana@agency.test" } }) }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/oauth-state", () => ({ isValidOAuthState }));

import { GET } from "./route";

const callback = (query: string) => GET(new Request(`https://app.test/api/slack/callback?${query}`));

describe("Coming back from Slack", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isValidOAuthState.mockResolvedValue(true);
  });

  it("lands on the Slack card in Settings once connected", async () => {
    const res = await callback("code=abc&state=s1");
    expect(res.headers.get("location")).toBe("https://app.test/settings?slack_connected=1#slack");
    expect(workspace.update).toHaveBeenCalledWith({ where: { id: "w1" }, data: expect.objectContaining({ slackTeamName: "Agency", slackEnabled: true }) });
  });

  it("shows an error at the top of Settings when it didn't connect", async () => {
    isValidOAuthState.mockResolvedValue(false);
    const res = await callback("code=abc&state=bad");
    expect(res.headers.get("location")).toBe("https://app.test/settings?error=slack_invalid_state");
    expect(workspace.update).not.toHaveBeenCalled();
  });
});
