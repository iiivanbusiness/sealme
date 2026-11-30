import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("resend", () => ({
  Resend: class {
    emails = { send };
  },
}));

import { sendPlanRequestEmail, sendProposalReminderEmail } from "./email";

const reminder = { to: "priya@acme.test", clientName: "Priya Shah", workspaceName: "Agency", proposalLink: "https://app.test/proposal/k1", replyTo: "ana@agency.test" };

describe("The proposal reminder email", () => {
  const key = process.env.RESEND_API_KEY;
  beforeEach(() => {
    vi.clearAllMocks();
    send.mockResolvedValue({ data: { id: "e1" }, error: null });
  });
  afterEach(() => {
    if (key === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = key;
  });

  it("says plainly that email isn't set up, and sends nothing", async () => {
    delete process.env.RESEND_API_KEY;
    await expect(sendProposalReminderEmail(reminder)).rejects.toThrow("Email sending isn't set up yet");
    expect(send).not.toHaveBeenCalled();
  });

  it("sends the link to the client, with replies going to the rep", async () => {
    process.env.RESEND_API_KEY = "re_test";
    await sendProposalReminderEmail(reminder);
    expect(send).toHaveBeenCalledTimes(1);
    const email = send.mock.calls[0][0];
    expect(email).toMatchObject({ to: "priya@acme.test", subject: "Following up on your proposal from Agency", replyTo: "ana@agency.test" });
    expect(email.html).toContain("https://app.test/proposal/k1");
    expect(email.html).toContain("Hi Priya,");
  });

  it("throws what Resend said when it turns the email down", async () => {
    process.env.RESEND_API_KEY = "re_test";
    send.mockResolvedValue({ data: null, error: { message: "Invalid `to` field", statusCode: 422, name: "validation_error" } });
    await expect(sendProposalReminderEmail(reminder)).rejects.toThrow("Invalid `to` field");
  });
});

describe("The plan request email", () => {
  const admins = process.env.ADMIN_EMAILS;
  const request = {
    workspaceName: "Acme <Sales>",
    requesterName: "Dana Reyes",
    requesterEmail: "dana@acme.test",
    request: "Pro plan: 1,000 minutes, $89.99/month",
    plan: "Free",
    minutesUsed: 1250,
    allowance: 300,
    adminUrl: "https://app.test/admin",
  };
  beforeEach(() => {
    vi.clearAllMocks();
    send.mockResolvedValue({ data: { id: "e1" }, error: null });
  });
  afterEach(() => {
    if (admins === undefined) delete process.env.ADMIN_EMAILS;
    else process.env.ADMIN_EMAILS = admins;
  });

  it("goes to the platform admins with who asked, what for, and the minutes used", async () => {
    process.env.ADMIN_EMAILS = "ivan@sealme.test, gordan@sealme.test";
    await sendPlanRequestEmail(request);
    const email = send.mock.calls[0][0];
    expect(email).toMatchObject({ to: ["ivan@sealme.test", "gordan@sealme.test"], subject: "Plan request: Acme <Sales>" });
    expect(email.html).toContain("Pro plan: 1,000 minutes, $89.99/month");
    expect(email.html).toContain("Dana Reyes (dana@acme.test)");
    expect(email.html).toContain("1,250 of 300");
    expect(email.html).toContain("Acme &lt;Sales&gt;");
    expect(email.html).toContain("https://app.test/admin");
  });

  it("still goes out when the minutes couldn't be counted", async () => {
    process.env.ADMIN_EMAILS = "ivan@sealme.test";
    await sendPlanRequestEmail({ ...request, minutesUsed: null });
    expect(send.mock.calls[0][0].html).toContain("unknown of 300");
  });

  it("sends nothing when no admin is set", async () => {
    process.env.ADMIN_EMAILS = "";
    await sendPlanRequestEmail(request);
    expect(send).not.toHaveBeenCalled();
  });
});
