import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppRole } from '@seo/db/schema';

// Spec 15: Competitors + advanced Backlinks routes are agency-only, validated, and only
// ever ask for domains that belong to the project.

const session = { role: 'agency_analyst' as AppRole };
const batchSpy = vi.fn();
const lookupSpy = vi.fn();

vi.mock('@/lib/rbac', () => {
  class AuthError extends Error {
    constructor(public readonly status: number, message: string) {
      super(message);
    }
  }
  class BadRequestError extends Error {
    readonly status = 400;
  }
  const ctx = () => ({ user: { id: 'u1', name: 'U', email: 'u@x' }, orgId: 'org-1', role: session.role, organization: { monthlyApiBudgetCents: 500 } });
  return {
    AuthError,
    BadRequestError,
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

vi.mock('@seo/db', () => ({
  getAdminDb: () => ({}),
  withTenantContext: async () => ({ client: 'me.example', competitors: ['a.example', 'b.example'] }),
}));

const view = {
  project: { id: 'p', name: 'Me', domain: 'https://me.example', normalizedDomain: 'me.example', targetCountry: 'AU', targetLanguage: 'en' },
  competitors: [
    { id: 'c1', domain: 'a.example' },
    { id: 'c2', domain: 'b.example' },
  ],
};

vi.mock('@/lib/competitor-intel', () => ({
  MAX_GAP_COMPETITORS: 5,
  loadCompetitorIntel: async () => view,
}));

vi.mock('@/lib/backlink-intel', () => ({
  MAX_LINK_GAP_COMPETITORS: 10,
  PROFILE_KINDS: ['bl_summary', 'bl_history', 'bl_ref_live', 'bl_ref_lost', 'bl_new', 'bl_anchors', 'bl_pages'],
  loadBacklinkIntel: async () => ({ profile: {}, comparison: [], opportunities: { rows: [] } }),
}));

vi.mock('@/lib/intel-refresh', () => ({
  runIntelBatch: async (ctx: unknown, requests: unknown[]) => {
    batchSpy(ctx, requests);
    return { fresh: requests.length, cached: 0, costMicroUsd: 0, errors: [], stopped: false };
  },
}));

const PID = '11111111-1111-4111-8111-111111111111';
const ctxArg = { params: Promise.resolve({ id: PID }) };
const post = (body: unknown) =>
  new Request('http://localhost/x', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

const competitorRoute = await import('@/app/api/agency/projects/[id]/competitor-intel/route');
const backlinkRoute = await import('@/app/api/agency/projects/[id]/backlink-intel/route');

beforeEach(() => {
  session.role = 'agency_analyst';
  batchSpy.mockReset();
  lookupSpy.mockReset();
});

describe('competitor-intel route', () => {
  it('refuses client roles on GET and POST (hard $0 allowance)', async () => {
    for (const role of ['client_admin', 'client_viewer'] as AppRole[]) {
      session.role = role;
      expect((await competitorRoute.GET(new Request('http://localhost/x'), ctxArg)).status).toBe(403);
      expect((await competitorRoute.POST(post({ action: 'overview' }), ctxArg)).status).toBe(403);
    }
    expect(batchSpy).not.toHaveBeenCalled();
  });

  it('overview asks for you plus every competitor', async () => {
    const res = await competitorRoute.POST(post({ action: 'overview' }), ctxArg);
    expect(res.status).toBe(200);
    const [, requests] = batchSpy.mock.calls[0]!;
    expect(requests).toEqual([
      { kind: 'labs_overview', domain: 'me.example' },
      { kind: 'labs_overview', domain: 'a.example' },
      { kind: 'labs_overview', domain: 'b.example' },
    ]);
    expect(batchSpy.mock.calls[0]![0]).toMatchObject({ callerRole: 'agency_analyst', country: 'AU', language: 'en', forceRefresh: false });
  });

  it('keyword gap makes a shared + missing request per chosen competitor', async () => {
    await competitorRoute.POST(post({ action: 'gap', competitors: ['www.b.example'] }), ctxArg);
    expect(batchSpy.mock.calls[0]![1]).toEqual([
      { kind: 'labs_kw_shared', client: 'me.example', competitor: 'b.example' },
      { kind: 'labs_kw_missing', client: 'me.example', competitor: 'b.example' },
    ]);
  });

  it('refuses domains that are not this project or its competitors', async () => {
    expect((await competitorRoute.POST(post({ action: 'gap', competitors: ['stranger.example'] }), ctxArg)).status).toBe(400);
    expect((await competitorRoute.POST(post({ action: 'top_pages', domain: 'stranger.example' }), ctxArg)).status).toBe(400);
    expect((await competitorRoute.POST(post({ action: 'history', domain: 'a.example' }), ctxArg)).status).toBe(200);
    expect(batchSpy).toHaveBeenCalledTimes(1);
    expect(batchSpy.mock.calls[0]![1]).toEqual([{ kind: 'labs_history', domain: 'a.example' }]);
  });

  it('validates the body with Zod', async () => {
    expect((await competitorRoute.POST(post({ action: 'everything' }), ctxArg)).status).toBe(400);
    expect((await competitorRoute.POST(post({ action: 'gap', competitors: ['a', 'b', 'c', 'd', 'e', 'f'].map((x) => `${x}.example`) }), ctxArg)).status).toBe(400);
  });
});

describe('backlink-intel route', () => {
  it('refuses client roles', async () => {
    session.role = 'client_admin';
    expect((await backlinkRoute.POST(post({ action: 'profile' }), ctxArg)).status).toBe(403);
    expect((await backlinkRoute.GET(new Request('http://localhost/x'), ctxArg)).status).toBe(403);
  });

  it('profile loads the seven profile lookups for your domain only', async () => {
    const res = await backlinkRoute.POST(post({ action: 'profile' }), ctxArg);
    expect(res.status).toBe(200);
    const requests = batchSpy.mock.calls[0]![1] as Array<{ kind: string; domain: string }>;
    expect(requests).toHaveLength(7);
    expect(new Set(requests.map((r) => r.domain))).toEqual(new Set(['me.example']));
    expect(batchSpy.mock.calls[0]![0]).toMatchObject({ country: 'XX', language: '-' });
  });

  it('opportunities ask, per competitor, for sites that link to it and not to you', async () => {
    await backlinkRoute.POST(post({ action: 'opportunities' }), ctxArg);
    expect(batchSpy.mock.calls[0]![1]).toEqual([
      { kind: 'bl_gap', client: 'me.example', competitor: 'a.example' },
      { kind: 'bl_gap', client: 'me.example', competitor: 'b.example' },
    ]);
  });
});
