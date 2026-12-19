import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppRole } from '@seo/db/schema';
import { decryptSecret, encryptSecret } from '@seo/db/crypto';

const mockGetSession = vi.fn();
const mockMemberships = vi.fn();
const mockOrgLookup = vi.fn();
const mockTenantQuery = vi.fn();
const mockAuditConflictLookup = vi.fn();
const mockEnqueueSiteAudit = vi.fn();

vi.mock('@/lib/queues', () => ({
  enqueueProjectSync: vi.fn(),
  enqueueSiteAudit: (...args: unknown[]) => mockEnqueueSiteAudit(...args),
  enqueueSerpCheck: vi.fn(),
  enqueueContentBrief: vi.fn(),
  enqueueMonthlyReport: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({
  auth: {
    api: {
      getSession: (...args: unknown[]) => mockGetSession(...args),
    },
  },
}));

vi.mock('@seo/db', () => ({
  getAdminDb: () => ({
    select: () => ({
      from: () => ({
        where: () => ({
          groupBy: () => Promise.resolve([]),
        }),
      }),
    }),
  }),
  getAppDb: () => ({
    select: () => ({
      from: (table: { [key: string]: unknown }) => ({
        where: () => {
          // Differentiate member vs organization lookup by column presence
          if ('userId' in table) {
            return mockMemberships();
          }
          return mockOrgLookup();
        },
      }),
    }),
  }),
  withTenantContext: async (
    ctx: { orgId: string; userId: string; role: AppRole },
    fn: (tx: unknown) => Promise<unknown>
  ) => {
    const fakeTx = {
      select: () => ({
        from: (table: { [key: string]: unknown }) => {
          const chain = {
            where: () => chain,
            orderBy: () => chain,
            limit: () => {
              if ('engine' in table) {
                return mockAuditConflictLookup(ctx);
              }
              return mockTenantQuery(ctx);
            },
            then: (resolve: (val: unknown) => void) =>
              Promise.resolve(mockTenantQuery(ctx)).then(resolve),
          };
          return chain;
        },
      }),
      insert: () => ({
        values: () => ({
          returning: () =>
            Promise.resolve([{ id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', status: 'queued' }]),
        }),
      }),
    };
    return fn(fakeTx);
  },
}));

import { GET as getPortalProjects } from '@/app/api/portal/projects/route';
import { GET as getPortalProjectById } from '@/app/api/portal/projects/[id]/route';
import { GET as getAgencyProjects } from '@/app/api/agency/projects/route';
import { GET as getAgencyBudget } from '@/app/api/agency/budget/route';
import { POST as postAgencyCompetitor } from '@/app/api/agency/projects/[id]/competitors/route';
import { POST as postAgencyKeyword } from '@/app/api/agency/projects/[id]/keywords/route';
import { POST as postAgencyIntegration } from '@/app/api/agency/projects/[id]/integrations/route';
import { POST as postAgencySync } from '@/app/api/agency/projects/[id]/sync/route';
import { POST as postAgencyAudit } from '@/app/api/agency/projects/[id]/audits/route';
import { POST as postAgencyCompetitorGap } from '@/app/api/agency/projects/[id]/competitor-gap/route';
import { POST as postAgencySerpCheck } from '@/app/api/agency/projects/[id]/serp-check/route';
import { GET as getPortalHealth } from '@/app/api/portal/projects/[id]/health/route';
import { GET as getPortalHealthIssues } from '@/app/api/portal/projects/[id]/health/issues/route';
import { GET as getAdminOrgs, POST as postAdminOrgs } from '@/app/api/admin/organizations/route';
import { POST as postAdminProject } from '@/app/api/admin/projects/route';
import { GET as getAgencyBriefs, POST as postAgencyBriefs } from '@/app/api/agency/projects/[id]/briefs/route';
import { POST as postAgencyTechFixes } from '@/app/api/agency/projects/[id]/ai/technical-fixes/route';
import { POST as postAgencyGeoAudit } from '@/app/api/agency/projects/[id]/ai/geo-audit/route';
import { GET as getAgencyReports, POST as postAgencyReports } from '@/app/api/agency/projects/[id]/reports/route';
import { PATCH as patchAgencyReport } from '@/app/api/agency/projects/[id]/reports/[reportId]/route';
import { GET as getPortalProjectReports } from '@/app/api/portal/projects/[id]/reports/route';
import { GET as getPortalReportDownload } from '@/app/api/portal/reports/[id]/download/route';
import { GET as getAgencyIntegrations } from '@/app/api/agency/integrations/route';
import { GET as getAgencyGoogleConnect } from '@/app/api/agency/integrations/google/agency-connect/route';
import { GET as getAgencyGoogleCallback } from '@/app/api/agency/integrations/google/agency-callback/route';
import { POST as postAgencyServiceAccount } from '@/app/api/agency/integrations/google/service-account/route';
import { POST as postAgencyBingKey } from '@/app/api/agency/integrations/bing/route';
import { DELETE as deleteAgencyIntegration } from '@/app/api/agency/integrations/[id]/route';
import { GET as getAgencyIntegrationProperties } from '@/app/api/agency/integrations/[id]/properties/route';
import { PATCH as patchProjectIntegrationsBinding } from '@/app/api/agency/projects/[id]/integrations-binding/route';
import { GET as getAgencyKeywordDiscovery, POST as postAgencyKeywordDiscovery } from '@/app/api/agency/projects/[id]/keyword-discovery/route';
import { GET as getAgencyBacklinks, POST as postAgencyBacklinks } from '@/app/api/agency/projects/[id]/backlinks/route';
import { GET as getAgencyGeo, POST as postAgencyGeo } from '@/app/api/agency/projects/[id]/geo/route';
import { GET as getAgencyCwvLogs, POST as postAgencyCwvLogs } from '@/app/api/agency/projects/[id]/cwv-logs/route';
import { GET as getAgencyGrowth, POST as postAgencyGrowth } from '@/app/api/agency/projects/[id]/growth/route';
import { GET as getAgencyNotifications, PUT as putAgencyNotifications } from '@/app/api/agency/notifications/route';

const ORG_A_ID = 'org-a';
const PROJECT_B1_ID = '33333333-3333-4333-8333-333333333333';

function mockAuthenticatedUser(role: AppRole, orgId = ORG_A_ID) {
  mockGetSession.mockResolvedValue({
    user: { id: `user-${role}`, email: `${role}@test.local`, name: role },
    session: { id: `sess-${role}`, activeOrganizationId: orgId },
  });
  mockMemberships.mockResolvedValue([{ organizationId: orgId, role }]);
  mockOrgLookup.mockResolvedValue([
    {
      id: orgId,
      name: 'Acme Dental',
      slug: 'acme-dental',
      whiteLabelLogoUrl: null,
      primaryColor: '#E85D3F',
      monthlyApiBudgetCents: 500,
      isArchived: false,
    },
  ]);
}

describe('Milestone 2 RBAC API Guards & Crypto Verification', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.ENCRYPTION_MASTER_KEY =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  });

  it('1. Unauthenticated requests to /api/portal/*, /api/agency/*, /api/admin/* return 401', async () => {
    mockGetSession.mockResolvedValue(null);

    const req = () => new Request('http://localhost:3000/api/test');

    expect((await getPortalProjects(req())).status).toBe(401);
    expect(
      (
        await getPortalProjectById(req(), {
          params: Promise.resolve({ id: PROJECT_B1_ID }),
        })
      ).status
    ).toBe(401);
    expect((await getAgencyProjects(req())).status).toBe(401);
    expect((await getAgencyBudget(req())).status).toBe(401);
    expect(
      (
        await getAgencyKeywordDiscovery(req(), {
          params: Promise.resolve({ id: PROJECT_B1_ID }),
        })
      ).status
    ).toBe(401);
    expect(
      (
        await getAgencyBacklinks(req(), {
          params: Promise.resolve({ id: PROJECT_B1_ID }),
        })
      ).status
    ).toBe(401);
    expect(
      (
        await getAgencyGeo(req(), {
          params: Promise.resolve({ id: PROJECT_B1_ID }),
        })
      ).status
    ).toBe(401);
    expect(
      (
        await getAgencyCwvLogs(req(), {
          params: Promise.resolve({ id: PROJECT_B1_ID }),
        })
      ).status
    ).toBe(401);
    expect(
      (
        await getAgencyGrowth(req(), {
          params: Promise.resolve({ id: PROJECT_B1_ID }),
        })
      ).status
    ).toBe(401);
    expect((await getAgencyNotifications(req())).status).toBe(401);
    expect((await getAdminOrgs(req())).status).toBe(401);
    expect((await postAdminOrgs(req())).status).toBe(401);
  });

  it('2. Authenticated client_admin and client_viewer requests to /api/agency/* or /api/admin/* return 403', async () => {
    for (const role of ['client_admin', 'client_viewer'] as const) {
      mockAuthenticatedUser(role);

      const getReq = () => new Request('http://localhost:3000/api/test');
      const postReq = (body: unknown) =>
        new Request('http://localhost:3000/api/test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });

      expect((await getAgencyProjects(getReq())).status).toBe(403);
      expect((await getAgencyBudget(getReq())).status).toBe(403);
      expect(
        (
          await postAgencyCompetitor(
            postReq({ competitorDomain: 'rival.com' }),
            { params: Promise.resolve({ id: PROJECT_B1_ID }) }
          )
        ).status
      ).toBe(403);
      expect(
        (
          await postAgencyKeyword(postReq({ keyword: 'seo tool' }), {
            params: Promise.resolve({ id: PROJECT_B1_ID }),
          })
        ).status
      ).toBe(403);
      expect(
        (
          await postAgencyIntegration(
            postReq({
              provider: 'google_gsc',
              refreshTokenOrKey: 'secret',
              propertyIdentifier: 'sc-domain:test.com',
            }),
            { params: Promise.resolve({ id: PROJECT_B1_ID }) }
          )
        ).status
      ).toBe(403);
      expect(
        (
          await postAgencySync(postReq({ backfillDays: 4 }), {
            params: Promise.resolve({ id: PROJECT_B1_ID }),
          })
        ).status
      ).toBe(403);
      expect(
        (
          await postAgencyAudit(postReq({ level: 'surface' }), {
            params: Promise.resolve({ id: PROJECT_B1_ID }),
          })
        ).status
      ).toBe(403);
      expect(
        (
          await postAgencyCompetitorGap(
            postReq({
              mode: 'keyword_intersection',
              competitorDomain: 'rival.com',
            }),
            { params: Promise.resolve({ id: PROJECT_B1_ID }) }
          )
        ).status
      ).toBe(403);
      expect(
        (
          await postAgencySerpCheck(postReq({}), {
            params: Promise.resolve({ id: PROJECT_B1_ID }),
          })
        ).status
      ).toBe(403);
      expect(
        (
          await getAgencyKeywordDiscovery(getReq(), {
            params: Promise.resolve({ id: PROJECT_B1_ID }),
          })
        ).status
      ).toBe(403);
      expect(
        (
          await postAgencyKeywordDiscovery(
            postReq({ action: 'expand', seedKeyword: 'dental implants' }),
            { params: Promise.resolve({ id: PROJECT_B1_ID }) }
          )
        ).status
      ).toBe(403);
      expect(
        (
          await getAgencyBacklinks(getReq(), {
            params: Promise.resolve({ id: PROJECT_B1_ID }),
          })
        ).status
      ).toBe(403);
      expect(
        (
          await postAgencyBacklinks(
            postReq({ action: 'free_domain_audit', targetDomain: 'rival.com' }),
            { params: Promise.resolve({ id: PROJECT_B1_ID }) }
          )
        ).status
      ).toBe(403);
      expect(
        (
          await getAgencyGeo(getReq(), {
            params: Promise.resolve({ id: PROJECT_B1_ID }),
          })
        ).status
      ).toBe(403);
      expect(
        (
          await postAgencyGeo(
            postReq({ action: 'add_monitor', promptText: 'best dentist' }),
            { params: Promise.resolve({ id: PROJECT_B1_ID }) }
          )
        ).status
      ).toBe(403);
      expect(
        (
          await getAgencyCwvLogs(getReq(), {
            params: Promise.resolve({ id: PROJECT_B1_ID }),
          })
        ).status
      ).toBe(403);
      expect(
        (
          await postAgencyCwvLogs(
            postReq({ action: 'run_bulk_cwv', strategy: 'mobile' }),
            { params: Promise.resolve({ id: PROJECT_B1_ID }) }
          )
        ).status
      ).toBe(403);
      expect(
        (
          await getAgencyGrowth(getReq(), {
            params: Promise.resolve({ id: PROJECT_B1_ID }),
          })
        ).status
      ).toBe(403);
      expect(
        (
          await postAgencyGrowth(
            postReq({ artifactType: 'schema_jsonld', targetTopic: 'implants' }),
            { params: Promise.resolve({ id: PROJECT_B1_ID }) }
          )
        ).status
      ).toBe(403);
      expect((await getAgencyNotifications(getReq())).status).toBe(403);
      expect((await getAdminOrgs(getReq())).status).toBe(403);
      expect(
        (
          await postAdminProject(
            postReq({
              organizationId: ORG_A_ID,
              name: 'Test',
              domain: 'https://test.com',
            })
          )
        ).status
      ).toBe(403);
    }
  });

  it('3. Authenticated agency_analyst requests to /api/admin/* return 403', async () => {
    mockAuthenticatedUser('agency_analyst');

    const getReq = new Request('http://localhost:3000/api/admin/organizations');
    const postReq = new Request('http://localhost:3000/api/admin/organizations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Org X', slug: 'org-x' }),
    });

    expect((await getAdminOrgs(getReq)).status).toBe(403);
    expect((await postAdminOrgs(postReq)).status).toBe(403);
    expect((await postAdminProject(postReq)).status).toBe(403);
    expect(
      (
        await putAgencyNotifications(
          new Request('http://localhost:3000/api/agency/notifications', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ customPortalDomain: 'tamper.example.com' }),
          })
        )
      ).status
    ).toBe(403);
  });

  it('4. Authenticated client_viewer requesting /api/portal/projects/[orgB_project_id] returns 404 when RLS yields 0 rows', async () => {
    mockAuthenticatedUser('client_viewer', ORG_A_ID);
    mockTenantQuery.mockResolvedValue([]);

    const res = await getPortalProjectById(
      new Request(`http://localhost:3000/api/portal/projects/${PROJECT_B1_ID}`),
      { params: Promise.resolve({ id: PROJECT_B1_ID }) }
    );

    expect(res.status).toBe(404);
    expect(mockTenantQuery).toHaveBeenCalledWith({
      orgId: ORG_A_ID,
      userId: 'user-client_viewer',
      role: 'client_viewer',
    });
  });

  it('5. AES-256-GCM encrypts/decrypts round-trip and fails cleanly on tampered auth tags', () => {
    const encrypted = encryptSecret('refresh-token-123');
    expect(decryptSecret(encrypted)).toBe('refresh-token-123');

    const tamperedTag = Buffer.from(encrypted.encryptionAuthTag, 'base64');
    tamperedTag[0] = (tamperedTag[0] ?? 0) ^ 0xff;
    expect(() =>
      decryptSecret({
        ...encrypted,
        encryptionAuthTag: tamperedTag.toString('base64'),
      })
    ).toThrow();
  });

  it('6. Org B project IDs return 404 on /api/portal/projects/[id]/health* and concurrent audits return 409', async () => {
    mockAuthenticatedUser('client_viewer', ORG_A_ID);
    mockTenantQuery.mockResolvedValue([]);

    const healthRes = await getPortalHealth(
      new Request(`http://localhost:3000/api/portal/projects/${PROJECT_B1_ID}/health`),
      { params: Promise.resolve({ id: PROJECT_B1_ID }) }
    );
    expect(healthRes.status).toBe(404);

    const issuesRes = await getPortalHealthIssues(
      new Request(`http://localhost:3000/api/portal/projects/${PROJECT_B1_ID}/health/issues`),
      { params: Promise.resolve({ id: PROJECT_B1_ID }) }
    );
    expect(issuesRes.status).toBe(404);

    // Agency analyst attempting concurrent audit when one is already running gets 409
    mockAuthenticatedUser('agency_analyst', ORG_A_ID);
    mockTenantQuery.mockResolvedValue([
      { id: '11111111-1111-4111-8111-111111111111', organizationId: ORG_A_ID },
    ]);
    mockAuditConflictLookup.mockResolvedValue([
      { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', status: 'running' },
    ]);

    const conflictRes = await postAgencyAudit(
      new Request(
        'http://localhost:3000/api/agency/projects/11111111-1111-4111-8111-111111111111/audits',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ level: 'surface' }),
        }
      ),
      {
        params: Promise.resolve({
          id: '11111111-1111-4111-8111-111111111111',
        }),
      }
    );
    expect(conflictRes.status).toBe(409);
    expect(mockEnqueueSiteAudit).not.toHaveBeenCalled();
  });

  it('7. Milestone 6 AI/briefs/reports block clients with 403, enforce published-only PDF downloads, block Org B & path traversal', async () => {
    const projectA1 = '11111111-1111-4111-8111-111111111111';
    const reportId = '66666666-6666-4666-8666-666666666666';

    for (const role of ['client_admin', 'client_viewer'] as const) {
      mockAuthenticatedUser(role, ORG_A_ID);

      expect(
        (
          await getAgencyBriefs(
            new Request(`http://localhost:3000/api/agency/projects/${projectA1}/briefs`),
            { params: Promise.resolve({ id: projectA1 }) }
          )
        ).status
      ).toBe(403);

      expect(
        (
          await postAgencyBriefs(
            new Request(`http://localhost:3000/api/agency/projects/${projectA1}/briefs`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ targetKeyword: 'seo audit' }),
            }),
            { params: Promise.resolve({ id: projectA1 }) }
          )
        ).status
      ).toBe(403);

      expect(
        (
          await postAgencyTechFixes(
            new Request(
              `http://localhost:3000/api/agency/projects/${projectA1}/ai/technical-fixes`,
              { method: 'POST' }
            ),
            { params: Promise.resolve({ id: projectA1 }) }
          )
        ).status
      ).toBe(403);

      expect(
        (
          await postAgencyGeoAudit(
            new Request(
              `http://localhost:3000/api/agency/projects/${projectA1}/ai/geo-audit`,
              { method: 'POST' }
            ),
            { params: Promise.resolve({ id: projectA1 }) }
          )
        ).status
      ).toBe(403);

      expect(
        (
          await getAgencyReports(
            new Request(`http://localhost:3000/api/agency/projects/${projectA1}/reports`),
            { params: Promise.resolve({ id: projectA1 }) }
          )
        ).status
      ).toBe(403);

      expect(
        (
          await postAgencyReports(
            new Request(`http://localhost:3000/api/agency/projects/${projectA1}/reports`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                periodStart: '2026-11-01',
                periodEnd: '2026-11-30',
              }),
            }),
            { params: Promise.resolve({ id: projectA1 }) }
          )
        ).status
      ).toBe(403);

      expect(
        (
          await patchAgencyReport(
            new Request(
              `http://localhost:3000/api/agency/projects/${projectA1}/reports/${reportId}`,
              {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ publishedToClient: true }),
              }
            ),
            { params: Promise.resolve({ id: projectA1, reportId }) }
          )
        ).status
      ).toBe(403);
    }

    // Portal published-only + Org B + Path-traversal checks
    const tmpReportsRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'seo-web-pdf-'));
    const outsideFile = path.join(os.tmpdir(), `outside-secret-${Date.now()}.pdf`);
    const validOrgDir = path.join(tmpReportsRoot, ORG_A_ID);
    await fs.mkdir(validOrgDir, { recursive: true });
    const validPdfPath = path.join(validOrgDir, `${reportId}.pdf`);
    await fs.writeFile(validPdfPath, Buffer.from('%PDF-1.4\n%valid-test\n'));
    await fs.writeFile(outsideFile, Buffer.from('%PDF-1.4\n%secret\n'));

    const prevStorageDir = process.env.REPORTS_STORAGE_DIR;
    process.env.REPORTS_STORAGE_DIR = tmpReportsRoot;

    try {
      mockAuthenticatedUser('client_viewer', ORG_A_ID);

      // 1) Draft report (publishedToClient = false) returns 404
      mockTenantQuery.mockResolvedValue([
        {
          id: reportId,
          title: 'Draft Report',
          publishedToClient: false,
          pdfStoragePath: validPdfPath,
        },
      ]);
      const draftRes = await getPortalReportDownload(
        new Request(`http://localhost:3000/api/portal/reports/${reportId}/download`),
        { params: Promise.resolve({ id: reportId }) }
      );
      expect(draftRes.status).toBe(404);

      // 2) Org B report ID returns 0 rows -> 404
      mockTenantQuery.mockResolvedValue([]);
      const orgBReportRes = await getPortalReportDownload(
        new Request(`http://localhost:3000/api/portal/reports/${PROJECT_B1_ID}/download`),
        { params: Promise.resolve({ id: PROJECT_B1_ID }) }
      );
      expect(orgBReportRes.status).toBe(404);

      const orgBPortalReports = await getPortalProjectReports(
        new Request(`http://localhost:3000/api/portal/projects/${PROJECT_B1_ID}/reports`),
        { params: Promise.resolve({ id: PROJECT_B1_ID }) }
      );
      expect(orgBPortalReports.status).toBe(404);

      // 3) Path traversal outside REPORTS_STORAGE_DIR returns 404 even if publishedToClient = true
      mockTenantQuery.mockResolvedValue([
        {
          id: reportId,
          title: 'Traversal Attempt',
          publishedToClient: true,
          pdfStoragePath: outsideFile,
        },
      ]);
      const traversalRes = await getPortalReportDownload(
        new Request(`http://localhost:3000/api/portal/reports/${reportId}/download`),
        { params: Promise.resolve({ id: reportId }) }
      );
      expect(traversalRes.status).toBe(404);

      // 4) Valid published report inside REPORTS_STORAGE_DIR streams 200 PDF
      mockTenantQuery.mockResolvedValue([
        {
          id: reportId,
          title: 'November SEO Report',
          publishedToClient: true,
          pdfStoragePath: validPdfPath,
        },
      ]);
      const okPdfRes = await getPortalReportDownload(
        new Request(`http://localhost:3000/api/portal/reports/${reportId}/download`),
        { params: Promise.resolve({ id: reportId }) }
      );
      expect(okPdfRes.status).toBe(200);
      expect(okPdfRes.headers.get('content-type')).toBe('application/pdf');
      const okBuf = Buffer.from(await okPdfRes.arrayBuffer());
      expect(okBuf.subarray(0, 7).toString('utf8')).toBe('%PDF-1.');
    } finally {
      if (prevStorageDir === undefined) {
        delete process.env.REPORTS_STORAGE_DIR;
      } else {
        process.env.REPORTS_STORAGE_DIR = prevStorageDir;
      }
      await fs.rm(tmpReportsRoot, { recursive: true, force: true });
      await fs.rm(outsideFile, { force: true });
    }
  });

  it('8. Shared Agency Integrations enforce 403 for clients on all endpoints & 403 for agency_analyst on super-admin mutations', async () => {
    const projectA1 = '11111111-1111-4111-8111-111111111111';
    const sharedId = '99999999-9999-4999-8999-999999999991';

    for (const role of ['client_admin', 'client_viewer'] as const) {
      mockAuthenticatedUser(role, ORG_A_ID);

      expect(
        (await getAgencyIntegrations(new Request('http://localhost:3000/api/agency/integrations'))).status
      ).toBe(403);
      expect(
        (await getAgencyGoogleConnect(new Request('http://localhost:3000/api/agency/integrations/google/agency-connect'))).status
      ).toBe(403);
      expect(
        (await getAgencyGoogleCallback(new Request('http://localhost:3000/api/agency/integrations/google/agency-callback?code=x&state=y'))).status
      ).toBe(403);
      expect(
        (
          await postAgencyServiceAccount(
            new Request('http://localhost:3000/api/agency/integrations/google/service-account', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ serviceAccountJson: '{}' }),
            })
          )
        ).status
      ).toBe(403);
      expect(
        (
          await postAgencyBingKey(
            new Request('http://localhost:3000/api/agency/integrations/bing', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ apiKey: '12345678' }),
            })
          )
        ).status
      ).toBe(403);
      expect(
        (
          await deleteAgencyIntegration(
            new Request(`http://localhost:3000/api/agency/integrations/${sharedId}`, { method: 'DELETE' }),
            { params: Promise.resolve({ id: sharedId }) }
          )
        ).status
      ).toBe(403);
      expect(
        (
          await getAgencyIntegrationProperties(
            new Request(`http://localhost:3000/api/agency/integrations/${sharedId}/properties`),
            { params: Promise.resolve({ id: sharedId }) }
          )
        ).status
      ).toBe(403);
      expect(
        (
          await patchProjectIntegrationsBinding(
            new Request(`http://localhost:3000/api/agency/projects/${projectA1}/integrations-binding`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ googleAgencyIntegrationId: sharedId }),
            }),
            { params: Promise.resolve({ id: projectA1 }) }
          )
        ).status
      ).toBe(403);
    }

    // agency_analyst can read sanitized integration metadata (never secrets), but receives 403 on mutations
    mockAuthenticatedUser('agency_analyst', ORG_A_ID);
    mockTenantQuery.mockResolvedValue([
      {
        id: sharedId,
        provider: 'google',
        authType: 'service_account',
        accountLabel: 'Agency Main Google',
        accountEmail: 'sa@agency.iam.gserviceaccount.com',
        scopes: [],
        status: 'connected',
        lastVerifiedAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ]);

    const listRes = await getAgencyIntegrations(
      new Request('http://localhost:3000/api/agency/integrations')
    );
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    expect(listBody.integrations).toHaveLength(1);
    expect(listBody.integrations[0]).not.toHaveProperty('encryptedSecret');
    expect(listBody.integrations[0]).not.toHaveProperty('encryptionIv');
    expect(listBody.integrations[0]).not.toHaveProperty('encryptionAuthTag');

    expect(
      (await getAgencyGoogleConnect(new Request('http://localhost:3000/api/agency/integrations/google/agency-connect'))).status
    ).toBe(403);
    expect(
      (await getAgencyGoogleCallback(new Request('http://localhost:3000/api/agency/integrations/google/agency-callback?code=x&state=y'))).status
    ).toBe(403);
    expect(
      (
        await postAgencyServiceAccount(
          new Request('http://localhost:3000/api/agency/integrations/google/service-account', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ serviceAccountJson: '{}' }),
          })
        )
      ).status
    ).toBe(403);
    expect(
      (
        await postAgencyBingKey(
          new Request('http://localhost:3000/api/agency/integrations/bing', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ apiKey: '12345678' }),
          })
        )
      ).status
    ).toBe(403);
    expect(
      (
        await deleteAgencyIntegration(
          new Request(`http://localhost:3000/api/agency/integrations/${sharedId}`, { method: 'DELETE' }),
          { params: Promise.resolve({ id: sharedId }) }
        )
      ).status
    ).toBe(403);
  });
});
