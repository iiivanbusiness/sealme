import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { LiveCallState } from "@/app/(app)/deals/new/live-actions";
import type { CaptureSession } from "@/lib/live-capture-client";

// The server side of the call, which the markup never reaches.
vi.mock("@/app/(app)/deals/new/live-actions", () => ({ createLiveDocument: vi.fn(), liveCallState: vi.fn(), discardLiveCall: vi.fn() }));
vi.mock("@/app/(app)/deals/new/actions", () => ({ discardLocalCapture: vi.fn() }));

import { LiveCallView, LiveCallPill, freshField, liveCallModel, spokenDuration, type LiveCallViewProps } from "./LiveCall";

const onLead: CaptureSession = { phoneCallId: "pc1", leadId: "l1", token: "tok", startedAt: 1 };
const onDeal: CaptureSession = { dealId: "d9", token: "tok-d", startedAt: 1 };

const live: LiveCallState = {
  status: "recording",
  leadId: "l1",
  leadName: "Priya Shah",
  leadCompany: "Northwind Labs",
  startedAt: "2026-11-30T10:00:00.000Z",
  heard: "Client: Hi there\nYou: Hello Priya\nClient: If we sign this week, can we do net 45?\nYou: Yes, I'll put net 45 in the order form",
  words: 30,
  docs: [{ kind: "contract", dealId: "d1", template: "Order form", filled: 4, total: 6, missing: ["Start date", "Seats"], reading: false }],
  filledFields: [
    { label: "Payment", value: "Net 45" },
    { label: "Term", value: "12 months" },
  ],
  canMake: { proposal: true, contract: false },
};

