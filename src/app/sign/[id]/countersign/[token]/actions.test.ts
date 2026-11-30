import { beforeEach, describe, expect, it, vi } from "vitest";

const { prisma, advanceSigningOrFinalize, notifyChangesRequested, logAudit, dispatchWebhookEvent } = vi.hoisted(() => ({
  prisma: {
    contractSigner: { findFirst: vi.fn(), updateMany: vi.fn() },
    contract: { findUniqueOrThrow: vi.fn(), updateMany: vi.fn() },
    deal: { update: vi.fn(), findUniqueOrThrow: vi.fn() },
  },
  advanceSigningOrFinalize: vi.fn(),
  notifyChangesRequested: vi.fn(),
  logAudit: vi.fn(),
  dispatchWebhookEvent: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "203.0.113.7" }) }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect ${url}`);
  },
}));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: async () => true }));
vi.mock("@/lib/audit", () => ({ logAudit }));
vi.mock("@/lib/review", () => ({ notifyChangesRequested }));
vi.mock("@/lib/signing", () => ({ advanceSigningOrFinalize }));
vi.mock("@/lib/webhooks", () => ({ dispatchWebhookEvent }));

import { declineToSign, signAsCountersigner } from "./actions";

const WITHDRAWN = "This agreement was withdrawn. Ask Agency for a new link.";

const signer = { id: "s1", contractId: "k1", token: "t1", status: "pending", name: "Our CEO", email: "ceo@agency.test", role: "CEO" };
const trashedContract = {
  id: "k1",
  dealId: "d1",
  status: "partially_signed",
  deliveryMethod: "sealme",
  expiresAt: null,
  deal: { kind: "contract", workspaceId: "w1", trashedAt: new Date("2026-11-20T10:00:00Z"), workspace: { name: "Agency" } },
};

function signForm() {
  const fd = new FormData();
  fd.append("signatureImage", "data:image/png;base64,AAAA");
  return fd;
}

describe("Counter-signing a contract in the trash", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // The first read finds the signer; the one explaining why nothing
    // changed reads the contract with it.
    prisma.contractSigner.findFirst.mockResolvedValueOnce(signer).mockResolvedValueOnce({ ...signer, contract: trashedContract });
    prisma.contractSigner.updateMany.mockResolvedValue({ count: 0 });
  });

  it("is refused by the write itself, and nothing that follows a signature runs", async () => {
    expect(await signAsCountersigner("k1", "t1", signForm())).toEqual({ error: WITHDRAWN });
    expect(prisma.contractSigner.updateMany.mock.calls[0][0].where).toMatchObject({
      id: "s1",
      status: "pending",
      contract: { deal: { kind: { not: "proposal" }, trashedAt: null } },
    });
    expect(advanceSigningOrFinalize).not.toHaveBeenCalled();
    expect(logAudit).not.toHaveBeenCalled();
  });

  it("can't be declined either: nobody is emailed and the contract stays as it is", async () => {
    const fd = new FormData();
    fd.append("reason", "Wrong fee");
    expect(await declineToSign("k1", "t1", fd)).toEqual({ error: WITHDRAWN });
    expect(prisma.contractSigner.updateMany.mock.calls[0][0].where).toMatchObject({ contract: { deal: { trashedAt: null } } });
    expect(prisma.contract.updateMany).not.toHaveBeenCalled();
    expect(prisma.deal.update).not.toHaveBeenCalled();
    expect(notifyChangesRequested).not.toHaveBeenCalled();
    expect(dispatchWebhookEvent).not.toHaveBeenCalled();
  });
});
