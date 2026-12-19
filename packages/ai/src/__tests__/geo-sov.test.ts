import { describe, expect, it, vi } from "vitest";
import { loadSkill, runGeoSovStrategist } from "../skills.js";

describe("geo-sov-strategist skill", () => {
  it("loads geo-sov-strategist.skill.md and returns structured AEO/GEO winning plays", async () => {
    const skill = await loadSkill("geo-sov-strategist");
    expect(skill.frontmatter.name).toBe("geo-sov-strategist");

    const ledgerWrite = vi.fn(async () => {});
    const res = await runGeoSovStrategist({
      organizationId: "org-a",
      projectId: "proj-a1",
      userId: "user-analyst",
      contextData: {
        brandDomain: "acmedental.example.com",
        shareOfVoicePct: 50,
        recentRuns: [{ prompt: "best cosmetic dentist near me", brandMentioned: false }],
      },
      ledgerWriter: ledgerWrite,
      env: { ...process.env, MOCK_AI_PROVIDER: "true" },
    });

    expect(res.output.winningPlays.length).toBeGreaterThanOrEqual(1);
    expect(ledgerWrite).toHaveBeenCalledTimes(1);
  });
});
