import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import SettingsAdvanced, { hashTargetInside } from "./SettingsAdvanced";

const render = (defaultOpen: boolean) =>
  renderToStaticMarkup(h(SettingsAdvanced, { defaultOpen, hint: "Roles, Slack", children: h("div", { id: "slack" }, "Slack card") }));

describe("SettingsAdvanced", () => {
  it("is closed by default, with everything still on the page inside it", () => {
    const html = render(false);
    expect(html).toMatch(/^<details id="advanced"[^>]*>/);
    expect(html).not.toMatch(/<details[^>]*\sopen/);
    expect(html).toContain("<summary");
    expect(html).toContain("Advanced");
    expect(html).toContain("Roles, Slack");
    expect(html).toContain('id="slack"');
  });

  it("starts open when asked", () => {
    expect(render(true)).toMatch(/<details[^>]*\sopen/);
  });
});

describe("hashTargetInside", () => {
  const slack = { id: "slack" };
  const phone = { id: "phone" };
  const details = { id: "advanced" };
  const byId = (id: string) => ({ slack, phone, advanced: details })[id] ?? null;
  const advanced = { contains: (node: unknown) => node === slack || node === details };

  it("finds a section inside Advanced, so a link like /settings#slack opens it", () => {
    expect(hashTargetInside(advanced, "#slack", byId)).toBe(slack);
    expect(hashTargetInside(advanced, "#advanced", byId)).toBe(details);
  });

  it("leaves sections outside Advanced, unknown ids and no hash alone", () => {
    expect(hashTargetInside(advanced, "#phone", byId)).toBeNull();
    expect(hashTargetInside(advanced, "#nothing", byId)).toBeNull();
    expect(hashTargetInside(advanced, "", byId)).toBeNull();
    expect(hashTargetInside(null, "#slack", byId)).toBeNull();
  });

  it("ignores a hash that isn't valid percent-encoding", () => {
    expect(hashTargetInside(advanced, "#%E0%A4%A", byId)).toBeNull();
  });
});