const render = (props: Partial<LiveCallViewProps> = {}) => renderToStaticMarkup(h(LiveCallView, { variant: "topbar", session: onLead, live, timer: "12:04", open: true, ...props }));
// The text a reader sees, apostrophes and ampersands as typed.
const text = (html: string) => html.replace(/&#x27;/g, "'").replace(/&amp;/g, "&");

describe("Recording pill", () => {
  it("renders nothing without a recording", () => {
    expect(render({ session: null })).toBe("");
    expect(renderToStaticMarkup(h(LiveCallView, { variant: "mobile", session: null, live: null, timer: "", open: false }))).toBe("");
    // And outside the provider, or with no call in it, the shell's pills stay empty.
    expect(renderToStaticMarkup(h(LiveCallPill, { variant: "topbar" }))).toBe("");
    expect(renderToStaticMarkup(h(LiveCallPill, { variant: "mobile" }))).toBe("");
  });

  it("shows the company, the equalizer and the timer in the top bar", () => {
    const html = render({ open: false });
    expect(html).toContain(">Recording</span>");
    expect(html).toContain(">Northwind Labs</span>");
    expect(html).toContain(">12:04</span>");
    expect(html.match(/<i><\/i>/g)).toHaveLength(5);
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-label="Recording, Northwind Labs, 12 minutes"');
    // The screen reader hears the minutes, not every second.
    expect(html).toContain('aria-live="polite">Recording, 12 minutes</span>');
    expect(html).not.toContain("<section");
  });

  it("falls back to the lead's name, then to just Recording", () => {
    expect(render({ open: false, live: { ...live, leadCompany: null } })).toContain(">Priya Shah</span>");
    const blank = render({ open: false, live: null });
    expect(blank).toContain('aria-label="Recording, 12 minutes"');
    expect(blank).not.toContain("Northwind");
  });

  it("is a dot and the timer on a phone-width window", () => {
    const html = render({ variant: "mobile", open: false });
    expect(html).toContain(">12:04</span>");
    expect(html).not.toContain(">Recording</span>");
    expect(html).not.toContain("<i></i>");
  });
});

describe("Recording popover", () => {
  it("names the document and who the call is with", () => {
    const html = render();
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain(">Order form</b>");
    expect(html).toContain("Priya Shah, Northwind Labs");
  });

  it("shows the last two lines, the client by first name", () => {
    const html = text(render());
    expect(html).toContain("<b>Priya</b>If we sign this week, can we do net 45?");
    expect(html).toContain("<b>You</b>Yes, I'll put net 45 in the order form");
    expect(html).not.toContain("Hello Priya");
    expect(html).not.toContain("<b>Client</b>");
  });

  it("says it's listening before anything was heard", () => {
    expect(text(render({ live: { ...live, heard: "" } }))).toContain("Listening. What's said shows up here about once a minute.");
  });

  it("shows the draft filling in, what's missing and the filled terms, the newest highlighted", () => {
    const html = render({ fresh: "Term" });
    expect(html).toContain("<span>Order form draft</span><b>4 of 6 fields</b>");
    expect(html).toContain('aria-valuenow="4"');
    expect(html).toContain("width:67%");
    expect(html).toContain("Missing: Start date, Seats");
    expect(html).toContain("Payment: <b>Net 45</b>");
    expect(html).toContain("Term: <b>12 months</b>");
    expect(html.match(/just filled in/g)).toHaveLength(1);
    expect(html).toMatch(/<li class="[^"]*chipNew[^"]*">Term: /);
  });

  it("offers Create only for what the workspace has a template for and the call doesn't have yet", () => {
    const html = render();
    expect(html).toContain("Create proposal");
    expect(html).not.toContain("Create contract");
    const none = render({ live: { ...live, canMake: { proposal: false, contract: false } } });
    expect(none).not.toContain("Create ");
    expect(render({ making: "proposal" })).toContain("Starting…");
  });

  it("opens the document, else the lead on this call", () => {
    expect(render()).toContain('href="/deals/d1"');
    expect(render({ live: { ...live, docs: [], filledFields: [] } })).toContain('href="/leads/l1?call=pc1"');
    expect(render({ live: null })).toContain('href="/leads/l1?call=pc1"');
  });

  it("keeps Stop & finish and asks before Discard", () => {
    const html = text(render());
    expect(html).toContain("Stop & finish");
    expect(html).toContain(">Discard</button>");
    expect(html).not.toContain("Yes, discard");
    const asking = text(render({ confirming: true }));
    expect(asking).toContain("Discard this recording?");
    expect(asking).toContain("Yes, discard");
    expect(asking).toContain(">Cancel</button>");
    expect(asking).not.toContain("Stop & finish");
    expect(text(render({ busy: "stop" }))).toContain("Finishing…");
    expect(text(render({ confirming: true, busy: "discard" }))).toContain("Discarding…");
  });

  it("shows what went wrong", () => {
    expect(render({ error: "That call already ended" })).toContain('role="alert">That call already ended</p>');
  });

  it("still works for an older recording made on a deal", () => {
    const html = text(render({ session: onDeal, live: null }));
    expect(html).toContain(">Live call</b>");
    expect(html).toContain('href="/deals/d9"');
    expect(html).toContain("Stop & finish");
    expect(html).not.toContain("Listening");
    expect(html).not.toContain("Create ");
    expect(render({ session: onDeal, live: null, open: false })).toContain(">12:04</span>");
  });
});

describe("helpers", () => {
  it("says the time in minutes and hours", () => {
    expect(spokenDuration("0:42")).toBe("under a minute");
    expect(spokenDuration("1:05")).toBe("1 minute");
    expect(spokenDuration("12:04")).toBe("12 minutes");
    expect(spokenDuration("1:00:09")).toBe("1 hour");
    expect(spokenDuration("2:05:09")).toBe("2 hours 5 minutes");
    expect(spokenDuration("")).toBe("");
  });

  it("highlights the term that came in since the last check", () => {
    const a = [{ label: "Payment", value: "Net 30" }];
    const b = [
      { label: "Payment", value: "Net 45" },
      { label: "Seats", value: "40" },
    ];
    expect(freshField(null, b, null)).toBeNull();
    expect(freshField(a, b, null)).toBe("Seats");
    expect(freshField(b, b, "Seats")).toBe("Seats");
    // A changed value counts as new; a term gone from the chips isn't kept.
    expect(freshField(b, a, "Seats")).toBe("Payment");
    expect(freshField(b, [b[0]], "Seats")).toBeNull();
  });

  it("names a lead with no name yet as a new lead", () => {
    expect(liveCallModel(onLead, { ...live, leadName: null, leadCompany: null }).sub).toBe("New lead");
    expect(liveCallModel(onLead, { ...live, leadName: null }).who).toBe("Northwind Labs");
  });
});
