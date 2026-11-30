import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MeetingRow } from "./coming-up";

// The Calendar's meeting row. Which meetings and calls make the list (and
// how a meeting and its sales call merge) is dashboard-overview's job now,
// tested there.
const render = (props: Partial<Parameters<typeof MeetingRow>[0]>) =>
  renderToStaticMarkup(createElement(MeetingRow, { title: "Discovery", time: "16:00", running: false, person: undefined, meetingUrl: null, ...props }));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'").replace(/\s+/g, " ");
const dana = { id: "l-dana", name: "Dana Lee", company: "Northgate", email: "dana@northgate.io", isClient: true };

describe("MeetingRow", () => {
  it("starts a call from a Google meeting with the name and email filled in", () => {
    const html = render({ person: { lead: null, name: "Kim Park", email: "kim@client.com" }, meetingUrl: "https://meet.google.com/abc-defg-hij" });
    expect(text(html)).toContain("16:00 Discovery Kim Park");
    expect(html).toContain('href="/deals/new?who=kim%40client.com&amp;name=Kim+Park"');
    expect(html).toContain('href="https://meet.google.com/abc-defg-hij"');
  });

  it("opens Start call on the lead SealMe knows, with the Client mark", () => {
    const html = render({ person: { lead: dana, name: "Dana", email: "dana@northgate.io" } });
    expect(html).toContain('href="/leads/l-dana"');
    expect(text(html)).toContain("Dana Lee Client · Northgate");
    expect(html).toContain('href="/deals/new?lead=l-dana"');
  });

  it("says Now while it runs, and Today for a call with no time", () => {
    expect(text(render({ running: true }))).toContain("Now Discovery");
    expect(text(render({ time: null }))).toContain("Today Discovery");
  });

  it("has nothing to join once the meeting is over", () => {
    const html = render({ over: true, meetingUrl: "https://meet.google.com/abc-defg-hij" });
    expect(html).not.toContain("meet.google.com");
    expect(text(html)).toContain("Start call");
  });
});
