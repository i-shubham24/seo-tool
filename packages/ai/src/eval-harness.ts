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
