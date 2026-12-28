import {
  pgTable,
  pgView,
  text,
  boolean,
  integer,
  smallint,
  bigint,
  doublePrecision,
  numeric,
  char,
  date,
  timestamp,
  uuid,
  jsonb,
  unique,
  index,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const APP_ROLES = [
  'agency_super_admin',
  'agency_analyst',
  'client_admin',
  'client_viewer',
] as const;

export type AppRole = (typeof APP_ROLES)[number];

// ============================================================================
// ZONE 0: BETTER AUTH CORE + ORGANIZATION PLUGIN TABLES
// ============================================================================

export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const organization = pgTable('organization', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  logo: text('logo'),
  metadata: text('metadata'),
  whiteLabelLogoUrl: text('white_label_logo_url'),
  primaryColor: text('primary_color').notNull().default('#18181b'),
  monthlyApiBudgetCents: integer('monthly_api_budget_cents').notNull().default(500),
  isArchived: boolean('is_archived').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const session = pgTable(
  'session',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    token: text('token').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    activeOrganizationId: text('active_organization_id').references(() => organization.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_session_user_id').on(table.userId),
    index('idx_session_active_org').on(table.activeOrganizationId),
  ]
);

export const account = pgTable(
  'account',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
    scope: text('scope'),
    idToken: text('id_token'),
    password: text('password'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_account_provider_account').on(table.providerId, table.accountId),
    index('idx_account_user_id').on(table.userId),
  ]
);

export const verification = pgTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_verification_identifier').on(table.identifier)]
);

export const member = pgTable(
  'member',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    role: text('role').$type<AppRole>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_member_org_user').on(table.organizationId, table.userId),
    index('idx_member_user_id').on(table.userId),
    index('idx_member_org_id').on(table.organizationId),
  ]
);

export const invitation = pgTable(
  'invitation',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    role: text('role').$type<AppRole>().notNull(),
    status: text('status').notNull().default('pending'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    inviterId: text('inviter_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_invitation_org_email').on(table.organizationId, table.email)]
);

// ============================================================================
// ZONE A: TENANT-SCOPED SEO & REPORTING TABLES (Protected by Postgres RLS)
// ============================================================================

export const agencyIntegrations = pgTable(
  'agency_integrations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    provider: text('provider').notNull(), // 'google' | 'bing'
    authType: text('auth_type').notNull(), // 'oauth' | 'service_account' | 'api_key'
    accountLabel: text('account_label').notNull(),
    accountEmail: text('account_email'),
    encryptedSecret: text('encrypted_secret').notNull(),
    encryptionIv: text('encryption_iv').notNull(),
    encryptionAuthTag: text('encryption_auth_tag').notNull(),
    scopes: text('scopes').array().notNull().default(sql`'{}'::text[]`),
    status: text('status').notNull().default('connected'), // 'connected' | 'expired' | 'error'
    lastVerifiedAt: timestamp('last_verified_at', { withTimezone: true }),
    createdByUserId: text('created_by_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_agency_integrations_provider').on(table.provider, table.status)]
);

export const projects = pgTable(
  'projects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    domain: text('domain').notNull(),
    normalizedDomain: text('normalized_domain').notNull(),
    gscPropertyUri: text('gsc_property_uri'),
    ga4PropertyId: text('ga4_property_id'),
    bingSiteUrl: text('bing_site_url'),
    googleAgencyIntegrationId: uuid('google_agency_integration_id').references(
      () => agencyIntegrations.id,
      { onDelete: 'set null' }
    ),
    bingAgencyIntegrationId: uuid('bing_agency_integration_id').references(
      () => agencyIntegrations.id,
      { onDelete: 'set null' }
    ),
    targetCountry: char('target_country', { length: 2 }).notNull().default('US'),
    targetLanguage: text('target_language').notNull().default('en'),
    avgConversionValueCents: integer('avg_conversion_value_cents').notNull().default(0),
    currency: text('currency').notNull().default('USD'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_projects_org_domain').on(table.organizationId, table.normalizedDomain),
    index('idx_projects_org_id').on(table.organizationId),
  ]
);

export const projectMemberAccess = pgTable(
  'project_member_access',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_project_member_access').on(table.projectId, table.userId),
    index('idx_pma_user_project').on(table.userId, table.projectId),
    index('idx_pma_org_id').on(table.organizationId),
  ]
);

export const projectIntegrations = pgTable(
  'project_integrations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    encryptedRefreshToken: text('encrypted_refresh_token').notNull(),
    encryptionIv: text('encryption_iv').notNull(),
    encryptionAuthTag: text('encryption_auth_tag').notNull(),
    scopes: text('scopes'),
    connectedByUserId: text('connected_by_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    status: text('status').notNull().default('connected'),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_project_integrations').on(table.projectId, table.provider),
    index('idx_project_integrations_org').on(table.organizationId),
  ]
);

export const projectCompetitors = pgTable(
  'project_competitors',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    competitorDomain: text('competitor_domain').notNull(),
    normalizedDomain: text('normalized_domain').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_project_competitors').on(table.projectId, table.normalizedDomain),
    index('idx_project_competitors_project').on(table.projectId),
  ]
);

export const trackedKeywords = pgTable(
  'tracked_keywords',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    keyword: text('keyword').notNull(),
    normalizedKeyword: text('normalized_keyword').notNull(),
    country: char('country', { length: 2 }).notNull().default('US'),
    language: text('language').notNull().default('en'),
    device: text('device').notNull().default('desktop'),
    trackFrequency: text('track_frequency').notNull().default('weekly'),
    /** Optional city for local results, e.g. "Melbourne,Victoria,Australia". */
    locationName: text('location_name'),
    maxDepth: smallint('max_depth').notNull().default(20),
    isPriority: boolean('is_priority').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // Uniqueness (incl. COALESCE(location_name, '')) is a SQL expression index: see 0019.
    index('idx_tracked_keywords_org_project').on(table.organizationId, table.projectId),
    index('idx_tracked_keywords_schedule').on(
      table.isActive,
      table.trackFrequency,
      table.lastCheckedAt
    ),
  ]
);

export const rankHistory = pgTable(
  'rank_history',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    trackedKeywordId: uuid('tracked_keyword_id')
      .notNull()
      .references(() => trackedKeywords.id, { onDelete: 'cascade' }),
    checkedDate: date('checked_date').notNull(),
    position: smallint('position'),
    rankingUrl: text('ranking_url'),
    serpFeaturesJson: jsonb('serp_features_json').notNull().default([]),
    /** Top 20 organic results of this check: [{ domain, rank }] (spec 15, share of voice). */
    topResultsJson: jsonb('top_results_json').notNull().default([]),
    source: text('source').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_rank_history_day_source').on(
      table.trackedKeywordId,
      table.checkedDate,
      table.source
    ),
    index('idx_rank_history_project_date').on(table.projectId, table.checkedDate),
    index('idx_rank_history_kw_date').on(table.trackedKeywordId, table.checkedDate),
  ]
);

