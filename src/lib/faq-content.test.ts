import { describe, expect, it } from "vitest";
import { appNavigationText, faqCategoriesFor, faqKnowledgeText } from "./faq-content";

const PRICES = /\$\d|Starter|Pro plan|Pro is|extra minutes/i;

describe("The FAQ in the Mac and iPhone apps", () => {
  it("has the plans and prices in a browser", () => {
    const pricing = faqCategoriesFor(true).find((c) => c.id === "billing");
    expect(pricing?.label).toBe("Pricing");
    expect(pricing?.questions.map((q) => q.question)).toContain("Does SealMe cost anything?");
    expect(faqKnowledgeText(true)).toContain("$27.99");
    expect(appNavigationText()).toContain("asking for Starter, Pro or extra minutes");
  });

  it("leaves out prices and buying, keeping what a minute is", () => {
    const usage = faqCategoriesFor(true, { inApp: true }).find((c) => c.id === "billing");
    expect(usage?.label).toBe("Usage");
    expect(usage?.questions.map((q) => q.question)).toEqual(["What counts as a minute?", "Is there a limit on this chat?"]);
    for (const category of faqCategoriesFor(true, { inApp: true })) {
      for (const q of category.questions) expect(`${q.question} ${q.answer}`).not.toMatch(PRICES);
    }
    expect(faqKnowledgeText(true, { inApp: true })).not.toMatch(PRICES);
    expect(appNavigationText({ inApp: true })).not.toMatch(PRICES);
    expect(appNavigationText({ inApp: true })).toContain("Plan (for people who manage the workspace): this month's call minutes");
  });

  it("says who sees the plan, and that a workspace without one is on Free", () => {
    const answer = faqCategoriesFor(true).flatMap((c) => c.questions).find((q) => q.question === "Does SealMe cost anything?")?.answer;
    expect(answer).toContain("Whoever manages your workspace sees the plan");
    expect(answer).toContain("on Free, with 300 minutes a month");
  });
});
