import { config } from 'dotenv';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { getAdminDb, closeDbPools } from './tenant.js';
import {
  user,
  organization,
  member,
  projects,
  projectMemberAccess,
  projectIntegrations,
  clientReports,
  apiUsageLedger,
  gscDailyMetrics,
  globalKeywordCache,
} from './schema.js';

config({ path: resolve(process.cwd(), '../../.env') });

function daysAgo(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

export const SEED_IDS = {
  orgA: 'org-a',
  orgB: 'org-b',
  userSuperAdmin: 'user-super-admin',
  userAnalyst: 'user-analyst',
  userClientAdmin: 'user-client-admin',
  userClientViewer: 'user-client-viewer',
  projectA1: '11111111-1111-4111-8111-111111111111',
  projectA2: '22222222-2222-4222-8222-222222222222',
  projectB1: '33333333-3333-4333-8333-333333333333',
  reportA1Published: '44444444-4444-4444-8444-444444444444',
  reportA1Draft: '55555555-5555-4555-8555-555555555555',
} as const;

async function seed() {
  const db = getAdminDb();

  console.log('[seed] Seeding organizations...');
  await db
    .insert(organization)
    .values([
      {
        id: SEED_IDS.orgA,
        name: 'Acme Dental Group',
        slug: 'acme-dental',
        primaryColor: '#0f172a',
        monthlyApiBudgetCents: 500,
      },
      {
        id: SEED_IDS.orgB,
        name: 'Beta Legal Partners',
        slug: 'beta-legal',
        primaryColor: '#1e3a8a',
        monthlyApiBudgetCents: 1000,
      },
    ])
    .onConflictDoNothing();

  console.log('[seed] Seeding users...');
  await db
    .insert(user)
    .values([
      {
        id: SEED_IDS.userSuperAdmin,
        name: 'Agency Super Admin',
        email: 'superadmin@agency.local',
        emailVerified: true,
      },
      {
        id: SEED_IDS.userAnalyst,
        name: 'Agency Analyst',
        email: 'analyst@agency.local',
        emailVerified: true,
      },
      {
        id: SEED_IDS.userClientAdmin,
        name: 'Acme Client Admin',
        email: 'admin@acmedental.local',
        emailVerified: true,
      },
      {
        id: SEED_IDS.userClientViewer,
        name: 'Acme Client Viewer',
        email: 'viewer@acmedental.local',
        emailVerified: true,
      },
    ])
    .onConflictDoNothing();

  console.log('[seed] Seeding memberships...');
  await db
    .insert(member)
    .values([
      {
        id: 'mem-super-admin-a',
        organizationId: SEED_IDS.orgA,
        userId: SEED_IDS.userSuperAdmin,
        role: 'agency_super_admin',
      },
      {
        id: 'mem-analyst-a',
        organizationId: SEED_IDS.orgA,
        userId: SEED_IDS.userAnalyst,
        role: 'agency_analyst',
      },
      {
        id: 'mem-client-admin-a',
        organizationId: SEED_IDS.orgA,
        userId: SEED_IDS.userClientAdmin,
        role: 'client_admin',
      },
      {
        id: 'mem-client-viewer-a',
        organizationId: SEED_IDS.orgA,
        userId: SEED_IDS.userClientViewer,
        role: 'client_viewer',
      },
    ])
    .onConflictDoNothing();

  console.log('[seed] Seeding projects...');
  await db
    .insert(projects)
    .values([
      {
        id: SEED_IDS.projectA1,
        organizationId: SEED_IDS.orgA,
        name: 'Acme Dental Main',
        domain: 'https://acmedental.example.com',
        normalizedDomain: 'acmedental.example.com',
        gscPropertyUri: 'sc-domain:acmedental.example.com',
      },
      {
        id: SEED_IDS.projectA2,
        organizationId: SEED_IDS.orgA,
        name: 'Acme Orthodontics',
        domain: 'https://acmeortho.example.com',
        normalizedDomain: 'acmeortho.example.com',
        gscPropertyUri: 'sc-domain:acmeortho.example.com',
      },
      {
        id: SEED_IDS.projectB1,
        organizationId: SEED_IDS.orgB,
        name: 'Beta Legal Main',
        domain: 'https://betalegal.example.com',
        normalizedDomain: 'betalegal.example.com',
        gscPropertyUri: 'sc-domain:betalegal.example.com',
      },
    ])
    .onConflictDoNothing();

  console.log('[seed] Assigning client_viewer to Project A1 only...');
  await db
    .insert(projectMemberAccess)
    .values({
      organizationId: SEED_IDS.orgA,
      projectId: SEED_IDS.projectA1,
      userId: SEED_IDS.userClientViewer,
    })
    .onConflictDoNothing();

  console.log('[seed] Seeding project_integrations, reports, and ledger...');
  await db
    .insert(projectIntegrations)
    .values({
      organizationId: SEED_IDS.orgA,
      projectId: SEED_IDS.projectA1,
      provider: 'google_gsc',
      encryptedRefreshToken: 'seed-encrypted-token',
      encryptionIv: 'seed-iv',
      encryptionAuthTag: 'seed-tag',
      connectedByUserId: SEED_IDS.userSuperAdmin,
    })
    .onConflictDoNothing();

  await db
    .insert(clientReports)
    .values([
      {
        id: SEED_IDS.reportA1Published,
        organizationId: SEED_IDS.orgA,
        projectId: SEED_IDS.projectA1,
        title: 'Monthly SEO Progress — Published',
        periodStart: daysAgo(30),
        periodEnd: daysAgo(1),
        aiExecutiveSummary: 'Organic clicks grew 12% month-over-month.',
        publishedToClient: true,
        publishedAt: new Date(),
        createdByUserId: SEED_IDS.userAnalyst,
      },
      {
        id: SEED_IDS.reportA1Draft,
        organizationId: SEED_IDS.orgA,
        projectId: SEED_IDS.projectA1,
        title: 'Monthly SEO Progress — Draft',
        periodStart: daysAgo(30),
        periodEnd: daysAgo(1),
        aiExecutiveSummary: 'Internal draft pending analyst review.',
        publishedToClient: false,
        createdByUserId: SEED_IDS.userAnalyst,
      },
    ])
    .onConflictDoNothing();

  await db.insert(apiUsageLedger).values({
    organizationId: SEED_IDS.orgA,
    projectId: SEED_IDS.projectA1,
    userId: SEED_IDS.userAnalyst,
    provider: 'gsc',
    endpoint: 'searchAnalytics.query',
    queueMode: 'local',
    estimatedCostMicroUsd: 0,
    cacheHit: false,
  });

  console.log('[seed] Seeding GSC metrics for cannibalization & decay views...');
  await db
    .insert(gscDailyMetrics)
    .values([
      // Org A / Project A1: Cannibalization on 'dental implants austin' (2 pages, >=50 impr, >=10% share each)
      {
        organizationId: SEED_IDS.orgA,
        projectId: SEED_IDS.projectA1,
        metricDate: daysAgo(10),
        query: 'dental implants austin',
        page: 'https://acmedental.example.com/services/dental-implants',
        clicks: 18,
        impressions: 140,
        ctr: 0.128,
        avgPosition: 6.2,
      },
      {
        organizationId: SEED_IDS.orgA,
        projectId: SEED_IDS.projectA1,
        metricDate: daysAgo(10),
        query: 'dental implants austin',
        page: 'https://acmedental.example.com/blog/dental-implants-guide',
        clicks: 9,
        impressions: 110,
        ctr: 0.081,
        avgPosition: 8.4,
      },
      // Org A / Project A1: Declining page (prev 28d vs recent 28d)
      {
        organizationId: SEED_IDS.orgA,
        projectId: SEED_IDS.projectA1,
        metricDate: daysAgo(40),
        query: 'teeth whitening cost',
        page: 'https://acmedental.example.com/teeth-whitening',
        clicks: 65,
        impressions: 900,
        ctr: 0.072,
        avgPosition: 3.1,
      },
      {
        organizationId: SEED_IDS.orgA,
        projectId: SEED_IDS.projectA1,
        metricDate: daysAgo(10),
        query: 'teeth whitening cost',
        page: 'https://acmedental.example.com/teeth-whitening',
        clicks: 22,
        impressions: 420,
        ctr: 0.052,
        avgPosition: 8.6,
      },
      // Org B / Project B1: Cannibalization & Decay in Org B (to test RLS isolation)
      {
        organizationId: SEED_IDS.orgB,
        projectId: SEED_IDS.projectB1,
        metricDate: daysAgo(10),
        query: 'personal injury lawyer',
        page: 'https://betalegal.example.com/practice/injury',
        clicks: 20,
        impressions: 150,
        ctr: 0.133,
        avgPosition: 5.0,
      },
      {
        organizationId: SEED_IDS.orgB,
        projectId: SEED_IDS.projectB1,
        metricDate: daysAgo(10),
        query: 'personal injury lawyer',
        page: 'https://betalegal.example.com/blog/injury-claims',
        clicks: 12,
        impressions: 120,
        ctr: 0.1,
        avgPosition: 7.5,
      },
      {
        organizationId: SEED_IDS.orgB,
        projectId: SEED_IDS.projectB1,
        metricDate: daysAgo(40),
        query: 'car accident attorney',
        page: 'https://betalegal.example.com/car-accidents',
        clicks: 80,
        impressions: 1000,
        ctr: 0.08,
        avgPosition: 2.8,
      },
      {
        organizationId: SEED_IDS.orgB,
        projectId: SEED_IDS.projectB1,
        metricDate: daysAgo(10),
        query: 'car accident attorney',
        page: 'https://betalegal.example.com/car-accidents',
        clicks: 30,
        impressions: 450,
        ctr: 0.066,
        avgPosition: 7.9,
      },
    ])
    .onConflictDoNothing();

  console.log('[seed] Seeding Zone B global_keyword_cache...');
  const kwHash = createHash('sha256')
    .update('seo agency platform:US:en')
    .digest('hex');
  await db
    .insert(globalKeywordCache)
    .values({
      keywordHash: kwHash,
      keyword: 'seo agency platform',
      country: 'US',
      language: 'en',
      searchVolume: 1900,
      cpcMicroUsd: 4500000,
      keywordDifficulty: 42,
      searchIntent: 'commercial',
      provider: 'dataforseo',
    })
    .onConflictDoNothing();

  console.log('[seed] Seed complete.');
}

seed()
  .catch((err) => {
    console.error('[seed] Failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await closeDbPools();
  });