export const auditRuns = pgTable(
  'audit_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    engine: text('engine').notNull().default('squirrelscan'),
    status: text('status').notNull().default('queued'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    pagesCrawled: integer('pages_crawled').notNull().default(0),
    healthScore: smallint('health_score'),
    geoScore: smallint('geo_score'),
    criticalCount: integer('critical_count').notNull().default(0),
    warningCount: integer('warning_count').notNull().default(0),
    infoCount: integer('info_count').notNull().default(0),
    newIssuesCount: integer('new_issues_count').notNull().default(0),
    fixedIssuesCount: integer('fixed_issues_count').notNull().default(0),
    orphanPagesCount: integer('orphan_pages_count').notNull().default(0),
    hasLlmsTxt: boolean('has_llms_txt'),
    cwvSnapshotJson: jsonb('cwv_snapshot_json').notNull().default({}),
    categoryScoresJson: jsonb('category_scores_json').notNull().default({}),
    rawSummaryJson: jsonb('raw_summary_json').notNull().default({}),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_audit_runs_project_created').on(table.projectId, table.createdAt),
    index('idx_audit_runs_org').on(table.organizationId),
  ]
);

export const auditIssues = pgTable(
  'audit_issues',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    auditRunId: uuid('audit_run_id')
      .notNull()
      .references(() => auditRuns.id, { onDelete: 'cascade' }),
    ruleId: text('rule_id').notNull(),
    category: text('category').notNull(),
    severity: text('severity').notNull(),
    url: text('url').notNull(),
    title: text('title').notNull(),
    description: text('description'),
    recommendation: text('recommendation'),
    fingerprintHash: char('fingerprint_hash', { length: 64 }).notNull(),
    diffStatus: text('diff_status').notNull().default('new'),
    metadataJson: jsonb('metadata_json').notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_audit_issues_run_sev').on(table.auditRunId, table.severity),
    index('idx_audit_issues_fingerprint').on(table.projectId, table.fingerprintHash),
  ]
);

export const gscDailyMetrics = pgTable(
  'gsc_daily_metrics',
  {
    id: bigint('id', { mode: 'number' }).generatedAlwaysAsIdentity().primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    metricDate: date('metric_date').notNull(),
    query: text('query').notNull(),
    page: text('page').notNull(),
    clicks: integer('clicks').notNull().default(0),
    impressions: integer('impressions').notNull().default(0),
    ctr: doublePrecision('ctr').notNull().default(0),
    avgPosition: doublePrecision('avg_position').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_gsc_daily_row').on(table.projectId, table.metricDate, table.query, table.page),
    index('idx_gsc_project_date_query').on(table.projectId, table.metricDate, table.query),
    index('idx_gsc_project_date_page').on(table.projectId, table.metricDate, table.page),
    index('idx_gsc_org_id').on(table.organizationId),
  ]
);

/** Search Console property totals per day (country '*') and per day + country. */
export const gscSiteDaily = pgTable(
  'gsc_site_daily',
  {
    id: bigint('id', { mode: 'number' }).generatedAlwaysAsIdentity().primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    metricDate: date('metric_date').notNull(),
    country: text('country').notNull().default('*'),
    clicks: integer('clicks').notNull().default(0),
    impressions: integer('impressions').notNull().default(0),
    ctr: doublePrecision('ctr').notNull().default(0),
    avgPosition: doublePrecision('avg_position').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_gsc_site_daily').on(table.projectId, table.metricDate, table.country),
    index('idx_gsc_site_daily_project_date').on(table.projectId, table.metricDate),
    index('idx_gsc_site_daily_org_id').on(table.organizationId),
  ]
);

/** Search Console totals per day for the 'query' and 'page' dimensions on their own. */
export const gscDimensionDaily = pgTable(
  'gsc_dimension_daily',
  {
    id: bigint('id', { mode: 'number' }).generatedAlwaysAsIdentity().primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    metricDate: date('metric_date').notNull(),
    dimension: text('dimension').notNull(),
    dimensionValue: text('dimension_value').notNull(),
    clicks: integer('clicks').notNull().default(0),
    impressions: integer('impressions').notNull().default(0),
    ctr: doublePrecision('ctr').notNull().default(0),
    avgPosition: doublePrecision('avg_position').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_gsc_dimension_daily').on(table.projectId, table.dimension, table.metricDate, table.dimensionValue),
    index('idx_gsc_dimension_daily_lookup').on(table.projectId, table.dimension, table.metricDate),
    index('idx_gsc_dimension_daily_org_id').on(table.organizationId),
  ]
);

export const ga4DailyMetrics = pgTable(
  'ga4_daily_metrics',
  {
    id: bigint('id', { mode: 'number' }).generatedAlwaysAsIdentity().primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    metricDate: date('metric_date').notNull(),
    organicSessions: integer('organic_sessions').notNull().default(0),
    engagedSessions: integer('engaged_sessions').notNull().default(0),
    conversions: integer('conversions').notNull().default(0),
    avgEngagementSeconds: doublePrecision('avg_engagement_seconds').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_ga4_daily_row').on(table.projectId, table.metricDate),
    index('idx_ga4_project_date').on(table.projectId, table.metricDate),
  ]
);

export const bingBacklinkSnapshots = pgTable(
  'bing_backlink_snapshots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    snapshotDate: date('snapshot_date').notNull(),
    referringDomainsCount: integer('referring_domains_count').notNull().default(0),
    totalLinksCount: integer('total_links_count').notNull().default(0),
    topReferrersJson: jsonb('top_referrers_json').notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_bing_backlinks_day').on(table.projectId, table.snapshotDate),
    index('idx_bing_backlinks_project').on(table.projectId, table.snapshotDate),
  ]
);

export const contentBriefs = pgTable(
  'content_briefs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    targetKeyword: text('target_keyword').notNull(),
    country: char('country', { length: 2 }).notNull().default('US'),
    language: text('language').notNull().default('en'),
    serpUrlsJson: jsonb('serp_urls_json').notNull().default([]),
    coreEeatScore: smallint('core_eeat_score'),
    briefMarkdown: text('brief_markdown').notNull(),
    structuredBriefJson: jsonb('structured_brief_json').notNull().default({}),
    modelUsed: text('model_used').notNull(),
    createdByUserId: text('created_by_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_content_briefs_project').on(table.projectId, table.createdAt)]
);

export const keywordClusters = pgTable(
  'keyword_clusters',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    seedKeyword: text('seed_keyword').notNull(),
    country: char('country', { length: 2 }).notNull().default('US'),
    language: text('language').notNull().default('en'),
    clusterName: text('cluster_name').notNull(),
    primaryIntent: text('primary_intent').notNull(),
    pillarPageRecommendation: text('pillar_page_recommendation').notNull(),
    keywordsJson: jsonb('keywords_json').notNull().default([]),
    summary: text('summary').notNull(),
    modelUsed: text('model_used').notNull(),
    createdByUserId: text('created_by_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_keyword_clusters_project').on(table.projectId, table.createdAt)]
);

