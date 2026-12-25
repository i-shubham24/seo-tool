import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppRole } from '@seo/db/schema';

// Spec 14: the client portal shows only the latest publication; publishing is agency-only.

const session = { role: 'client_viewer' as AppRole };
const publication = { current: null as null | Record<string, unknown> };
const publishSpy = vi.fn();
const liveLoaderSpy = vi.fn();

vi.mock('@/lib/rbac', () => {
  class AuthError extends Error {
    constructor(public readonly status: number, message: string) {
      super(message);
    }
  }
  const ctx = () => ({ user: { id: 'u1', name: 'U', email: 'u@x' }, orgId: 'org-1', role: session.role, organization: {} });
  return {
    AuthError,
    getTenantDb: async () => ({ ctx: ctx(), run: vi.fn() }),
    requireAgencyRole: async () => {
      if (session.role !== 'agency_super_admin' && session.role !== 'agency_analyst') throw new AuthError(403, 'Forbidden');
      return ctx();
    },
    handleApiError: (err: unknown) => {
      const status = (err as { status?: number }).status ?? ((err as Error).name === 'ZodError' ? 400 : 500);
      return new Response(JSON.stringify({ error: (err as Error).message }), { status });
    },
  };
});

const tooSoon = { current: false };

vi.mock('@/lib/client-publication', async () => {
  const { AuthError } = await import('@/lib/rbac');
  class PublishTooSoonError extends Error {
    readonly status = 409;
  }
  return {
    PublishTooSoonError,
    requirePublication: async () => {
      if (!publication.current) throw new AuthError(404, 'Not published yet');
      return publication.current;
    },
    getLatestPublication: async () => publication.current,
    publishToClient: async (...args: unknown[]) => {
      if (tooSoon.current) throw new PublishTooSoonError('published moments ago');
      publishSpy(...args);
      return { publishedAt: '2026-12-24T10:00:00.000Z', sections: ['overview'] };
    },
    getPublicationStatus: async () => ({ latest: null, available: {}, hasUnpublishedChanges: true }),
    loadPublishedPageCheck: async () => [{ id: 'r1', url: 'https://a.example/' }],
  };
});

vi.mock('@/lib/site-health', () => ({
  loadSiteHealthIssues: async (...args: unknown[]) => {
    liveLoaderSpy(...args);
    return { auditRunId: (args[2] as { auditRunId: string }).auditRunId, total: 0, page: 1, pageSize: 25, categories: [], issues: [] };
  },
  loadSiteHealthFixes: async (...args: unknown[]) => {
    liveLoaderSpy(...args);
    return { auditRunId: (args[2] as { auditRunId?: string } | undefined)?.auditRunId ?? null, fixes: [] };
  },
}));
vi.mock('@/lib/report-storage', () => ({ getReportsStorageDir: () => '/data/reports' }));

const PID = '11111111-1111-4111-8111-111111111111';
const BATCH = '33333333-3333-4333-8333-333333333333';
const RUN = '44444444-4444-4444-8444-444444444444';
const ctxArg = { params: Promise.resolve({ id: PID }) };
const get = (q = '') => new Request(`http://localhost/x${q}`);

const overviewRoute = await import('@/app/api/portal/projects/[id]/overview/route');
const healthRoute = await import('@/app/api/portal/projects/[id]/health/route');
const insightsRoute = await import('@/app/api/portal/projects/[id]/insights/route');
const issuesRoute = await import('@/app/api/portal/projects/[id]/health/issues/route');
const fixesRoute = await import('@/app/api/portal/projects/[id]/health/fixes/route');
const pageCheckRoute = await import('@/app/api/portal/projects/[id]/page-check/route');
const shotRoute = await import('@/app/api/portal/projects/[id]/page-check/screenshot/route');
const publishRoute = await import('@/app/api/agency/projects/[id]/publish/route');
const agencyIssuesRoute = await import('@/app/api/agency/projects/[id]/health/issues/route');
const agencyFixesRoute = await import('@/app/api/agency/projects/[id]/health/fixes/route');

function published(extra: Record<string, unknown> = {}) {
  publication.current = {
    id: 'pub1',
    projectId: PID,
    publishedAt: '2026-12-24T10:00:00.000Z',
    auditRunId: RUN,
    pageCheckBatchId: BATCH,
    sections: ['overview', 'audit', 'pageCheck'],
    snapshot: { overview: { frozen: 'overview' }, healthSummary: { frozen: 'health' }, insights: [{ id: 'i1' }] },
    ...extra,
  };
}

beforeEach(() => {
  session.role = 'client_viewer';
  publication.current = null;
  publishSpy.mockReset();
  liveLoaderSpy.mockReset();
  tooSoon.current = false;
});

