import { describe, expect, it, vi } from "vitest";
import { loadSkill, runBrokenLinkOutreach } from "../skills.js";

describe("broken-link-outreach skill", () => {
  it("loads broken-link-outreach.skill.md and returns Zod-valid pitches in mock mode", async () => {
    const skill = await loadSkill("broken-link-outreach");
    expect(skill.frontmatter.name).toBe("broken-link-outreach");
    expect(skill.frontmatter.tier).toBe("fast");

    const ledgerWrite = vi.fn(async () => {});
    const res = await runBrokenLinkOutreach({
      organizationId: "org-a",
      projectId: "proj-a1",
      userId: "user-analyst",
      contextData: {
        clientDomain: "acmedental.example.com",
        brokenLinks: [
          {
            sourceUrl: "https://rival.example.com/blog/patient-resources",
            brokenUrl: "https://legacy-health-stats.example.org/2019-report.pdf",
            anchorText: "annual clinical care survey",
            httpStatus: 404,
          },
        ],
      },
      ledgerWriter: ledgerWrite,
      env: { ...process.env, MOCK_AI_PROVIDER: "true" },
    });

    expect(res.output.prospects.length).toBeGreaterThanOrEqual(1);
    expect(res.estimatedCostMicroUsd).toBe(0);
    expect(ledgerWrite).toHaveBeenCalledTimes(1);
  });
});
