import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  generateStructuredWithLedger,
  wrapUntrustedContext,
  type BudgetChecker,
  type GenerateStructuredResult,
  type UsageLedgerWriter,
} from "./router.js";
import {
  SKILL_NAMES,
  SKILL_OUTPUT_SCHEMAS,
  SkillFrontmatterSchema,
  type AiTier,
  type BrokenLinkOutreachOutput,
  type CompetitorBattlecardOutput,
  type CompetitorGapBriefOutput,
  type ContentGraderEeatOutput,
  type CrawlBudgetSurgeonOutput,
  type CtrTitleMetaOutput,
  type ExecutiveMonthlyReportOutput,
  type GeoCitabilityOutput,
  type GeoSovStrategistOutput,
  type InternalLinkOptimizerOutput,
  type KeywordClusterArchitectOutput,
  type ProgrammaticSeoBlueprintOutput,
  type SchemaJsonLdArchitectOutput,
  type SecurityBusinessLogicQaOutput,
  type SecurityCodeTriageOutput,
  type SecurityExecutiveReportOutput,
  type SecurityRemediationCoachOutput,
  type SkillFrontmatter,
  type SkillName,
  type SkillOutputMap,
  type TechnicalFixOutput,
  type SecurityFpCriticOutput,
  type EvolvePatchSynthesizerOutput,
  type SeoDecayRefreshOutput,
  type SeoStageStrategistOutput,
  type SeoLocalInternationalOutput,
} from "./schemas.js";
import type { LanguageModel } from "ai";

function resolveDefaultSkillsDir(): string {
  const candidates = [
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../skills"),
    path.resolve(process.cwd(), "packages/ai/skills"),
    path.resolve(process.cwd(), "../../packages/ai/skills"),
  ];
  for (const dir of candidates) {
    if (existsSync(dir)) return dir;
  }
  return candidates[0]!;
}

const DEFAULT_SKILLS_DIR = resolveDefaultSkillsDir();
const ALLOWED_SKILL_SET = new Set<string>(SKILL_NAMES);

export interface LoadedSkill {
  frontmatter: SkillFrontmatter;
  systemPromptMarkdown: string;
  filePath: string;
}

const skillCache = new Map<string, LoadedSkill>();

export function clearSkillCache(): void {
  skillCache.clear();
}

/**
 * Minimal, dependency-free parser for flat YAML frontmatter (`key: value`).
 */
function parseSkillMarkdown(raw: string, filePath: string): LoadedSkill {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!match) {
    throw new Error(`Invalid SKILL.md format (missing YAML frontmatter): ${filePath}`);
  }

  const rawFrontmatter = match[1] ?? "";
  const body = match[2] ?? "";
  const parsed: Record<string, string> = {};

  for (const line of rawFrontmatter.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const colonIdx = trimmed.indexOf(":");
    if (colonIdx === -1) continue;
    const key = trimmed.slice(0, colonIdx).trim();
    let value = trimmed.slice(colonIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    parsed[key] = value;
  }

  const frontmatter = SkillFrontmatterSchema.parse(parsed);
  const systemPromptMarkdown = body.trim();
  if (!systemPromptMarkdown) {
    throw new Error(`Skill prompt body is empty: ${filePath}`);
  }

  return { frontmatter, systemPromptMarkdown, filePath };
}

export async function loadSkill(
  skillName: SkillName,
  options: { skillsDir?: string; bypassCache?: boolean } = {}
): Promise<LoadedSkill> {
  if (!ALLOWED_SKILL_SET.has(skillName)) {
    throw new Error(`Unknown or disallowed skill name: "${String(skillName)}"`);
  }

  const dir = path.resolve(
    options.skillsDir ?? process.env.SKILLS_DIR ?? DEFAULT_SKILLS_DIR
  );
  const cacheKey = `${dir}:${skillName}`;

  if (!options.bypassCache && skillCache.has(cacheKey)) {
    return skillCache.get(cacheKey)!;
  }

  const filePath = path.join(dir, `${skillName}.skill.md`);
  if (!filePath.startsWith(dir + path.sep)) {
    throw new Error(`Resolved skill path escaped skills directory: ${filePath}`);
  }

  const raw = await readFile(filePath, "utf8");
  const loaded = parseSkillMarkdown(raw, filePath);

  if (loaded.frontmatter.name !== skillName) {
    throw new Error(
      `Skill frontmatter name "${loaded.frontmatter.name}" does not match filename "${skillName}.skill.md"`
    );
  }

  skillCache.set(cacheKey, loaded);
  return loaded;
}