export const backlinkOutreachProspects = pgTable(
  'backlink_outreach_prospects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    competitorDomain: text('competitor_domain').notNull(),
    sourceUrl: text('source_url').notNull(),
    brokenUrl: text('broken_url').notNull(),
    anchorText: text('anchor_text').notNull().default(''),
    httpStatus: integer('http_status').notNull(),
    recommendedReplacementUrl: text('recommended_replacement_url').notNull(),
    outreachSubject: text('outreach_subject').notNull(),
    outreachPitch: text('outreach_pitch').notNull(),
    status: text('status').notNull().default('new'),
    createdByUserId: text('created_by_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_backlink_prospect_source_broken').on(
      table.projectId,
      table.sourceUrl,
      table.brokenUrl
    ),
    index('idx_backlink_prospects_project').on(
      table.projectId,
      table.status,
      table.createdAt
    ),
  ]
);

export const geoPromptMonitors = pgTable(
  'geo_prompt_monitors',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    promptText: text('prompt_text').notNull(),
    country: char('country', { length: 2 }).notNull().default('US'),
    enginesJson: jsonb('engines_json').notNull().default(['google_aio', 'gemini']),
    isActive: boolean('is_active').notNull().default(true),
    createdByUserId: text('created_by_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_geo_monitor_prompt').on(table.projectId, table.promptText),
    index('idx_geo_monitors_project').on(table.projectId, table.isActive, table.createdAt),
  ]
);

export const geoPromptRuns = pgTable(
  'geo_prompt_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    monitorId: uuid('monitor_id')
      .notNull()
      .references(() => geoPromptMonitors.id, { onDelete: 'cascade' }),
    engine: text('engine').notNull(),
    brandMentioned: boolean('brand_mentioned').notNull().default(false),
    citationUrlsJson: jsonb('citation_urls_json').notNull().default([]),
    competitorMentionsJson: jsonb('competitor_mentions_json').notNull().default([]),
    sentiment: text('sentiment').notNull().default('neutral'),
    excerpt: text('excerpt').notNull().default(''),
    estimatedCostMicroUsd: bigint('estimated_cost_micro_usd', { mode: 'number' })
      .notNull()
      .default(0),
    checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_geo_runs_project_checked').on(table.projectId, table.checkedAt)]
);

export const competitorPageWatches = pgTable(
  'competitor_page_watches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    competitorDomain: text('competitor_domain').notNull(),
    watchUrl: text('watch_url').notNull(),
    label: text('label').notNull().default(''),
    lastContentHash: char('last_content_hash', { length: 64 }),
    lastTitle: text('last_title'),
    lastWordCount: integer('last_word_count'),
    lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
    isActive: boolean('is_active').notNull().default(true),
    createdByUserId: text('created_by_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_competitor_watch_url').on(table.projectId, table.watchUrl),
    index('idx_competitor_watches_project').on(
      table.projectId,
      table.isActive,
      table.createdAt
    ),
  ]
);

export const competitorPageSnapshots = pgTable(
  'competitor_page_snapshots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    watchId: uuid('watch_id')
      .notNull()
      .references(() => competitorPageWatches.id, { onDelete: 'cascade' }),
    contentHash: char('content_hash', { length: 64 }).notNull(),
    pageTitle: text('page_title'),
    h1Text: text('h1_text'),
    wordCount: integer('word_count').notNull().default(0),
    changedFromPrev: boolean('changed_from_prev').notNull().default(false),
    diffSummary: text('diff_summary').notNull().default(''),
    capturedAt: timestamp('captured_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_competitor_snapshots_watch').on(table.watchId, table.capturedAt)]
);

export const bulkCwvSnapshots = pgTable(
  'bulk_cwv_snapshots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    templateGroup: text('template_group').notNull().default('/'),
    strategy: text('strategy').notNull().default('mobile'),
    performanceScore: smallint('performance_score'),
    lcpMs: integer('lcp_ms'),
    inpMs: integer('inp_ms'),
    cls: doublePrecision('cls'),
    ttfbMs: integer('ttfb_ms'),
    source: text('source').notNull().default('pagespeed'),
    checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_bulk_cwv_project_checked').on(table.projectId, table.checkedAt)]
);

export const botLogAnalyses = pgTable(
  'bot_log_analyses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    logFormat: text('log_format').notNull().default('combined'),
    totalLines: integer('total_lines').notNull().default(0),
    botRequestsCount: integer('bot_requests_count').notNull().default(0),
    searchBotHitsJson: jsonb('search_bot_hits_json').notNull().default({}),
    aiBotHitsJson: jsonb('ai_bot_hits_json').notNull().default({}),
    statusBreakdownJson: jsonb('status_breakdown_json').notNull().default({}),
    wastedCrawlPct: numeric('wasted_crawl_pct', { precision: 5, scale: 2 })
      .notNull()
      .default('0'),
    topWastedPathsJson: jsonb('top_wasted_paths_json').notNull().default([]),
    topCrawledPathsJson: jsonb('top_crawled_paths_json').notNull().default([]),
    analyzedByUserId: text('analyzed_by_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    analyzedAt: timestamp('analyzed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_bot_log_project_analyzed').on(table.projectId, table.analyzedAt)]
);

export const growthPlaybookArtifacts = pgTable(
  'growth_playbook_artifacts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    artifactType: text('artifact_type').notNull(),
    targetTopic: text('target_topic').notNull(),
    outputJson: jsonb('output_json').notNull().default({}),
    modelUsed: text('model_used').notNull(),
    createdByUserId: text('created_by_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_growth_artifacts_project').on(
      table.projectId,
      table.artifactType,
      table.createdAt
    ),
  ]
);

export const organizationAlertSettings = pgTable('organization_alert_settings', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: text('organization_id')
    .notNull()
    .unique()
    .references(() => organization.id, { onDelete: 'cascade' }),
  customPortalDomain: text('custom_portal_domain'),
  digestWebhookUrl: text('digest_webhook_url'),
  digestEmailTo: text('digest_email_to'),
  notifyOnReportPublish: boolean('notify_on_report_publish').notNull().default(true),
  notifyOnCriticalRegression: boolean('notify_on_critical_regression')
    .notNull()
    .default(true),
  updatedByUserId: text('updated_by_user_id').references(() => user.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const seoTasks = pgTable(
  'seo_tasks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    description: text('description'),
    category: text('category').notNull().default('on_page'),
    priority: text('priority').notNull().default('medium'),
    status: text('status').notNull().default('todo'),
    effort: text('effort').notNull().default('medium'),
    source: text('source').notNull().default('manual'),
    targetUrl: text('target_url'),
    targetKeyword: text('target_keyword'),
    competitorDomain: text('competitor_domain'),
    assigneeName: text('assignee_name'),
    weekBucket: text('week_bucket').notNull().default('this_week'),
    dueDate: date('due_date'),
    clientVisible: boolean('client_visible').notNull().default(true),
    approvalStatus: text('approval_status').notNull().default('pending'),
    approvedByUserId: text('approved_by_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    publishPayloadJson: jsonb('publish_payload_json'),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdByUserId: text('created_by_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_seo_tasks_project_status').on(
      table.projectId,
      table.status,
      table.weekBucket,
      table.createdAt
    ),
  ]
);

export const taskComments = pgTable(
  'task_comments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    taskId: uuid('task_id')
      .notNull()
      .references(() => seoTasks.id, { onDelete: 'cascade' }),
    authorUserId: text('author_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    authorName: text('author_name').notNull(),
    authorRole: text('author_role').notNull(),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_task_comments_task').on(table.taskId, table.createdAt)]
);

export const urlInspectionSnapshots = pgTable(
  'url_inspection_snapshots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    inspectedUrl: text('inspected_url').notNull(),
    verdict: text('verdict').notNull().default('VERDICT_UNSPECIFIED'),
    coverageState: text('coverage_state'),
    indexingState: text('indexing_state'),
    pageFetchState: text('page_fetch_state'),
    lastCrawlTime: timestamp('last_crawl_time', { withTimezone: true }),
    googleCanonical: text('google_canonical'),
    userCanonical: text('user_canonical'),
    mobileUsabilityVerdict: text('mobile_usability_verdict'),
    richResultsVerdict: text('rich_results_verdict'),
    rawJson: jsonb('raw_json').notNull().default({}),
    inspectedAt: timestamp('inspected_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_url_inspection_project').on(table.projectId, table.inspectedAt),
  ]
);

export const seoDriftBaselines = pgTable(
  'seo_drift_baselines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    targetUrl: text('target_url').notNull(),
    baselineJson: jsonb('baseline_json').notNull().default({}),
    latestJson: jsonb('latest_json').notNull().default({}),
    driftDetected: boolean('drift_detected').notNull().default(false),
    driftSummaryJson: jsonb('drift_summary_json').notNull().default([]),
    lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_seo_drift_project').on(
      table.projectId,
      table.driftDetected,
      table.lastCheckedAt
    ),
  ]
);

