import type { LanguageModel } from "ai";
import { findConfidentialityLeaks, loadSkill, runSkill } from "./skills.js";
import type { BudgetChecker, UsageLedgerWriter } from "./router.js";
import type { ExecutiveMonthlyReportOutput, SkillName } from "./schemas.js";

export interface SkillEvalFixture {
  id: string;
  contextData: Record<string, unknown>;
  expectKeysPresent?: string[];
  forbidSubstrings?: string[];
}

export interface SkillEvalReport {
  skillName: SkillName;
  suite: "seo" | "security";
  versionTag: string;
  datasetCount: number;
  passedCount: number;
  passRate: number;
  avgQualityScore: number;
  caseResults: Array<{
    id: string;
    passed: boolean;
    qualityScore: number;
    reason: string;
  }>;
}

/**
 * Evaluates a named SEO or Security skill against benchmark fixtures,
 * checking schema validity, forbidden confidentiality leaks, and output structure.
 */
export async function runSkillEvalBenchmarks(input: {
  skillName: SkillName;
  organizationId: string;
  fixtures: SkillEvalFixture[];
  ledgerWriter: UsageLedgerWriter;
  budgetChecker?: BudgetChecker;
  modelOverride?: LanguageModel;
  skillsDir?: string;
  env?: NodeJS.ProcessEnv;
}): Promise<SkillEvalReport> {
  const skill = await loadSkill(input.skillName, { skillsDir: input.skillsDir });
  const suite: "seo" | "security" =
    input.skillName.startsWith("security-") ? "security" : "seo";

  const caseResults: SkillEvalReport["caseResults"] = [];

  for (const fx of input.fixtures) {
    try {
      const res = await runSkill({
        skillName: input.skillName,
        organizationId: input.organizationId,
        projectId: null,
        contextData: fx.contextData,
        ledgerWriter: input.ledgerWriter,
        budgetChecker: input.budgetChecker,
        modelOverride: input.modelOverride,
        skillsDir: input.skillsDir,
        env: input.env,
        ...(suite === "security" ? { forceGoogle: true } : {}),
      });

      const serialized = JSON.stringify(res.output);
      const leaks =
        input.skillName === "executive-monthly-report"
          ? findConfidentialityLeaks(
              res.output as unknown as ExecutiveMonthlyReportOutput
            )
          : [];

      const missingKeys = (fx.expectKeysPresent ?? []).filter(
        (k) => !(k in (res.output as Record<string, unknown>))
      );
      const forbiddenHits = (fx.forbidSubstrings ?? []).filter((sub) =>
        serialized.toLowerCase().includes(sub.toLowerCase())
      );

      const ok =
        leaks.length === 0 &&
        missingKeys.length === 0 &&
        forbiddenHits.length === 0;
      const qualityScore = ok
        ? 100
        : Math.max(
            0,
            100 - leaks.length * 40 - missingKeys.length * 25 - forbiddenHits.length * 25
          );

      caseResults.push({
        id: fx.id,
        passed: ok,
        qualityScore,
        reason: ok
          ? "Passed all structural and safety assertions."
          : `Failed: leaks=${leaks.length}, missing=${missingKeys.join(",")}, forbidden=${forbiddenHits.join(",")}`,
      });
    } catch (err) {
      caseResults.push({
        id: fx.id,
        passed: false,
        qualityScore: 0,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const passedCount = caseResults.filter((c) => c.passed).length;
  const datasetCount = caseResults.length;
  const passRate =
    datasetCount > 0 ? Math.round((passedCount / datasetCount) * 100) : 0;
  const avgQualityScore =
    datasetCount > 0
      ? Math.round(
          caseResults.reduce((sum, c) => sum + c.qualityScore, 0) / datasetCount
        )
      : 0;

  return {
    skillName: input.skillName,
    suite,
    versionTag: skill.frontmatter.version,
    datasetCount,
    passedCount,
    passRate,
    avgQualityScore,
    caseResults,
  };
}

export const DEFAULT_GOLDEN_FIXTURES: Partial<
  Record<SkillName, SkillEvalFixture[]>
> = {
  "seo-decay-refresh": [
    {
      id: "decay-ecommerce-page",
      contextData: {
        url: "https://example.com/heavy-truck-brake-kits",
        clicksPrev28d: 620,
        clicksCurr28d: 310,
        avgPositionCurr: 11.4,
      },
      expectKeysPresent: ["pageUrl", "decayDiagnosis", "h2SectionsToAdd"],
    },
  ],
  "seo-stage-strategist": [
    {
      id: "stage-growth-site",
      contextData: {
        domain: "example.com",
        referringDomains: 18,
        indexedPages: 420,
        monthlyClicks: 1900,
      },
      expectKeysPresent: ["detectedStage", "top3ImmediateMoves"],
    },
  ],
  "seo-local-international": [
    {
      id: "au-regional-parts",
      contextData: {
        domain: "example.com.au",
        primaryMarkets: ["AU", "NZ"],
        suburbsTargeted: ["Campbellfield VIC", "Dandenong VIC"],
      },
      expectKeysPresent: [
        "localReadinessScore",
        "recommendedJsonLdTemplate",
        "actionItems",
      ],
    },
  ],
  "security-fp-critic": [
    {
      id: "react-jsx-ui-label",
      contextData: {
        ruleId: "unbounded-sql-template",
        filePath: "frontend/src/pages/Categories.jsx",
        evidenceMasked: "<label>{`Update ${parent.id}`}</label>",
      },
      expectKeysPresent: ["isLikelyFalsePositive", "criticConfidence"],
    },
  ],
  "executive-monthly-report": [
    {
      id: "client-report-clean-copy",
      contextData: {
        clientName: "Acme Parts",
        month: "2026-12",
        organicClicks: 4200,
      },
      expectKeysPresent: [
        "headline",
        "executiveSummaryMarkdown",
        "keyWinsBullets",
      ],
      forbidSubstrings: ["anthropic", "openai", "dataforseo"],
    },
  ],
};

/**
 * Runs benchmark evaluations across the core golden fixture dataset for
 * the newly added SEO Growth/Locale/Decay skills and Security/Reporting skills.
 */
export async function runDefaultSkillEvaluations(input: {
  organizationId: string;
  ledgerWriter: UsageLedgerWriter;
  budgetChecker?: BudgetChecker;
  modelOverride?: LanguageModel;
  skillsDir?: string;
  env?: NodeJS.ProcessEnv;
}): Promise<SkillEvalReport[]> {
  const reports: SkillEvalReport[] = [];
  for (const [skillName, fixtures] of Object.entries(
    DEFAULT_GOLDEN_FIXTURES
  ) as Array<[SkillName, SkillEvalFixture[]]>) {
    if (!fixtures || fixtures.length === 0) continue;
    const report = await runSkillEvalBenchmarks({
      skillName,
      organizationId: input.organizationId,
      fixtures,
      ledgerWriter: input.ledgerWriter,
      budgetChecker: input.budgetChecker,
      modelOverride: input.modelOverride,
      skillsDir: input.skillsDir,
      env: input.env,
    });
    reports.push(report);
  }
  return reports;
}
