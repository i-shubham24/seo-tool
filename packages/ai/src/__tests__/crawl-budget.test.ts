import { describe, expect, it, vi } from "vitest";
import { loadSkill, runCrawlBudgetSurgeon } from "../skills.js";

describe("crawl-budget-surgeon skill", () => {
  it("loads crawl-budget-surgeon.skill.md and returns validated actions", async () => {
    const skill = await loadSkill("crawl-budget-surgeon");
    expect(skill.frontmatter.name).toBe("crawl-budget-surgeon");

    const ledgerWrite = vi.fn(async () => {});
    const res = await runCrawlBudgetSurgeon({
      organizationId: "org-a",
      projectId: "proj-a1",
      userId: "user-analyst",
      contextData: {
        wastedCrawlPct: 22.22,
        searchBotHits: { Googlebot: 5 },
        aiBotHits: { GPTBot: 4 },
      },
      ledgerWriter: ledgerWrite,
      env: { ...process.env, MOCK_AI_PROVIDER: "true" },
    });

    expect(res.output.actionItems.length).toBeGreaterThanOrEqual(1);
    expect(ledgerWrite).toHaveBeenCalledTimes(1);
  });
});