const CLIENT_REPORT_FORBIDDEN_TERMS = [
  "dataforseo",
  "serper",
  "openserp",
  "crawl4ai",
  "squirrelscan",
  "postgresql",
  "postgres",
  "bullmq",
  "api_usage_ledger",
  "micro-usd",
  "row-level security",
  "sandbox",
  "cache hit",
  "token cost",
] as const;

export function findConfidentialityLeaks(
  report: ExecutiveMonthlyReportOutput
): string[] {
  const combined = [
    report.headline,
    report.executiveSummaryMarkdown,
    ...report.keyWinsBullets,
    ...report.nextMonthPrioritiesBullets,
  ]
    .join(" ")
    .toLowerCase();

  return CLIENT_REPORT_FORBIDDEN_TERMS.filter((term) => combined.includes(term));
}

export interface RunSkillParams<K extends SkillName> {
  skillName: K;
  organizationId: string;
  projectId: string | null;
  userId?: string | null;
  contextData: Record<string, unknown>;
  tierOverride?: AiTier;
  maxOutputTokens?: number;
  ledgerWriter: UsageLedgerWriter;
  budgetChecker?: BudgetChecker;
  modelOverride?: LanguageModel;
  skillsDir?: string;
  env?: NodeJS.ProcessEnv;
  forceGoogle?: boolean;
}

export interface RunSkillResult<K extends SkillName>
  extends GenerateStructuredResult<SkillOutputMap[K]> {
  skillName: K;
  skillVersion: string;
  confidentialityLeaks: string[];
}

export async function runSkill<K extends SkillName>(
  params: RunSkillParams<K>
): Promise<RunSkillResult<K>> {
  const skill = await loadSkill(params.skillName, {
    skillsDir: params.skillsDir,
  });

  const schema = SKILL_OUTPUT_SCHEMAS[params.skillName];
  const tier = params.tierOverride ?? skill.frontmatter.tier;
  const isSecuritySkill = params.skillName.startsWith("security-");

  const result = await generateStructuredWithLedger({
    organizationId: params.organizationId,
    projectId: params.projectId,
    userId: params.userId ?? null,
    endpoint: `skill:${params.skillName}`,
    tier,
    ...(isSecuritySkill || params.forceGoogle
      ? { forceVendor: "google" as const, suite: "security" as const }
      : {}),
    system: skill.systemPromptMarkdown,
    prompt: wrapUntrustedContext(params.contextData),
    outputSchema: schema,
    outputName: params.skillName.replaceAll("-", "_"),
    maxOutputTokens:
      params.maxOutputTokens ?? (tier === "quality" ? 6144 : 4096),
    ledgerWriter: params.ledgerWriter,
    budgetChecker: params.budgetChecker,
    modelOverride: params.modelOverride,
    env: params.env,
  });

  const output = result.output as SkillOutputMap[K];
  const confidentialityLeaks =
    params.skillName === "executive-monthly-report"
      ? findConfidentialityLeaks(output as ExecutiveMonthlyReportOutput)
      : [];

  return {
    ...result,
    output,
    skillName: params.skillName,
    skillVersion: skill.frontmatter.version,
    confidentialityLeaks,
  };
}

type BaseSkillCall = Omit<RunSkillParams<SkillName>, "skillName">;

export const runTechnicalFixPrioritizer = (
  params: BaseSkillCall
): Promise<
  RunSkillResult<"technical-fix-prioritizer"> & { output: TechnicalFixOutput }
> => runSkill({ ...params, skillName: "technical-fix-prioritizer" });

export const runGeoCitabilityAudit = (
  params: BaseSkillCall
): Promise<
  RunSkillResult<"geo-citability-audit"> & { output: GeoCitabilityOutput }
> => runSkill({ ...params, skillName: "geo-citability-audit" });

export const runCompetitorGapBrief = (
  params: BaseSkillCall
): Promise<
  RunSkillResult<"competitor-gap-brief"> & { output: CompetitorGapBriefOutput }
> => runSkill({ ...params, skillName: "competitor-gap-brief" });

export const runExecutiveMonthlyReport = (
  params: BaseSkillCall
): Promise<
  RunSkillResult<"executive-monthly-report"> & {
    output: ExecutiveMonthlyReportOutput;
  }
> => runSkill({ ...params, skillName: "executive-monthly-report" });

export const runKeywordClusterArchitect = (
  params: BaseSkillCall
): Promise<
  RunSkillResult<"keyword-cluster-architect"> & {
    output: KeywordClusterArchitectOutput;
  }
> => runSkill({ ...params, skillName: "keyword-cluster-architect" });

export const runBrokenLinkOutreach = (
  params: BaseSkillCall
): Promise<
  RunSkillResult<"broken-link-outreach"> & {
    output: BrokenLinkOutreachOutput;
  }
> => runSkill({ ...params, skillName: "broken-link-outreach" });

