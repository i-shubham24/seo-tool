import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppRole } from '@seo/db/schema';
import { buildSecurityPlaybookDocx } from '@/lib/security-docx';

const sessionState: { authenticated: boolean; role: AppRole } = {
  authenticated: true,
  role: 'agency_super_admin',
};

vi.mock('@/lib/rbac', async () => {
  const actual = await vi.importActual<typeof import('@/lib/rbac')>('@/lib/rbac');
  return {
    ...actual,
    requireSuperAdmin: async () => {
      if (!sessionState.authenticated) {
        throw new actual.AuthError(401, 'Authentication required');
      }
      if (sessionState.role !== 'agency_super_admin') {
        throw new actual.AuthError(403, 'Forbidden: Super admin role required');
      }
      return {
        user: { id: 'u1', email: 'admin@assignx.in', name: 'Super Admin' },
        sessionId: 'sess-1',
        orgId: 'org-1',
        role: 'agency_super_admin' as AppRole,
        organization: {
          id: 'org-1',
          name: 'AssignXperts',
          slug: 'assignxperts',
          whiteLabelLogoUrl: null,
          primaryColor: '#4361EE',
          monthlyApiBudgetCents: 500,
        },
      };
    },
  };
});

vi.mock('@seo/db', async () => {
  const actual = await vi.importActual<typeof import('@seo/db')>('@seo/db');
  return {
    ...actual,
    withTenantContext: async () => {
      throw new Error('DB should not be reached on 401/403 RBAC checks');
    },
  };
});

const auditsRoute = await import('@/app/api/security/projects/[id]/audits/route');
const runRoute = await import('@/app/api/security/projects/[id]/audits/[runId]/route');
const repoRoute = await import('@/app/api/security/projects/[id]/repo/route');
const checklistRoute = await import('@/app/api/security/projects/[id]/checklist/route');
const remediateRoute = await import('@/app/api/security/projects/[id]/ai-remediate/route');
const publishRoute = await import('@/app/api/security/projects/[id]/publish/route');
const docxRoute = await import('@/app/api/security/projects/[id]/export-docx/route');
const evolveRoute = await import('@/app/api/security/evolve/route');

const PID = '11111111-1111-4111-8111-111111111111';
const RID = '22222222-2222-4222-8222-222222222222';
const pCtx = { params: Promise.resolve({ id: PID }) };
const rCtx = { params: Promise.resolve({ id: PID, runId: RID }) };

describe('Step 5 — Security APIs Super-Admin RBAC & Orange Playbook .docx', () => {
  beforeEach(() => {
    sessionState.authenticated = true;
    sessionState.role = 'agency_super_admin';
  });

  it('rejects unauthenticated (401) and non-super-admin roles (403) on ALL security endpoints before hitting DB', async () => {
    const calls: Array<() => Promise<Response>> = [
      () => auditsRoute.GET(new Request('http://localhost/audits'), pCtx),
      () =>
        auditsRoute.POST(
          new Request('http://localhost/audits', {
            method: 'POST',
            body: JSON.stringify({ scanType: 'live' }),
          }),
          pCtx
        ),
      () => runRoute.GET(new Request('http://localhost/run'), rCtx),
      () =>
        runRoute.PATCH(
          new Request('http://localhost/run', {
            method: 'PATCH',
            body: JSON.stringify({ issueId: RID, status: 'fixed' }),
          }),
          rCtx
        ),
      () => repoRoute.GET(new Request('http://localhost/repo'), pCtx),
      () =>
        repoRoute.PUT(
          new Request('http://localhost/repo', {
            method: 'PUT',
            body: JSON.stringify({ repoUrl: 'https://github.com/org/repo' }),
          }),
          pCtx
        ),
      () => checklistRoute.GET(new Request('http://localhost/checklist'), pCtx),
      () =>
        checklistRoute.PATCH(
          new Request('http://localhost/checklist', {
            method: 'PATCH',
            body: JSON.stringify({
              checklistScope: 'production_103',
              itemKey: 'prod-001',
              status: 'pass',
            }),
          }),
          pCtx
        ),
      () =>
        remediateRoute.POST(
          new Request('http://localhost/remediate', {
            method: 'POST',
            body: JSON.stringify({ action: 'triage' }),
          }),
          pCtx
        ),
      () =>
        publishRoute.POST(
          new Request('http://localhost/publish', {
            method: 'POST',
            body: JSON.stringify({ publishedToClient: true }),
          }),
          pCtx
        ),
      () => docxRoute.GET(new Request('http://localhost/docx'), pCtx),
      () => evolveRoute.GET(new Request('http://localhost/evolve')),
      () =>
        evolveRoute.POST(
          new Request('http://localhost/evolve', {
            method: 'POST',
            body: JSON.stringify({ action: 'run_skill_evals' }),
          })
        ),
    ];

    sessionState.authenticated = false;
    for (const fn of calls) {
      expect((await fn()).status).toBe(401);
    }

    sessionState.authenticated = true;
    for (const forbidden of [
      'agency_analyst',
      'client_admin',
      'client_viewer',
    ] as AppRole[]) {
      sessionState.role = forbidden;
      for (const fn of calls) {
        expect((await fn()).status).toBe(403);
      }
    }
  });

  it('builds valid Claude-orange Security Hardening Playbook .docx buffer', async () => {
    const buf = await buildSecurityPlaybookDocx({
      projectName: 'Aurex Truck Parts',
      domain: 'aurextruckparts.com.au',
      overallScore: 86,
      grade: 'A',
      issues: [
        {
          severity: 'high',
          category: 'headers_cookies',
          ruleId: 'missing-csp',
          cweId: 'CWE-693',
          owaspRef: 'A05:2021',
          urlOrFile: 'https://aurextruckparts.com.au/',
          title: 'Missing Content-Security-Policy header',
          evidenceMasked: 'content-security-policy: <absent>',
          recommendation: "Add default-src 'self'",
          aiFixJson: {
            rootCauseSummary: 'CSP absent',
            patchSnippet: "Content-Security-Policy: default-src 'self'",
          },
        },
      ],
      checklistItems: [
        {
          checklistScope: 'production_103',
          itemKey: 'prod-050',
          section: 'Security',
          title: 'XSS',
          status: 'warn',
          verificationMode: 'auto_live',
          evidenceSummary: 'CSP absent',
        },
      ],
      generatedAtIso: '2026-12-27T00:00:00.000Z',
    });

    // PK zip magic header for OOXML .docx
    expect(buf.byteLength).toBeGreaterThan(2000);
    expect(buf.subarray(0, 2).toString('utf8')).toBe('PK');
  });
});