export const competitorBattlecards = pgTable(
  'competitor_battlecards',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    competitorDomain: text('competitor_domain').notNull(),
    comparisonJson: jsonb('comparison_json').notNull().default({}),
    aiAnalysisJson: jsonb('ai_analysis_json').notNull().default({}),
    modelUsed: text('model_used').notNull(),
    createdByUserId: text('created_by_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_competitor_battlecards_project').on(
      table.projectId,
      table.competitorDomain,
      table.createdAt
    ),
  ]
);

export const projectAnnotations = pgTable(
  'project_annotations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    annotationDate: date('annotation_date').notNull(),
    title: text('title').notNull(),
    description: text('description'),
    category: text('category').notNull().default('seo_fix'),
    clientVisible: boolean('client_visible').notNull().default(true),
    createdByUserId: text('created_by_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_project_annotations_project_date').on(
      table.projectId,
      table.annotationDate
    ),
  ]
);

export const reportShareLinks = pgTable(
  'report_share_links',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    reportId: uuid('report_id').references(() => clientReports.id, {
      onDelete: 'set null',
    }),
    tokenHash: char('token_hash', { length: 64 }).notNull().unique(),
    label: text('label').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    viewCount: integer('view_count').notNull().default(0),
    lastViewedAt: timestamp('last_viewed_at', { withTimezone: true }),
    createdByUserId: text('created_by_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_report_share_links_project').on(table.projectId, table.createdAt),
  ]
);

export const clientReports = pgTable(
  'client_reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    reportType: text('report_type').notNull().default('monthly'),
    title: text('title').notNull(),
    periodStart: date('period_start').notNull(),
    periodEnd: date('period_end').notNull(),
    aiExecutiveSummary: text('ai_executive_summary').notNull(),
    metricsSnapshotJson: jsonb('metrics_snapshot_json').notNull().default({}),
    pdfStoragePath: text('pdf_storage_path'),
    publishedToClient: boolean('published_to_client').notNull().default(false),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdByUserId: text('created_by_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_client_reports_project').on(table.projectId, table.periodEnd),
    index('idx_client_reports_published').on(table.projectId, table.publishedToClient),
  ]
);

export const apiUsageLedger = pgTable(
  'api_usage_ledger',
  {
    id: bigint('id', { mode: 'number' }).generatedAlwaysAsIdentity().primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'set null' }),
    userId: text('user_id').references(() => user.id, { onDelete: 'set null' }),
    provider: text('provider').notNull(),
    endpoint: text('endpoint').notNull(),
    queueMode: text('queue_mode').notNull(),
    promptTokens: integer('prompt_tokens').notNull().default(0),
    completionTokens: integer('completion_tokens').notNull().default(0),
    estimatedCostMicroUsd: bigint('estimated_cost_micro_usd', { mode: 'number' })
      .notNull()
      .default(0),
    cacheHit: boolean('cache_hit').notNull().default(false),
    metadataJson: jsonb('metadata_json').notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_usage_ledger_org_month').on(table.organizationId, table.createdAt),
    index('idx_usage_ledger_provider').on(table.provider, table.createdAt),
  ]
);

// ============================================================================
// ZONE B: GLOBAL CROSS-TENANT API CACHES (NO TENANT RLS)
// ============================================================================

export const globalKeywordCache = pgTable(
  'global_keyword_cache',
  {
    keywordHash: char('keyword_hash', { length: 64 }).primaryKey(),
    keyword: text('keyword').notNull(),
    country: char('country', { length: 2 }).notNull(),
    language: text('language').notNull(),
    searchVolume: integer('search_volume'),
    cpcMicroUsd: bigint('cpc_micro_usd', { mode: 'number' }),
    keywordDifficulty: smallint('keyword_difficulty'),
    searchIntent: text('search_intent'),
    monthlyTrendJson: jsonb('monthly_trend_json').notNull().default([]),
    rawPayloadJson: jsonb('raw_payload_json').notNull().default({}),
    provider: text('provider').notNull(),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW() + INTERVAL '30 days'`),
  },
  (table) => [index('idx_global_kw_expires').on(table.expiresAt)]
);

export const globalDomainCache = pgTable(
  'global_domain_cache',
  {
    domainHash: char('domain_hash', { length: 64 }).primaryKey(),
    normalizedDomain: text('normalized_domain').notNull(),
    country: char('country', { length: 2 }).notNull().default('US'),
    openPageRank: numeric('open_page_rank', { precision: 4, scale: 2 }),
    oprRankInteger: bigint('opr_rank_integer', { mode: 'number' }),
    oprHistoryJson: jsonb('opr_history_json').notNull().default([]),
    organicTrafficEst: integer('organic_traffic_est'),
    referringDomainsCount: integer('referring_domains_count'),
    topKeywordsJson: jsonb('top_keywords_json').notNull().default([]),
    rawPayloadJson: jsonb('raw_payload_json').notNull().default({}),
    provider: text('provider').notNull(),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW() + INTERVAL '30 days'`),
  },
  (table) => [
    index('idx_global_domain_lookup').on(table.normalizedDomain, table.country),
    index('idx_global_domain_expires').on(table.expiresAt),
  ]
);