describe('client portal before anything is published', () => {
  it('returns 404 "Not published yet" for every data route', async () => {
    for (const route of [overviewRoute, healthRoute, insightsRoute, issuesRoute, fixesRoute, pageCheckRoute]) {
      const res = await route.GET(get(), ctxArg);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: 'Not published yet' });
    }
    expect(liveLoaderSpy).not.toHaveBeenCalled();
  });
});

describe('client portal after publishing', () => {
  it('serves the frozen snapshot, not live data', async () => {
    published();
    expect(await (await overviewRoute.GET(get(), ctxArg)).json()).toEqual({ frozen: 'overview' });
    expect(await (await healthRoute.GET(get(), ctxArg)).json()).toEqual({ frozen: 'health' });
    expect(await (await insightsRoute.GET(get(), ctxArg)).json()).toEqual({ insights: [{ id: 'i1' }] });
  });

  it('pins issues and fixes to the published audit run, ignoring a run id the caller sends', async () => {
    published();
    const other = '55555555-5555-4555-8555-555555555555';
    const issues = await (await issuesRoute.GET(get(`?auditRunId=${other}&page=1`), ctxArg)).json();
    expect(issues.auditRunId).toBe(RUN);
    expect(liveLoaderSpy.mock.calls[0]![3]).toEqual({ asClient: true });
    const fixes = await (await fixesRoute.GET(get(), ctxArg)).json();
    expect(fixes.auditRunId).toBe(RUN);
  });

  it('returns an empty issue list when the publication has no audit', async () => {
    published({ auditRunId: null });
    const issues = await (await issuesRoute.GET(get(), ctxArg)).json();
    expect(issues).toMatchObject({ auditRunId: null, total: 0, issues: [] });
    expect(liveLoaderSpy).not.toHaveBeenCalled();
  });

  it('serves the published Page check and refuses screenshots from other batches', async () => {
    published();
    const pc = await (await pageCheckRoute.GET(get(), ctxArg)).json();
    expect(pc).toMatchObject({ running: false, pages: [{ id: 'r1' }] });
    const otherBatch = `inspections/${PID}/66666666-6666-4666-8666-666666666666/0-mobile.jpg`;
    expect((await shotRoute.GET(get(`?file=${encodeURIComponent(otherBatch)}`), ctxArg)).status).toBe(404);
    expect((await shotRoute.GET(get('?file=../../etc/passwd'), ctxArg)).status).toBe(400);
  });
});

describe('publish route', () => {
  it('refuses client roles', async () => {
    for (const role of ['client_admin', 'client_viewer'] as AppRole[]) {
      session.role = role;
      const res = await publishRoute.POST(
        new Request('http://localhost/x', { method: 'POST', body: JSON.stringify({ confirm: true }) }),
        ctxArg
      );
      expect(res.status).toBe(403);
      expect((await publishRoute.GET(get(), ctxArg)).status).toBe(403);
    }
    expect(publishSpy).not.toHaveBeenCalled();
  });

  it('needs an explicit confirm and then publishes for agency roles', async () => {
    session.role = 'agency_analyst';
    const bad = await publishRoute.POST(new Request('http://localhost/x', { method: 'POST', body: '{}' }), ctxArg);
    expect(bad.status).toBe(400);
    expect(publishSpy).not.toHaveBeenCalled();
    const ok = await publishRoute.POST(
      new Request('http://localhost/x', { method: 'POST', body: JSON.stringify({ confirm: true }) }),
      ctxArg
    );
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ published: true, sections: ['overview'] });
    expect(publishSpy).toHaveBeenCalledTimes(1);
  });

  it('answers 409 when pressed again within the cooldown', async () => {
    session.role = 'agency_super_admin';
    tooSoon.current = true;
    const res = await publishRoute.POST(
      new Request('http://localhost/x', { method: 'POST', body: JSON.stringify({ confirm: true }) }),
      ctxArg
    );
    expect(res.status).toBe(409);
  });
});

describe('agency live Site Health routes', () => {
  it('serve live results to agency staff even with no publication', async () => {
    session.role = 'agency_analyst';
    const issues = await agencyIssuesRoute.GET(get(`?auditRunId=${RUN}&page=1`), ctxArg);
    expect(issues.status).toBe(200);
    expect((await issues.json()).auditRunId).toBe(RUN);
    expect((await agencyFixesRoute.GET(get(), ctxArg)).status).toBe(200);
  });

  it('refuse client roles', async () => {
    session.role = 'client_admin';
    expect((await agencyIssuesRoute.GET(get(), ctxArg)).status).toBe(403);
    expect((await agencyFixesRoute.GET(get(), ctxArg)).status).toBe(403);
    expect(liveLoaderSpy).not.toHaveBeenCalled();
  });
});
