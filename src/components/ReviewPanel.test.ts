import { createElement as h, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import ReviewPanel, { buildTimeline, reviewPhase } from "./ReviewPanel";

type Step = Parameters<typeof buildTimeline>[0]["steps"][number];

const created = new Date("2026-11-10T09:00:00Z");
const sentAt = new Date("2026-11-11T10:00:00Z");
const signedAt = new Date("2026-11-12T11:00:00Z");
const CLIENT = "Dana Ruiz";

function step(over: Partial<Step> = {}): Step {
  return {
    id: "s1",
    order: 1,
    status: "approved",
    assigneeId: "u1",
    assigneeName: "Marko Petrovic",
    decidedByName: null,
    decidedOnBehalfOfName: null,
    decidedAt: new Date("2026-11-10T12:00:00Z"),
    createdAt: new Date("2026-11-10T09:30:00Z"),
    note: null,
    priority: "normal",
    dueAt: null,
    checklistItems: [],
    comments: [],
    ...over,
  };
}

function timeline(contractStatus: string, dealStatus: string, steps: Step[] = [], dates: { sent?: Date | null; signed?: Date | null } = {}) {
  return buildTimeline({
    steps,
    contractStatus,
    dealStatus,
    contractCreatedAt: created,
    contractSentAt: dates.sent ?? null,
    contractSignedAt: dates.signed ?? null,
    clientName: CLIENT,
  });
}

function clientRows(contractStatus: string, dealStatus: string, steps: Step[] = [], dates: { sent?: Date | null; signed?: Date | null } = {}) {
  return timeline(contractStatus, dealStatus, steps, dates).rows.filter((r) => r.title === CLIENT);
}

describe("buildTimeline: the client appears once", () => {
  it("a draft with no review: drafted, then the client up next", () => {
    const { rows } = timeline("draft", "ready");
    expect(rows.map((r) => [r.title, r.kind, r.subtitle])).toEqual([
      ["Contract", "done", "drafted"],
      [CLIENT, "upcoming", "up next"],
    ]);
  });

  it("pending approval: the reviewer is reviewing, the client is up next once", () => {
    const steps = [step({ status: "pending", decidedAt: null }), step({ id: "s2", order: 2, status: "pending", assigneeId: "u2", assigneeName: "Ana Jovanovic", decidedAt: null })];
    const { rows } = timeline("pending_approval", "pending_approval", steps);
    expect(rows.map((r) => [r.title, r.subtitle])).toEqual([
      ["Contract", "drafted"],
      ["Marko Petrovic", "reviewing now"],
      ["Ana Jovanovic", "up next"],
      [CLIENT, "up next"],
    ]);
  });

  it("changes requested: the client is still up next, once", () => {
    const rows = clientRows("changes_requested", "changes_requested", [step({ status: "rejected" })]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "upcoming", subtitle: "up next", time: null });
  });

  it("sent: the client is awaiting signature since it went out, with nothing after", () => {
    const { rows } = timeline("sent", "sent", [step()], { sent: sentAt });
    expect(rows.filter((r) => r.title === CLIENT)).toHaveLength(1);
    expect(rows.at(-1)).toMatchObject({ title: CLIENT, kind: "active", subtitle: "awaiting signature", time: sentAt });
    expect(rows.some((r) => r.kind === "upcoming")).toBe(false);
  });

  it("partially signed: the client has signed and the counter-signature is what's left", () => {
    const { rows } = timeline("partially_signed", "sent", [step()], { sent: sentAt, signed: signedAt });
    const client = rows.filter((r) => r.title === CLIENT);
    expect(client).toHaveLength(1);
    expect(client[0]).toMatchObject({ kind: "done", subtitle: "signed", time: signedAt });
    expect(rows.at(-1)).toMatchObject({ id: "countersign", kind: "active", subtitle: "waiting" });
  });

  it("partially signed: names our counter-signers, the first awaiting signature and the rest up next, each once", () => {
    const { rows } = buildTimeline({
      steps: [step()],
      contractStatus: "partially_signed",
      dealStatus: "sent",
      contractCreatedAt: created,
      contractSentAt: sentAt,
      contractSignedAt: signedAt,
      clientName: CLIENT,
      pendingSigners: ["Jelena Ilic", "Petar Nikolic", "Jelena Ilic"],
    });
    expect(rows.slice(-3).map((r) => [r.title, r.kind, r.subtitle])).toEqual([
      [CLIENT, "done", "signed"],
      ["Jelena Ilic", "active", "awaiting signature"],
      ["Petar Nikolic", "upcoming", "up next"],
    ]);
    expect(rows.some((r) => r.id === "countersign")).toBe(false);
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
  });

  it("signed: the client is signed once, at the signing time, and nobody is up next", () => {
    const { rows } = timeline("signed", "signed", [step()], { sent: sentAt, signed: signedAt });
    expect(rows.filter((r) => r.title === CLIENT)).toEqual([expect.objectContaining({ kind: "done", subtitle: "signed", time: signedAt })]);
    expect(rows.every((r) => r.kind === "done")).toBe(true);
  });

  it("signed through DocuSign before the deal caught up still reads as signed", () => {
    const rows = clientRows("signed", "sent", [], { sent: sentAt, signed: signedAt });
    expect(rows).toEqual([expect.objectContaining({ kind: "done", subtitle: "signed" })]);
  });

  it("marked not signed: one failed client row, nothing still up next", () => {
    const { rows } = timeline("not_signed", "sent", [], { sent: sentAt });
    expect(rows.filter((r) => r.title === CLIENT)).toEqual([expect.objectContaining({ kind: "done", subtitle: "not signed", failed: true })]);
    expect(rows.some((r) => r.kind === "upcoming")).toBe(false);
  });

  it("an expired sign link: one failed client row", () => {
    const rows = clientRows("expired", "sent", [], { sent: sentAt });
    expect(rows).toEqual([expect.objectContaining({ kind: "done", subtitle: "sign link expired", failed: true })]);
  });
});

