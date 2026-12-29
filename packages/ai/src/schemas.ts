import { z } from "zod";

export const SKILL_NAMES = [
  "technical-fix-prioritizer",
  "geo-citability-audit",
  "competitor-gap-brief",
  "executive-monthly-report",
  "keyword-cluster-architect",
  "broken-link-outreach",
  "geo-sov-strategist",
  "crawl-budget-surgeon",
  "schema-jsonld-architect",
  "internal-link-optimizer",
  "programmatic-seo-blueprint",
  "competitor-battlecard",
  "ctr-title-meta-optimizer",
  "content-grader-eeat",
  "security-remediation-coach",
  "security-code-triage",
  "security-business-logic-qa",
  "security-executive-report",
  "security-fp-critic",
  "evolve-patch-synthesizer",
  "seo-decay-refresh",
  "seo-stage-strategist",
  "seo-local-international",
] as const;

export type SkillName = (typeof SKILL_NAMES)[number];

export const AiTierSchema = z.enum(["fast", "quality"]);
export type AiTier = z.infer<typeof AiTierSchema>;

export const SkillFrontmatterSchema = z.object({
  name: z.enum(SKILL_NAMES),
  tier: AiTierSchema,
  version: z.string().min(1),
  description: z.string().min(1),
  source_attribution: z.string().min(1).optional(),
});
export type SkillFrontmatter = z.infer<typeof SkillFrontmatterSchema>;

// ---------------------------------------------------------------------------
// 1. technical-fix-prioritizer.skill.md
// ---------------------------------------------------------------------------
export const AuditTicketSchema = z.object({
  title: z.string().min(1),
  impact: z.enum(["high", "medium", "low"]),
  effort: z.enum(["low", "medium", "high"]),
  affectedUrlsCount: z.number().int().nonnegative(),
  fixSteps: z.array(z.string().min(1)).min(1).max(10),
});

export const TechnicalFixOutputSchema = z.object({
  summary: z.string().min(1),
  criticalBlockers: z.array(AuditTicketSchema).max(8),
  quickWins: z.array(AuditTicketSchema).max(8),
});
export type TechnicalFixOutput = z.infer<typeof TechnicalFixOutputSchema>;

// ---------------------------------------------------------------------------
// 2. geo-citability-audit.skill.md
// ---------------------------------------------------------------------------
export const GeoActionItemSchema = z.object({
  priority: z.enum(["high", "medium", "low"]),
  category: z.enum([
    "discoverability",
    "schema_entity",
    "extractability",
    "trust_proof",
  ]),
  title: z.string().min(1),
  targetUrl: z.string().min(1),
  rationale: z.string().min(1),
  implementationSteps: z.array(z.string().min(1)).min(1).max(8),
});

export const GeoCitabilityOutputSchema = z.object({
  geoReadinessScore: z.number().int().min(0).max(100),
  citabilityStrengths: z.array(z.string().min(1)),
  missingEntitySignals: z.array(z.string().min(1)),
  llmsTxtDraft: z.string().min(1),
  actionPlan: z.array(GeoActionItemSchema).max(12),
});
export type GeoCitabilityOutput = z.infer<typeof GeoCitabilityOutputSchema>;

// ---------------------------------------------------------------------------
// 3. competitor-gap-brief.skill.md
// ---------------------------------------------------------------------------
export const BriefOutlineSectionSchema = z.object({
  level: z.union([z.literal(2), z.literal(3)]),
  heading: z.string().min(1),
  purpose: z.string().min(1),
  keyPoints: z.array(z.string().min(1)).min(1),
  targetEntities: z.array(z.string().min(1)),
});

export const CompetitorGapBriefOutputSchema = z.object({
  targetWordCountRange: z.string().min(1),
  searchIntent: z.enum([
    "informational",
    "commercial_investigation",
    "transactional",
    "navigational",
    "mixed",
  ]),
  recommendedTitleTags: z.array(z.string().min(1)).min(1).max(5),
  outlineH2H3: z.array(BriefOutlineSectionSchema).min(1),
  requiredEntities: z.array(z.string().min(1)).min(1),
  coreEeatChecklist: z.array(z.string().min(1)).min(1).max(12),
  uniqueAngle: z.string().min(1),
});
export type CompetitorGapBriefOutput = z.infer<
  typeof CompetitorGapBriefOutputSchema
>;

