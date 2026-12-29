import { describe, expect, it, vi } from "vitest";
import { MockLanguageModelV3 } from "ai/test";
import { DEFAULT_GOLDEN_FIXTURES, runDefaultSkillEvaluations } from "../eval-harness.js";
import { resolveModelConfig } from "../router.js";
import { loadSkill } from "../skills.js";

function makeMockTextModel(jsonText: string) {
  return new MockLanguageModelV3({
    doGenerate: async () => ({
      content: [{ type: "text", text: jsonText }],
      finishReason: { unified: "stop", raw: undefined },
      usage: {
        inputTokens: {
          total: 120,
          noCache: 120,
          cacheRead: undefined,
          cacheWrite: undefined,
        },
        outputTokens: {
          total: 80,
          text: 80,
          reasoning: undefined,
        },
      },
      warnings: [],
    }),
  });
}

describe("Pack 1 & 3 — SEO Toolkit & Golden Eval Harness", () => {
  it("loads Pack 1 Claude SEO skills on quality tier and isolates Security on google-only", async () => {
    const decay = await loadSkill("seo-decay-refresh");
    const stage = await loadSkill("seo-stage-strategist");
    const local = await loadSkill("seo-local-international");
    expect(decay.frontmatter.tier).toBe("quality");
    expect(stage.frontmatter.tier).toBe("quality");
    expect(local.frontmatter.tier).toBe("quality");

    const env = {
      AI_PROVIDER_QUALITY: "anthropic",
      AI_PROVIDER_FAST: "google",
      GOOGLE_GENERATIVE_AI_API_KEY: "test-gemini-key",
    } as unknown as NodeJS.ProcessEnv;

    expect(resolveModelConfig("quality", env).vendor).toBe("anthropic");
    expect(
      resolveModelConfig("quality", env, { forceVendor: "google", suite: "security" }).vendor
    ).toBe("google");
  });

  it("evaluates golden skill fixtures across SEO & Security benchmarks", async () => {
    expect(Object.keys(DEFAULT_GOLDEN_FIXTURES).length).toBe(5);
    const ledgerWriter = vi.fn().mockResolvedValue(undefined);
    const mockBySkill = makeMockTextModel(
      JSON.stringify({
        pageUrl: "https://example.com/heavy-truck-brake-kits",
        decayDiagnosis: "position_decay",
        prioritySummary: "Refresh OEM fitment specifications and add regional truck model cross-references.",
        recommendedTitle: "Heavy Truck Brake Kits — OEM Fitment & Fleet Pricing",
        recommendedMetaDescription: "Shop OEM heavy truck brake kits across Australia with next-day dispatch.",
        h2SectionsToAdd: ["OEM Cross-Reference Chart"],
        faqQuestions: ["Which brake kit fits Isuzu Giga CXZ?"],
        internalLinkTargets: ["/guides/brake-maintenance"],
        detectedStage: "month1_traction",
        stageRationale: "Strong commercial indexing foundation; prioritize striking-distance categories.",
        top3ImmediateMoves: ["Upgrade top 10 brake category descriptions"],
        deferredUntilLater: ["Wide top-of-funnel glossary articles"],
        localReadinessScore: 82,
        napConsistencyGaps: ["Ensure Campbellfield VIC street suffix matches GBP listing"],
        hreflangIssues: [],
        recommendedJsonLdTemplate: '{"@type":"AutoPartsStore","name":"Acme Parts"}',
        actionItems: ["Embed LocalBusiness JSON-LD with verified VIC service area"],
        isLikelyFalsePositive: true,
        criticConfidence: 95,
        rationale: "Pure React JSX markup string, zero SQL execution sink.",
        recommendedFilePattern: "*.jsx",
        recommendedExclusionRegex: "<label>",
        headline: "December Organic Search Performance Summary",
        executiveSummaryMarkdown: "Organic visibility grew 14% month-over-month across core fleet parts.",
        keyWinsBullets: ["Top-3 rankings gained on 8 priority fitment queries."],
        nextMonthPrioritiesBullets: ["Deploy OEM specification tables across brake categories."],
      })
    );

    const reports = await runDefaultSkillEvaluations({
      organizationId: "org-test",
      ledgerWriter,
      modelOverride: mockBySkill,
    });

    expect(reports.length).toBe(5);
    expect(reports.every((r) => r.passRate === 100)).toBe(true);
  });
});