describe("reviewPhase", () => {
  const phase = (contractStatus: string, dealStatus: string, activeStep: Step | null = null, mostRecentDecided: Step | null = null) =>
    reviewPhase({ contractStatus, dealStatus, activeStep, mostRecentDecided }).label;

  it("names each state", () => {
    expect(phase("draft", "ready")).toBe("Not sent for review");
    expect(phase("pending_approval", "pending_approval", step({ status: "pending" }))).toBe("With Marko Petrovic");
    expect(phase("changes_requested", "changes_requested", null, step({ status: "rejected" }))).toBe("Changes requested");
    expect(phase("changes_requested", "changes_requested", null, step())).toBe("Changes requested");
    expect(phase("sent", "sent", null, step())).toBe("Sent to client");
    expect(phase("partially_signed", "sent", null, step())).toBe("Partly signed");
    expect(phase("signed", "signed", null, step())).toBe("Signed");
    expect(phase("not_signed", "sent")).toBe("Not signed");
  });
});

describe("ReviewPanel", () => {
  const noop = async () => ({});
  function render(over: Partial<ComponentProps<typeof ReviewPanel>>) {
    const props: ComponentProps<typeof ReviewPanel> = {
      dealId: "d1",
      clientName: CLIENT,
      initialContractStatus: "draft",
      initialDealStatus: "ready",
      initialContractCreatedAt: created,
      initialContractSentAt: null,
      initialContractSignedAt: null,
      initialSteps: [step()],
      teammates: [{ id: "u1", name: "Marko Petrovic" }],
      currentUserId: "u9",
      currentUserEmail: "rep@example.com",
      currentUserName: "Rep",
      delegatedAssigneeIds: [],
      currentUserCanManageWorkspace: false,
      getReviewStateAction: async () => null,
      sendToAction: noop,
      decideAction: noop,
      addChecklistItemAction: noop,
      toggleChecklistItemAction: noop,
      removeChecklistItemAction: noop,
      addCommentAction: noop,
      deleteCommentAction: noop,
      updateStepMetaAction: noop,
      ...over,
    };
    return renderToStaticMarkup(h(ReviewPanel, props));
  }
  const count = (html: string, text: string) => html.split(text).length - 1;

  for (const [contractStatus, dealStatus] of [
    ["draft", "ready"],
    ["pending_approval", "pending_approval"],
    ["changes_requested", "changes_requested"],
    ["sent", "sent"],
    ["partially_signed", "sent"],
    ["signed", "signed"],
  ]) {
    it(`shows the client once when the contract is ${contractStatus}`, () => {
      const html = render({ initialContractStatus: contractStatus, initialDealStatus: dealStatus, initialContractSentAt: sentAt, initialContractSignedAt: signedAt });
      expect(count(html, CLIENT)).toBe(1);
    });
  }

  it("a partly signed contract names who it's waiting on, once", () => {
    const html = render({ initialContractStatus: "partially_signed", initialDealStatus: "sent", initialContractSentAt: sentAt, initialContractSignedAt: signedAt, initialPendingSigners: ["Jelena Ilic"] });
    expect(count(html, "Jelena Ilic")).toBe(1);
    expect(count(html, CLIENT)).toBe(1);
    expect(html).not.toContain("Counter-signature");
  });

  it("a signed contract says signed, not awaiting signature or up next", () => {
    const html = render({ initialContractStatus: "signed", initialDealStatus: "signed", initialContractSentAt: sentAt, initialContractSignedAt: signedAt });
    expect(html).toContain("Signed");
    expect(html).not.toContain("awaiting signature");
    expect(html).not.toContain("up next");
  });
});