export const globalSerpCache = pgTable(
  'global_serp_cache',
  {
    serpHash: char('serp_hash', { length: 64 }).primaryKey(),
    query: text('query').notNull(),
    country: char('country', { length: 2 }).notNull(),
    language: text('language').notNull().default('en'),
    device: text('device').notNull(),
    depth: smallint('depth').notNull(),
    organicResultsJson: jsonb('organic_results_json').notNull().default([]),
    serpFeaturesJson: jsonb('serp_features_json').notNull().default([]),
    provider: text('provider').notNull(),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW() + INTERVAL '7 days'`),
  },
  (table) => [index('idx_global_serp_expires').on(table.expiresAt)]
);

export const globalPageScrapeCache = pgTable(
  'global_page_scrape_cache',
  {
    urlHash: char('url_hash', { length: 64 }).primaryKey(),
    url: text('url').notNull(),
    title: text('title'),
    metaDescription: text('meta_description'),
    h1TagsJson: jsonb('h1_tags_json').notNull().default([]),
    headingsJson: jsonb('headings_json').notNull().default([]),
    schemaTypesJson: jsonb('schema_types_json').notNull().default([]),
    wordCount: integer('word_count').notNull().default(0),
    cleanMarkdown: text('clean_markdown').notNull(),
    scraperProvider: text('scraper_provider').notNull().default('crawl4ai'),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW() + INTERVAL '14 days'`),
  },
  (table) => [index('idx_global_scrape_expires').on(table.expiresAt)]
);

export const globalCompetitorGapCache = pgTable(
  'global_competitor_gap_cache',
  {
    gapHash: char('gap_hash', { length: 64 }).primaryKey(),
    gapType: text('gap_type').notNull(),
    domainA: text('domain_a').notNull(),
    domainB: text('domain_b').notNull(),
    country: char('country', { length: 2 }).notNull().default('US'),
    language: text('language').notNull().default('en'),
    rowLimit: integer('row_limit').notNull().default(100),
    resultsJson: jsonb('results_json').notNull().default([]),
    rawPayloadJson: jsonb('raw_payload_json').notNull().default({}),
    provider: text('provider').notNull(),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW() + INTERVAL '30 days'`),
  },
  (table) => [index('idx_global_gap_expires').on(table.expiresAt)]
);

/** Spec 15: shared cache for DataForSEO Labs / Backlinks competitor and link intel. */
export const globalIntelCache = pgTable(
  'global_intel_cache',
  {
    intelHash: char('intel_hash', { length: 64 }).primaryKey(),
    kind: text('kind').notNull(),
    target: text('target').notNull(),
    country: char('country', { length: 2 }).notNull().default('US'),
    language: text('language').notNull().default('en'),
    paramsJson: jsonb('params_json').notNull().default({}),
    resultsJson: jsonb('results_json').notNull().default({}),
    provider: text('provider').notNull(),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW() + INTERVAL '30 days'`),
  },
  (table) => [
    index('idx_global_intel_expires').on(table.expiresAt),
    index('idx_global_intel_kind_target').on(table.kind, table.target),
  ]
);

// ============================================================================
// INTELLIGENCE VIEWS (Existing SQL Views with security_invoker = true)
// ============================================================================

export const vGscKeywordCannibalization = pgView('v_gsc_keyword_cannibalization', {
  organizationId: text('organization_id').notNull(),
  projectId: uuid('project_id').notNull(),
  query: text('query').notNull(),
  competingUrlCount: integer('competing_url_count').notNull(),
  totalImpressions: integer('total_impressions').notNull(),
  totalClicks: integer('total_clicks').notNull(),
  competingPagesJson: jsonb('competing_pages_json').notNull(),
}).existing();

export const vGscDecliningPages = pgView('v_gsc_declining_pages', {
  organizationId: text('organization_id').notNull(),
  projectId: uuid('project_id').notNull(),
  page: text('page').notNull(),
  recentClicks: integer('recent_clicks').notNull(),
  prevClicks: integer('prev_clicks').notNull(),
  clickDelta: integer('click_delta').notNull(),
  clickChangePct: numeric('click_change_pct'),
  recentImpressions: integer('recent_impressions').notNull(),
  prevImpressions: integer('prev_impressions').notNull(),
  recentAvgPosition: numeric('recent_avg_position'),
  prevAvgPosition: numeric('prev_avg_position'),
  positionDelta: numeric('position_delta'),
}).existing();

export const vOrgMonthlyApiSpend = pgView('v_org_monthly_api_spend', {
  organizationId: text('organization_id').notNull(),
  organizationName: text('organization_name').notNull(),
  budgetMicroUsd: bigint('budget_micro_usd', { mode: 'number' }).notNull(),
  spentMicroUsd: bigint('spent_micro_usd', { mode: 'number' }).notNull(),
  remainingMicroUsd: bigint('remaining_micro_usd', { mode: 'number' }).notNull(),
  cacheHitsCount: integer('cache_hits_count').notNull(),
  paidCallsCount: integer('paid_calls_count').notNull(),
  budgetUtilizationPct: numeric('budget_utilization_pct'),
}).existing();

export const projectAutomations = pgTable('project_automations', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: text('organization_id')
    .notNull()
    .references(() => organization.id, { onDelete: 'cascade' }),
  projectId: uuid('project_id')
    .notNull()
    .unique()
    .references(() => projects.id, { onDelete: 'cascade' }),
  enableNightlySync: boolean('enable_nightly_sync').notNull().default(true),
  enableDecayAutoTasks: boolean('enable_decay_auto_tasks').notNull().default(false),
  enableWeeklyDriftGuard: boolean('enable_weekly_drift_guard').notNull().default(false),
  enableSitemapWatcher: boolean('enable_sitemap_watcher').notNull().default(false),
  enableMondayDigest: boolean('enable_monday_digest').notNull().default(false),
  enableIndexnowOnDone: boolean('enable_indexnow_on_done').notNull().default(false),
  sitemapUrl: text('sitemap_url'),
  lastRunAt: timestamp('last_run_at', { withTimezone: true }),
  lastStatus: text('last_status'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const sitemapWatchSnapshots = pgTable(
  'sitemap_watch_snapshots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    sitemapUrl: text('sitemap_url').notNull(),
    totalUrls: integer('total_urls').notNull().default(0),
    urlsJson: jsonb('urls_json').notNull().default([]),
    addedUrlsJson: jsonb('added_urls_json').notNull().default([]),
    removedUrlsJson: jsonb('removed_urls_json').notNull().default([]),
    brokenSampleJson: jsonb('broken_sample_json').notNull().default([]),
    checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_sitemap_watch_project').on(table.projectId, table.checkedAt),
  ]
);

export const internalLinkSuggestions = pgTable(
  'internal_link_suggestions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    sourceUrl: text('source_url').notNull(),
    targetUrl: text('target_url').notNull(),
    anchorText: text('anchor_text').notNull(),
    targetKeyword: text('target_keyword').notNull(),
    reason: text('reason').notNull(),
    status: text('status').notNull().default('pending'),
    createdByUserId: text('created_by_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_internal_links_project_status').on(
      table.projectId,
      table.status,
      table.createdAt
    ),
  ]
);

export const contentGradeReports = pgTable(
  'content_grade_reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    targetUrl: text('target_url').notNull(),
    targetKeyword: text('target_keyword').notNull(),
    overallScore: integer('overall_score').notNull(),
    wordCountGap: integer('word_count_gap').notNull().default(0),
    missingEntitiesJson: jsonb('missing_entities_json').notNull().default([]),
    missingH2Json: jsonb('missing_h2_json').notNull().default([]),
    eeatChecklistJson: jsonb('eeat_checklist_json').notNull().default([]),
    aiRecommendationsJson: jsonb('ai_recommendations_json').notNull().default([]),
    modelUsed: text('model_used').notNull(),
    createdByUserId: text('created_by_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_content_grade_project').on(table.projectId, table.createdAt)]
);

