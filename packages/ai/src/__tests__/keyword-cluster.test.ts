import { describe, expect, it, vi } from "vitest";
import { loadSkill, runKeywordClusterArchitect } from "../skills.js";

describe("keyword-cluster-architect skill", () => {
  it("loads keyword-cluster-architect.skill.md frontmatter and validates structured clusters in mock mode", async () => {
    const skill = await loadSkill("keyword-cluster-architect");
    expect(skill.frontmatter.name).toBe("keyword-cluster-architect");
    expect(skill.frontmatter.tier).toBe("fast");

    const ledgerWrite = vi.fn(async () => {});
    const res = await runKeywordClusterArchitect({
      organizationId: "org-a",
      projectId: "proj-a1",
      userId: "user-analyst",
      contextData: {
        seedKeyword: "dental implants",
        candidates: [
          "dental implants cost",
          "best dental implants",
          "dental implants vs veneers",
          "how do dental implants work",
        ],
      },
      ledgerWriter: ledgerWrite,
      env: { ...process.env, MOCK_AI_PROVIDER: "true" },
    });

    expect(res.skillName).toBe("keyword-cluster-architect");
    expect(res.output.clusters.length).toBeGreaterThanOrEqual(2);
    expect(res.estimatedCostMicroUsd).toBe(0);
    expect(ledgerWrite).toHaveBeenCalledTimes(1);
  });
});