export const runGeoSovStrategist = (
  params: BaseSkillCall
): Promise<
  RunSkillResult<"geo-sov-strategist"> & {
    output: GeoSovStrategistOutput;
  }
> => runSkill({ ...params, skillName: "geo-sov-strategist" });

export const runCrawlBudgetSurgeon = (
  params: BaseSkillCall
): Promise<
  RunSkillResult<"crawl-budget-surgeon"> & {
    output: CrawlBudgetSurgeonOutput;
  }
> => runSkill({ ...params, skillName: "crawl-budget-surgeon" });

export const runSchemaJsonLdArchitect = (
  params: BaseSkillCall
): Promise<
  RunSkillResult<"schema-jsonld-architect"> & {
    output: SchemaJsonLdArchitectOutput;
  }
> => runSkill({ ...params, skillName: "schema-jsonld-architect" });

export const runInternalLinkOptimizer = (
  params: BaseSkillCall
): Promise<
  RunSkillResult<"internal-link-optimizer"> & {
    output: InternalLinkOptimizerOutput;
  }
> => runSkill({ ...params, skillName: "internal-link-optimizer" });

export const runProgrammaticSeoBlueprint = (
  params: BaseSkillCall
): Promise<
  RunSkillResult<"programmatic-seo-blueprint"> & {
    output: ProgrammaticSeoBlueprintOutput;
  }
> => runSkill({ ...params, skillName: "programmatic-seo-blueprint" });

export const runCompetitorBattlecard = (
  params: BaseSkillCall
): Promise<
  RunSkillResult<"competitor-battlecard"> & {
    output: CompetitorBattlecardOutput;
  }
> => runSkill({ ...params, skillName: "competitor-battlecard" });

export const runCtrTitleMetaOptimizer = (
  params: BaseSkillCall
): Promise<
  RunSkillResult<"ctr-title-meta-optimizer"> & {
    output: CtrTitleMetaOutput;
  }
> => runSkill({ ...params, skillName: "ctr-title-meta-optimizer" });

export const runContentGraderEeat = (
  params: BaseSkillCall
): Promise<
  RunSkillResult<"content-grader-eeat"> & {
    output: ContentGraderEeatOutput;
  }
> => runSkill({ ...params, skillName: "content-grader-eeat" });

export const runSecurityRemediationCoach = (
  params: BaseSkillCall
): Promise<
  RunSkillResult<"security-remediation-coach"> & {
    output: SecurityRemediationCoachOutput;
  }
> => runSkill({ ...params, skillName: "security-remediation-coach" });

export const runSecurityCodeTriage = (
  params: BaseSkillCall
): Promise<
  RunSkillResult<"security-code-triage"> & {
    output: SecurityCodeTriageOutput;
  }
> => runSkill({ ...params, skillName: "security-code-triage" });

export const runSecurityBusinessLogicQa = (
  params: BaseSkillCall
): Promise<
  RunSkillResult<"security-business-logic-qa"> & {
    output: SecurityBusinessLogicQaOutput;
  }
> => runSkill({ ...params, skillName: "security-business-logic-qa" });

export const runSecurityExecutiveReport = (
  params: BaseSkillCall
): Promise<
  RunSkillResult<"security-executive-report"> & {
    output: SecurityExecutiveReportOutput;
  }
> => runSkill({ ...params, skillName: "security-executive-report" });

export const runSecurityFpCritic = (
  params: BaseSkillCall
): Promise<
  RunSkillResult<"security-fp-critic"> & {
    output: SecurityFpCriticOutput;
  }
> => runSkill({ ...params, skillName: "security-fp-critic" });

export const runEvolvePatchSynthesizer = (
  params: BaseSkillCall
): Promise<
  RunSkillResult<"evolve-patch-synthesizer"> & {
    output: EvolvePatchSynthesizerOutput;
  }
> => runSkill({ ...params, skillName: "evolve-patch-synthesizer" });

export const runSeoDecayRefresh = (
  params: BaseSkillCall
): Promise<
  RunSkillResult<"seo-decay-refresh"> & {
    output: SeoDecayRefreshOutput;
  }
> => runSkill({ ...params, skillName: "seo-decay-refresh" });

export const runSeoStageStrategist = (
  params: BaseSkillCall
): Promise<
  RunSkillResult<"seo-stage-strategist"> & {
    output: SeoStageStrategistOutput;
  }
> => runSkill({ ...params, skillName: "seo-stage-strategist" });

export const runSeoLocalInternational = (
  params: BaseSkillCall
): Promise<
  RunSkillResult<"seo-local-international"> & {
    output: SeoLocalInternationalOutput;
  }
> => runSkill({ ...params, skillName: "seo-local-international" });