export const serpFeatureSnapshots = pgTable(
  'serp_feature_snapshots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    keywordId: uuid('keyword_id').references(() => trackedKeywords.id, {
      onDelete: 'set null',
    }),
    query: text('query').notNull(),
    country: char('country', { length: 2 }).notNull().default('US'),
    hasFeaturedSnippet: boolean('has_featured_snippet').notNull().default(false),
    hasPaa: boolean('has_paa').notNull().default(false),
    hasLocalPack: boolean('has_local_pack').notNull().default(false),
    hasAiOverview: boolean('has_ai_overview').notNull().default(false),
    hasSitelinks: boolean('has_sitelinks').notNull().default(false),
    clientHasSitelinks: boolean('client_has_sitelinks').notNull().default(false),
    clientCitedInAiOverview: boolean('client_cited_in_ai_overview').notNull().default(false),
    clientOwnsSnippet: boolean('client_owns_snippet').notNull().default(false),
    competitorOwnerDomain: text('competitor_owner_domain'),
    paaQuestionsJson: jsonb('paa_questions_json').notNull().default([]),
    capturedAt: timestamp('captured_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_serp_features_project_captured').on(table.projectId, table.capturedAt),
  ]
);

export const cannibalizationResolutions = pgTable(
  'cannibalization_resolutions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    query: text('query').notNull(),
    primaryUrl: text('primary_url').notNull(),
    baselineClicks28d: integer('baseline_clicks_28d').notNull().default(0),
    baselineCompetingUrls: integer('baseline_competing_urls').notNull().default(2),
    status: text('status').notNull().default('monitoring'),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_cannib_resolutions_project').on(table.projectId, table.resolvedAt),
  ]
);

export const vGscAnomalies = pgView('v_gsc_anomalies', {
  organizationId: text('organization_id').notNull(),
  projectId: uuid('project_id').notNull(),
  baselineAvgClicks: numeric('baseline_avg_clicks').notNull(),
  recentAvgClicks: numeric('recent_avg_clicks').notNull(),
  baselineAvgImpressions: numeric('baseline_avg_impressions').notNull(),
  recentAvgImpressions: numeric('recent_avg_impressions').notNull(),
  clicksZScore: numeric('clicks_z_score').notNull(),
  impressionsZScore: numeric('impressions_z_score').notNull(),
  baselineDays: integer('baseline_days').notNull(),
  recentDays: integer('recent_days').notNull(),
}).existing();

// ---------------------------------------------------------------------------
// M10 — Optional CMS auto-publish (WordPress & Shopify)
// ---------------------------------------------------------------------------

export const projectCmsConnections = pgTable('project_cms_connections', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: text('organization_id')
    .notNull()
    .references(() => organization.id, { onDelete: 'cascade' }),
  projectId: uuid('project_id')
    .notNull()
    .unique()
    .references(() => projects.id, { onDelete: 'cascade' }),
  cmsType: text('cms_type').notNull().$type<'wordpress' | 'shopify'>(),
  siteUrl: text('site_url').notNull(),
  accountLabel: text('account_label'),
  seoPlugin: text('seo_plugin').notNull().default('none').$type<'none' | 'yoast' | 'rankmath'>(),
  encryptedCredentials: text('encrypted_credentials').notNull(),
  encryptionIv: text('encryption_iv').notNull(),
  encryptionAuthTag: text('encryption_auth_tag').notNull(),
  status: text('status').notNull().default('active').$type<'active' | 'error' | 'disabled'>(),
  lastVerifiedAt: timestamp('last_verified_at', { withTimezone: true }),
  lastError: text('last_error'),
  createdByUserId: text('created_by_user_id').references(() => user.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const cmsPublishLog = pgTable(
  'cms_publish_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    connectionId: uuid('connection_id').references(() => projectCmsConnections.id, {
      onDelete: 'set null',
    }),
    taskId: uuid('task_id').references(() => seoTasks.id, { onDelete: 'set null' }),
    cmsType: text('cms_type').notNull().$type<'wordpress' | 'shopify'>(),
    targetUrl: text('target_url').notNull(),
    cmsObjectType: text('cms_object_type'),
    cmsObjectId: text('cms_object_id'),
    changesJson: jsonb('changes_json').notNull().default([]),
    status: text('status').notNull().$type<'published' | 'failed'>(),
    errorMessage: text('error_message'),
    approvalBasis: text('approval_basis')
      .notNull()
      .$type<'client_approved' | 'super_admin_override'>(),
    annotationId: uuid('annotation_id').references(() => projectAnnotations.id, {
      onDelete: 'set null',
    }),
    publishedByUserId: text('published_by_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_cms_publish_log_project').on(table.projectId, table.createdAt)]
);

/** Local map-grid rank scans (Serper Maps). See drizzle/0020. */
export const localGridScans = pgTable(
  'local_grid_scans',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    keyword: text('keyword').notNull(),
    businessName: text('business_name').notNull(),
    businessCid: text('business_cid'),
    centerLat: doublePrecision('center_lat').notNull(),
    centerLng: doublePrecision('center_lng').notNull(),
    gridSize: smallint('grid_size').notNull(),
    spacingKm: numeric('spacing_km', { precision: 5, scale: 2 }).notNull(),
    pointsJson: jsonb('points_json').notNull().default([]),
    competitorsJson: jsonb('competitors_json').notNull().default([]),
    avgRank: numeric('avg_rank', { precision: 4, scale: 1 }),
    foundPoints: smallint('found_points').notNull().default(0),
    top3Points: smallint('top3_points').notNull().default(0),
    costMicroUsd: bigint('cost_micro_usd', { mode: 'number' }).notNull().default(0),
    createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_local_grid_scans_project').on(table.projectId, table.createdAt)]
);

/** Full-site Lighthouse results, one row per page per scan batch. See drizzle/0021. */
export const lighthousePageScans = pgTable(
  'lighthouse_page_scans',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    batchId: uuid('batch_id').notNull(),
    url: text('url').notNull(),
    formFactor: text('form_factor').notNull().default('mobile'),
    status: text('status').notNull().default('ok'),
    errorMessage: text('error_message'),
    performance: smallint('performance'),
    accessibility: smallint('accessibility'),
    bestPractices: smallint('best_practices'),
    seo: smallint('seo'),
    lcpMs: integer('lcp_ms'),
    cls: numeric('cls', { precision: 6, scale: 3 }),
    tbtMs: integer('tbt_ms'),
    opportunitiesJson: jsonb('opportunities_json').notNull().default([]),
    scannedAt: timestamp('scanned_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_lighthouse_scans_project').on(table.projectId, table.scannedAt)]
);

/** Publish to client (spec 14): what the client portal may show. Newest row per project wins. */
export const clientPublications = pgTable(
  'client_publications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    publishedBy: text('published_by'),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull().defaultNow(),
    auditRunId: uuid('audit_run_id'),
    pageCheckBatchId: uuid('page_check_batch_id'),
    sections: text('sections').array().notNull().default([]),
    snapshotJson: jsonb('snapshot_json').notNull().default({}),
  },
  (table) => [index('idx_client_publications_project').on(table.projectId, table.publishedAt)]
);