// ---------------------------------------------------------------------------
// 4. executive-monthly-report.skill.md
// ---------------------------------------------------------------------------
export const ExecutiveMonthlyReportOutputSchema = z.object({
  headline: z.string().min(1),
  executiveSummaryMarkdown: z.string().min(1),
  keyWinsBullets: z.array(z.string().min(1)).min(1).max(6),
  nextMonthPrioritiesBullets: z.array(z.string().min(1)).min(1).max(6),
});
export type ExecutiveMonthlyReportOutput = z.infer<
  typeof ExecutiveMonthlyReportOutputSchema
>;

// ---------------------------------------------------------------------------
// 5. keyword-cluster-architect.skill.md
// ---------------------------------------------------------------------------
export const ClusterKeywordItemSchema = z.object({
  keyword: z.string().min(1),
  intent: z.enum([
    "informational",
    "commercial_investigation",
    "transactional",
    "local",
    "navigational",
  ]),
  modifierType: z.enum([
    "base",
    "question",
    "comparison",
    "commercial",
    "local",
    "alpha",
    "serp_related",
  ]),
  priority: z.enum(["high", "medium", "low"]),
  suggestedTargetUrl: z.string().min(1),
});

export const KeywordTopicClusterSchema = z.object({
  clusterName: z.string().min(1),
  primaryIntent: z.enum([
    "informational",
    "commercial_investigation",
    "transactional",
    "local",
    "navigational",
    "mixed",
  ]),
  pillarPageRecommendation: z.string().min(1),
  rationale: z.string().min(1),
  keywords: z.array(ClusterKeywordItemSchema).min(1).max(30),
});

export const KeywordClusterArchitectOutputSchema = z.object({
  seedKeyword: z.string().min(1),
  strategySummary: z.string().min(1),
  clusters: z.array(KeywordTopicClusterSchema).min(1).max(10),
});
export type KeywordClusterArchitectOutput = z.infer<
  typeof KeywordClusterArchitectOutputSchema
>;

// ---------------------------------------------------------------------------
// 6. broken-link-outreach.skill.md
// ---------------------------------------------------------------------------
export const BrokenLinkOutreachPitchSchema = z.object({
  sourceUrl: z.string().min(1),
  brokenUrl: z.string().min(1),
  anchorText: z.string(),
  httpStatus: z.number().int().min(0),
  recommendedReplacementUrl: z.string().min(1),
  subject: z.string().min(1),
  pitchEmail: z.string().min(1),
});

export const BrokenLinkOutreachOutputSchema = z.object({
  strategyNotes: z.string().min(1),
  prospects: z.array(BrokenLinkOutreachPitchSchema).min(1).max(20),
});
export type BrokenLinkOutreachOutput = z.infer<
  typeof BrokenLinkOutreachOutputSchema
>;

// ---------------------------------------------------------------------------
// 7. geo-sov-strategist.skill.md
// ---------------------------------------------------------------------------
export const GeoSovPlaySchema = z.object({
  priority: z.enum(["high", "medium", "low"]),
  playType: z.enum([
    "comparison_page",
    "faq_entity_block",
    "pricing_transparency",
    "third_party_citation",
    "schema_update",
  ]),
  title: z.string().min(1),
  targetPrompt: z.string().min(1),
  actionSteps: z.array(z.string().min(1)).min(1).max(6),
});

export const GeoSovStrategistOutputSchema = z.object({
  headline: z.string().min(1),
  strategicSummary: z.string().min(1),
  winningPlays: z.array(GeoSovPlaySchema).min(1).max(6),
});
export type GeoSovStrategistOutput = z.infer<
  typeof GeoSovStrategistOutputSchema
>;

// ---------------------------------------------------------------------------
// 8. crawl-budget-surgeon.skill.md
// ---------------------------------------------------------------------------
export const CrawlBudgetActionSchema = z.object({
  priority: z.enum(["high", "medium", "low"]),
  area: z.enum(["crawl_budget", "ai_bot_access", "cwv_lcp", "cwv_inp", "redirects"]),
  title: z.string().min(1),
  steps: z.array(z.string().min(1)).min(1).max(6),
});

export const CrawlBudgetSurgeonOutputSchema = z.object({
  headline: z.string().min(1),
  robotsTxtSuggestions: z.array(z.string().min(1)).max(8),
  actionItems: z.array(CrawlBudgetActionSchema).min(1).max(8),
});
export type CrawlBudgetSurgeonOutput = z.infer<
  typeof CrawlBudgetSurgeonOutputSchema
>;