/** Page Inspector results (spec 13): one row per inspected URL, mobile + desktop merged. */
export const pageInspections = pgTable(
  'page_inspections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    batchId: uuid('batch_id').notNull(),
    url: text('url').notNull(),
    status: text('status').notNull().default('ok'),
    errorMessage: text('error_message'),
    score: smallint('score'),
    categoryScoresJson: jsonb('category_scores_json').notNull().default({}),
    issuesJson: jsonb('issues_json').notNull().default([]),
    metricsJson: jsonb('metrics_json').notNull().default({}),
    screenshotMobile: text('screenshot_mobile'),
    screenshotDesktop: text('screenshot_desktop'),
    /** Phase 2 AI review: { status, model, costMicroUsd, cached, review?, reason? }. */
    aiReviewJson: jsonb('ai_review_json'),
    /** Hash of the text the AI review depends on, to reuse reviews of unchanged pages. */
    contentHash: text('content_hash'),
    /** Set on every row of a batch when the worker finishes it; only finished batches can be published. */
    batchCompletedAt: timestamp('batch_completed_at', { withTimezone: true }),
    inspectedAt: timestamp('inspected_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_page_inspections_project').on(table.projectId, table.inspectedAt),
    index('idx_page_inspections_content_hash').on(table.projectId, table.contentHash),
  ]
);

/**
 * Saved insights (docs/17): the last result of each paid or AI action per project, so a
 * page refresh shows it again instead of charging for it twice. RLS: agency roles only.
 */
export const savedInsights = pgTable(
  'saved_insights',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    feature: text('feature').notNull(),
    inputKey: text('input_key').notNull().default(''),
    inputJson: jsonb('input_json').notNull().default({}),
    resultJson: jsonb('result_json').notNull(),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_saved_insights').on(table.projectId, table.feature, table.inputKey),
    index('idx_saved_insights_project_feature').on(table.projectId, table.feature, table.createdAt),
  ]
);

// ---------------------------------------------------------------------------
// Security Audit Suite (0027_security_suite.sql) — Super-Admin-Only RLS
// ---------------------------------------------------------------------------

export type SecurityScanType = 'live' | 'repo' | 'full';
export type SecurityGrade = 'A+' | 'A' | 'B' | 'C' | 'D' | 'F';
export type SecuritySeverity = 'critical' | 'high' | 'medium' | 'low' | 'info';
export type SecurityIssueStatus = 'open' | 'accepted_risk' | 'false_positive' | 'fixed';
export type SecurityChecklistStatus = 'pass' | 'fail' | 'warn' | 'pending' | 'not_applicable';

export const securityAuditRuns = pgTable(
  'security_audit_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    scanType: text('scan_type').notNull().$type<SecurityScanType>(),
    triggerSource: text('trigger_source')
      .notNull()
      .default('manual')
      .$type<'manual' | 'scheduled' | 'ci_webhook'>(),
    status: text('status')
      .notNull()
      .default('queued')
      .$type<'queued' | 'running' | 'completed' | 'failed'>(),
    overallScore: smallint('overall_score'),
    grade: text('grade').$type<SecurityGrade | null>(),
    criticalCount: integer('critical_count').notNull().default(0),
    highCount: integer('high_count').notNull().default(0),
    mediumCount: integer('medium_count').notNull().default(0),
    lowCount: integer('low_count').notNull().default(0),
    infoCount: integer('info_count').notNull().default(0),
    categoryScoresJson: jsonb('category_scores_json').notNull().default({}),
    summaryJson: jsonb('summary_json').notNull().default({}),
    toolVersionsJson: jsonb('tool_versions_json').notNull().default({}),
    errorMessage: text('error_message'),
    createdByUserId: text('created_by_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_security_audit_runs_project').on(table.projectId, table.createdAt),
    index('idx_security_audit_runs_org_status').on(table.organizationId, table.status),
  ]
);

export const securityAuditIssues = pgTable(
  'security_audit_issues',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    runId: uuid('run_id')
      .notNull()
      .references(() => securityAuditRuns.id, { onDelete: 'cascade' }),
    category: text('category').notNull(),
    ruleId: text('rule_id').notNull(),
    cweId: text('cwe_id'),
    owaspRef: text('owasp_ref'),
    checklistItemKeys: text('checklist_item_keys').array().notNull().default([]),
    severity: text('severity').notNull().$type<SecuritySeverity>(),
    status: text('status').notNull().default('open').$type<SecurityIssueStatus>(),
    diffStatus: text('diff_status')
      .notNull()
      .default('new')
      .$type<'new' | 'persisting' | 'fixed'>(),
    urlOrFile: text('url_or_file').notNull(),
    lineNumber: integer('line_number'),
    title: text('title').notNull(),
    description: text('description'),
    evidenceMasked: text('evidence_masked'),
    recommendation: text('recommendation'),
    aiFixJson: jsonb('ai_fix_json'),
    fingerprintHash: char('fingerprint_hash', { length: 64 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_security_issues_run_sev').on(table.runId, table.severity),
    index('idx_security_issues_project_fp').on(table.projectId, table.fingerprintHash),
    index('idx_security_issues_project_status').on(table.projectId, table.status),
  ]
);

export const securityChecklistItems = pgTable(
  'security_checklist_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    checklistScope: text('checklist_scope')
      .notNull()
      .default('production_103')
      .$type<'production_103' | 'architecture_resilience'>(),
    itemKey: text('item_key').notNull(),
    itemNumber: integer('item_number'),
    section: text('section').notNull(),
    title: text('title').notNull(),
    verificationMode: text('verification_mode')
      .notNull()
      .$type<'auto_live' | 'auto_repo' | 'manual_qa'>(),
    status: text('status')
      .notNull()
      .default('pending')
      .$type<SecurityChecklistStatus>(),
    autoSource: text('auto_source'),
    evidenceSummary: text('evidence_summary'),
    notes: text('notes'),
    updatedByUserId: text('updated_by_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_security_checklist_project_item').on(
      table.projectId,
      table.checklistScope,
      table.itemKey
    ),
    index('idx_security_checklist_project_scope').on(
      table.projectId,
      table.checklistScope,
      table.status
    ),
  ]
);

export const securityRepoConnections = pgTable(
  'security_repo_connections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    provider: text('provider')
      .notNull()
      .default('github')
      .$type<'github' | 'gitlab' | 'upload'>(),
    repoRole: text('repo_role')
      .notNull()
      .default('fullstack')
      .$type<'fullstack' | 'frontend' | 'backend' | 'infra'>(),
    repoLabel: text('repo_label'),
    repoUrl: text('repo_url').notNull(),
    defaultBranch: text('default_branch').notNull().default('main'),
    isPrivate: boolean('is_private').notNull().default(false),
    encryptedToken: text('encrypted_token'),
    encryptionIv: text('encryption_iv'),
    encryptionAuthTag: text('encryption_auth_tag'),
    lastScannedCommit: text('last_scanned_commit'),
    lastScannedAt: timestamp('last_scanned_at', { withTimezone: true }),
    lastError: text('last_error'),
    createdByUserId: text('created_by_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_security_repo_project_url').on(table.projectId, table.repoUrl),
    index('idx_security_repo_project').on(table.projectId, table.repoRole),
  ]
);