// ---------------------------------------------------------------------------
// 9. schema-jsonld-architect.skill.md
// ---------------------------------------------------------------------------
export const SchemaJsonLdArchitectOutputSchema = z.object({
  targetTopic: z.string().min(1),
  recommendedSchemaTypes: z.array(z.string().min(1)).min(1).max(8),
  implementationNotes: z.string().min(1),
  jsonLdSnippets: z
    .array(
      z.object({
        schemaType: z.string().min(1),
        targetUrl: z.string().min(1),
        jsonLdString: z.string().min(1),
      })
    )
    .min(1)
    .max(6),
});
export type SchemaJsonLdArchitectOutput = z.infer<
  typeof SchemaJsonLdArchitectOutputSchema
>;

// ---------------------------------------------------------------------------
// 10. internal-link-optimizer.skill.md
// ---------------------------------------------------------------------------
export const InternalLinkOptimizerOutputSchema = z.object({
  summary: z.string().min(1),
  linkRecommendations: z
    .array(
      z.object({
        priority: z.enum(["high", "medium", "low"]),
        sourceUrl: z.string().min(1),
        targetUrl: z.string().min(1),
        recommendedAnchorText: z.string().min(1),
        placementGuidance: z.string().min(1),
      })
    )
    .min(1)
    .max(12),
});
export type InternalLinkOptimizerOutput = z.infer<
  typeof InternalLinkOptimizerOutputSchema
>;

// ---------------------------------------------------------------------------
// 11. programmatic-seo-blueprint.skill.md
// ---------------------------------------------------------------------------
export const ProgrammaticSeoBlueprintOutputSchema = z.object({
  patternTitle: z.string().min(1),
  urlPattern: z.string().min(1),
  antiCannibalizationRule: z.string().min(1),
  requiredUniqueDataFields: z.array(z.string().min(1)).min(1).max(10),
  samplePages: z
    .array(
      z.object({
        slug: z.string().min(1),
        h1: z.string().min(1),
        primaryKeyword: z.string().min(1),
        uniqueValueHook: z.string().min(1),
      })
    )
    .min(1)
    .max(10),
});
export type ProgrammaticSeoBlueprintOutput = z.infer<
  typeof ProgrammaticSeoBlueprintOutputSchema
>;

// ---------------------------------------------------------------------------
// 12. competitor-battlecard.skill.md
// ---------------------------------------------------------------------------
export const CompetitorBattlecardOutputSchema = z.object({
  headlineDiagnosis: z.string().min(1),
  whyTheyOutrankUs: z
    .array(
      z.object({
        dimension: z.enum([
          "authority",
          "content_depth",
          "on_page_seo",
          "schema_geo",
          "speed_cwv",
          "links_internal",
        ]),
        competitorAdvantage: z.string().min(1),
        ourGap: z.string().min(1),
        severity: z.enum(["critical", "high", "medium", "low"]),
        evidence: z.string().min(1),
      })
    )
    .min(1)
    .max(8),
  weeklyActionTasks: z
    .array(
      z.object({
        title: z.string().min(1),
        category: z.enum([
          "technical",
          "content",
          "on_page",
          "backlinks",
          "cwv",
          "geo",
          "competitor_gap",
        ]),
        priority: z.enum(["critical", "high", "medium", "low"]),
        impact: z.enum(["high", "medium", "low"]),
        effort: z.enum(["low", "medium", "high"]),
        targetUrl: z.string().default(""),
        targetKeyword: z.string().default(""),
        rationale: z.string().min(1),
      })
    )
    .min(1)
    .max(10),
  nextWeekFocus: z.string().min(1),
});
export type CompetitorBattlecardOutput = z.infer<
  typeof CompetitorBattlecardOutputSchema
>;

// ---------------------------------------------------------------------------
// 13. ctr-title-meta-optimizer.skill.md
// ---------------------------------------------------------------------------
export const CtrVariantSchema = z.object({
  title: z.string().min(10).max(80),
  metaDescription: z.string().min(40).max(175),
  angle: z.string().min(1),
  rationale: z.string().min(1),
});

export const CtrTitleMetaOutputSchema = z.object({
  diagnosis: z.string().min(1),
  variants: z.array(CtrVariantSchema).min(3).max(3),
});
export type CtrTitleMetaOutput = z.infer<typeof CtrTitleMetaOutputSchema>;

// ---------------------------------------------------------------------------
// 14. content-grader-eeat.skill.md
// ---------------------------------------------------------------------------
export const ContentGraderEeatOutputSchema = z.object({
  overallScore: z.number().int().min(0).max(100),
  wordCountGap: z.number().int(),
  missingH2Subtopics: z.array(z.string().min(1)).max(8),
  missingEntities: z.array(z.string().min(1)).max(10),
  eeatChecklist: z
    .array(
      z.object({
        signal: z.string().min(1),
        present: z.boolean(),
        fix: z.string().min(1),
      })
    )
    .min(3)
    .max(8),
  prioritizedEdits: z.array(z.string().min(1)).min(2).max(8),
});
export type ContentGraderEeatOutput = z.infer<
  typeof ContentGraderEeatOutputSchema
>;

// ---------------------------------------------------------------------------
// 15–18. Security Audit Suite (Gemini-Only Skills)
// ---------------------------------------------------------------------------
export const SecurityRemediationCoachOutputSchema = z.object({
  rootCauseSummary: z.string().min(1),
  patchLanguage: z.string().min(1),
  patchSnippet: z.string().min(1),
  verificationSteps: z.array(z.string().min(1)).min(1).max(6),
  cweReference: z.string().min(1),
});
export type SecurityRemediationCoachOutput = z.infer<
  typeof SecurityRemediationCoachOutputSchema
>;

export const SecurityCodeTriageOutputSchema = z.object({
  triageSummary: z.string().min(1),
  p0Immediate: z.array(z.string().min(1)).max(10),
  p1Sprint: z.array(z.string().min(1)).max(10),
  likelyFalsePositives: z
    .array(
      z.object({
        ruleId: z.string().min(1),
        reason: z.string().min(1),
      })
    )
    .max(10),
});
export type SecurityCodeTriageOutput = z.infer<
  typeof SecurityCodeTriageOutputSchema
>;

export const SecurityBusinessLogicQaOutputSchema = z.object({
  scenarioTitle: z.string().min(1),
  expectedServerBehavior: z.string().min(1),
  playwrightTestCode: z.string().min(1),
  serverGuardChecklist: z.array(z.string().min(1)).min(1).max(6),
});
export type SecurityBusinessLogicQaOutput = z.infer<
  typeof SecurityBusinessLogicQaOutputSchema
>;

export const SecurityExecutiveReportOutputSchema = z.object({
  headline: z.string().min(1),
  executiveSummaryMarkdown: z.string().min(1),
  topRemediationPriorities: z.array(z.string().min(1)).min(1).max(8),
  launchReadinessVerdict: z.enum([
    "ready",
    "conditional_fix_p1",
    "blocked_fix_p0",
  ]),
});
export type SecurityExecutiveReportOutput = z.infer<
  typeof SecurityExecutiveReportOutputSchema
>;

// ---------------------------------------------------------------------------
// 19–20. Self-Improving Evolve Engine Skills
// ---------------------------------------------------------------------------
export const SecurityFpCriticOutputSchema = z.object({
  isLikelyFalsePositive: z.boolean(),
  criticConfidence: z.number().int().min(0).max(100),
  rationale: z.string().min(1),
  recommendedFilePattern: z.string().nullable(),
  recommendedExclusionRegex: z.string().nullable(),
});
export type SecurityFpCriticOutput = z.infer<
  typeof SecurityFpCriticOutputSchema
>;

export const EvolvePatchSynthesizerOutputSchema = z.object({
  proposalTitle: z.string().min(1),
  rootCauseAnalysis: z.string().min(1),
  targetFiles: z.array(z.string().min(1)).min(1).max(8),
  patchSummary: z.string().min(1),
  regressionTestCode: z.string().min(1),
  riskLevel: z.enum(["low", "medium", "high"]),
});
export type EvolvePatchSynthesizerOutput = z.infer<
  typeof EvolvePatchSynthesizerOutputSchema
>;

// ---------------------------------------------------------------------------
// 21–23. claude-seo & marketingskills Pack (Claude-routed quality skills)
// ---------------------------------------------------------------------------
export const SeoDecayRefreshOutputSchema = z.object({
  pageUrl: z.string().min(1),
  decayDiagnosis: z.enum(["ctr_decay", "position_decay", "intent_mismatch", "technical_block"]),
  prioritySummary: z.string().min(1),
  recommendedTitle: z.string().min(1),
  recommendedMetaDescription: z.string().min(1),
  h2SectionsToAdd: z.array(z.string().min(1)).min(1).max(8),
  faqQuestions: z.array(z.string().min(1)).max(8),
  internalLinkTargets: z.array(z.string().min(1)).max(8),
});
export type SeoDecayRefreshOutput = z.infer<typeof SeoDecayRefreshOutputSchema>;