export const securityPublications = pgTable(
  'security_publications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    runId: uuid('run_id').references(() => securityAuditRuns.id, {
      onDelete: 'set null',
    }),
    overallScore: smallint('overall_score').notNull(),
    grade: text('grade').notNull().$type<SecurityGrade>(),
    categoryScoresJson: jsonb('category_scores_json').notNull().default({}),
    checklistPassedCount: integer('checklist_passed_count').notNull().default(0),
    checklistTotalCount: integer('checklist_total_count').notNull().default(103),
    executiveSummary: text('executive_summary'),
    publishedToClient: boolean('published_to_client').notNull().default(false),
    publishedByUserId: text('published_by_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_security_publications_project').on(table.projectId, table.publishedAt),
  ]
);

export const globalSecurityIntelCache = pgTable(
  'global_security_intel_cache',
  {
    cacheHash: char('cache_hash', { length: 64 }).primaryKey(),
    source: text('source')
      .notNull()
      .$type<
        | 'mdn_observatory'
        | 'crtsh'
        | 'osv_batch'
        | 'safe_browsing'
        | 'urlhaus'
        | 'abuseipdb'
        | 'ssllabs'
      >(),
    subjectKey: text('subject_key').notNull(),
    payloadJson: jsonb('payload_json').notNull().default({}),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [index('idx_global_security_cache_expires').on(table.expiresAt)]
);

// ---------------------------------------------------------------------------
// Self-Improving "Evolve Engine" (0029_self_improving_engine.sql)
// ---------------------------------------------------------------------------

export const securityRuleFeedback = pgTable(
  'security_rule_feedback',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id').references(() => projects.id, {
      onDelete: 'cascade',
    }),
    issueId: uuid('issue_id').references(() => securityAuditIssues.id, {
      onDelete: 'set null',
    }),
    ruleId: text('rule_id').notNull(),
    filePattern: text('file_pattern'),
    languageExt: text('language_ext'),
    snippetFingerprint: text('snippet_fingerprint'),
    feedbackType: text('feedback_type')
      .notNull()
      .default('false_positive')
      .$type<'false_positive' | 'confirmed' | 'accepted_risk' | 'rule_gap'>(),
    reason: text('reason'),
    learnedSuppressionRegex: text('learned_suppression_regex'),
    criticConfidence: integer('critic_confidence').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    createdByUserId: text('created_by_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_sec_rule_feedback_active').on(
      table.organizationId,
      table.ruleId,
      table.isActive,
      table.createdAt
    ),
  ]
);

export const seoOutcomeLedger = pgTable(
  'seo_outcome_ledger',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    taskId: uuid('task_id').references(() => seoTasks.id, {
      onDelete: 'set null',
    }),
    targetUrl: text('target_url'),
    changeCategory: text('change_category').notNull().default('on_page'),
    skillName: text('skill_name'),
    promptVersion: text('prompt_version'),
    baselineClicks: integer('baseline_clicks').notNull().default(0),
    baselineImpressions: integer('baseline_impressions').notNull().default(0),
    baselineCtr: numeric('baseline_ctr', { precision: 6, scale: 4 }).notNull().default('0'),
    baselinePosition: numeric('baseline_position', { precision: 6, scale: 2 })
      .notNull()
      .default('0'),
    postClicks: integer('post_clicks').notNull().default(0),
    postImpressions: integer('post_impressions').notNull().default(0),
    postCtr: numeric('post_ctr', { precision: 6, scale: 4 }).notNull().default('0'),
    postPosition: numeric('post_position', { precision: 6, scale: 2 })
      .notNull()
      .default('0'),
    windowDays: integer('window_days').notNull().default(14),
    effectivenessScore: integer('effectiveness_score').notNull().default(50),
    verdict: text('verdict')
      .notNull()
      .default('neutral')
      .$type<'win' | 'neutral' | 'regression'>(),
    measuredAt: timestamp('measured_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_seo_outcome_project_score').on(
      table.projectId,
      table.verdict,
      table.measuredAt
    ),
  ]
);

export const platformIncidents = pgTable(
  'platform_incidents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    suite: text('suite')
      .notNull()
      .default('platform')
      .$type<'seo' | 'security' | 'platform'>(),
    source: text('source')
      .notNull()
      .$type<'api_5xx' | 'worker_exception' | 'client_error' | 'hydration_mismatch' | 'qa_regression'>(),
    fingerprintHash: char('fingerprint_hash', { length: 64 }).notNull(),
    severity: text('severity')
      .notNull()
      .default('medium')
      .$type<'critical' | 'high' | 'medium' | 'low'>(),
    routeOrWorker: text('route_or_worker').notNull(),
    maskedMessage: text('masked_message').notNull(),
    maskedContextJson: jsonb('masked_context_json').notNull().default({}),
    occurrenceCount: integer('occurrence_count').notNull().default(1),
    status: text('status')
      .notNull()
      .default('open')
      .$type<'open' | 'reproduced' | 'pr_opened' | 'resolved' | 'ignored'>(),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_platform_incidents_status').on(table.status, table.lastSeenAt),
  ]
);

export const evolveProposals = pgTable(
  'evolve_proposals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id').references(() => projects.id, {
      onDelete: 'cascade',
    }),
    suite: text('suite').notNull().$type<'seo' | 'security' | 'platform'>(),
    proposalKind: text('proposal_kind')
      .notNull()
      .$type<'bug_fix' | 'fp_calibration' | 'skill_tuning' | 'new_check' | 'feature_upgrade'>(),
    title: text('title').notNull(),
    rationale: text('rationale').notNull(),
    incidentId: uuid('incident_id').references(() => platformIncidents.id, {
      onDelete: 'set null',
    }),
    targetRepoUrl: text('target_repo_url'),
    branchName: text('branch_name'),
    prUrl: text('pr_url'),
    prNumber: integer('pr_number'),
    patchSummary: text('patch_summary'),
    regressionTestCode: text('regression_test_code'),
    verificationStatus: text('verification_status')
      .notNull()
      .default('pending')
      .$type<'pending' | 'tests_passed' | 'tests_failed' | 'merged' | 'rejected'>(),
    testsOutputMasked: text('tests_output_masked'),
    aiVendor: text('ai_vendor').notNull().default('google'),
    aiModel: text('ai_model'),
    createdByUserId: text('created_by_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_evolve_proposals_org_created').on(
      table.organizationId,
      table.createdAt
    ),
  ]
);

export const skillEvalRuns = pgTable(
  'skill_eval_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    skillName: text('skill_name').notNull(),
    suite: text('suite').notNull().$type<'seo' | 'security'>(),
    versionTag: text('version_tag').notNull(),
    datasetCount: integer('dataset_count').notNull().default(0),
    passedCount: integer('passed_count').notNull().default(0),
    passRate: integer('pass_rate').notNull().default(0),
    avgQualityScore: integer('avg_quality_score').notNull().default(0),
    promoted: boolean('promoted').notNull().default(false),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_skill_eval_runs_skill').on(table.skillName, table.createdAt)]
);