export const SeoStageStrategistOutputSchema = z.object({
  detectedStage: z.enum(["week0_foundation", "month1_traction", "month3_compounding"]),
  stageRationale: z.string().min(1),
  top3ImmediateMoves: z.array(z.string().min(1)).min(1).max(5),
  deferredUntilLater: z.array(z.string().min(1)).max(6),
});
export type SeoStageStrategistOutput = z.infer<typeof SeoStageStrategistOutputSchema>;

export const SeoLocalInternationalOutputSchema = z.object({
  localReadinessScore: z.number().int().min(0).max(100),
  napConsistencyGaps: z.array(z.string().min(1)).max(8),
  hreflangIssues: z.array(z.string().min(1)).max(8),
  recommendedJsonLdTemplate: z.string().min(1),
  actionItems: z.array(z.string().min(1)).min(1).max(10),
});
export type SeoLocalInternationalOutput = z.infer<
  typeof SeoLocalInternationalOutputSchema
>;

// ---------------------------------------------------------------------------
// Canonical Skill Registry (Maps SkillName -> Schema)
// ---------------------------------------------------------------------------
export const SKILL_OUTPUT_SCHEMAS = {
  "technical-fix-prioritizer": TechnicalFixOutputSchema,
  "geo-citability-audit": GeoCitabilityOutputSchema,
  "competitor-gap-brief": CompetitorGapBriefOutputSchema,
  "executive-monthly-report": ExecutiveMonthlyReportOutputSchema,
  "keyword-cluster-architect": KeywordClusterArchitectOutputSchema,
  "broken-link-outreach": BrokenLinkOutreachOutputSchema,
  "geo-sov-strategist": GeoSovStrategistOutputSchema,
  "crawl-budget-surgeon": CrawlBudgetSurgeonOutputSchema,
  "schema-jsonld-architect": SchemaJsonLdArchitectOutputSchema,
  "internal-link-optimizer": InternalLinkOptimizerOutputSchema,
  "programmatic-seo-blueprint": ProgrammaticSeoBlueprintOutputSchema,
  "competitor-battlecard": CompetitorBattlecardOutputSchema,
  "ctr-title-meta-optimizer": CtrTitleMetaOutputSchema,
  "content-grader-eeat": ContentGraderEeatOutputSchema,
  "security-remediation-coach": SecurityRemediationCoachOutputSchema,
  "security-code-triage": SecurityCodeTriageOutputSchema,
  "security-business-logic-qa": SecurityBusinessLogicQaOutputSchema,
  "security-executive-report": SecurityExecutiveReportOutputSchema,
  "security-fp-critic": SecurityFpCriticOutputSchema,
  "evolve-patch-synthesizer": EvolvePatchSynthesizerOutputSchema,
  "seo-decay-refresh": SeoDecayRefreshOutputSchema,
  "seo-stage-strategist": SeoStageStrategistOutputSchema,
  "seo-local-international": SeoLocalInternationalOutputSchema,
} as const satisfies Record<SkillName, z.ZodTypeAny>;

export type SkillOutputMap = {
  "technical-fix-prioritizer": TechnicalFixOutput;
  "geo-citability-audit": GeoCitabilityOutput;
  "competitor-gap-brief": CompetitorGapBriefOutput;
  "executive-monthly-report": ExecutiveMonthlyReportOutput;
  "keyword-cluster-architect": KeywordClusterArchitectOutput;
  "broken-link-outreach": BrokenLinkOutreachOutput;
  "geo-sov-strategist": GeoSovStrategistOutput;
  "crawl-budget-surgeon": CrawlBudgetSurgeonOutput;
  "schema-jsonld-architect": SchemaJsonLdArchitectOutput;
  "internal-link-optimizer": InternalLinkOptimizerOutput;
  "programmatic-seo-blueprint": ProgrammaticSeoBlueprintOutput;
  "competitor-battlecard": CompetitorBattlecardOutput;
  "ctr-title-meta-optimizer": CtrTitleMetaOutput;
  "content-grader-eeat": ContentGraderEeatOutput;
  "security-remediation-coach": SecurityRemediationCoachOutput;
  "security-code-triage": SecurityCodeTriageOutput;
  "security-business-logic-qa": SecurityBusinessLogicQaOutput;
  "security-executive-report": SecurityExecutiveReportOutput;
  "security-fp-critic": SecurityFpCriticOutput;
  "evolve-patch-synthesizer": EvolvePatchSynthesizerOutput;
  "seo-decay-refresh": SeoDecayRefreshOutput;
  "seo-stage-strategist": SeoStageStrategistOutput;
  "seo-local-international": SeoLocalInternationalOutput;
};
