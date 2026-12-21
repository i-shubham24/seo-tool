import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppRole } from '@seo/db/schema';
import { evaluatePublishGate, isUrlOnProjectDomain, canManageCmsCredentials } from '@/lib/cms-policy';

// ---- Route-level mocks: only the session role varies; DB must never be reached on 403s ----
const sessionRole = { current: 'agency_super_admin' as AppRole };
const dbTouched = vi.fn();

vi.mock('@/lib/rbac', () => {
  class AuthError extends Error {
    constructor(public readonly status: number, message: string) {
      super(message);
    }
  }
  class BadRequestError extends Error {
    readonly status = 400;
  }
  return {
    AuthError,
    BadRequestError,
    requireSession: async () => ({
      user: { id: 'u1', name: 'U', email: 'u@x' },
      orgId: 'org-1',
      role: sessionRole.current,
    }),
    handleApiError: (err: unknown) => {
      const status = (err as { status?: number }).status ?? 500;
      return new Response(JSON.stringify({ error: (err as Error).message }), { status });
    },
  };
});

vi.mock('@seo/db', () => ({
  withTenantContext: async () => {
    dbTouched();
    throw new Error('DB should not be reached in this test');
  },
}));

vi.mock('@seo/providers', async () => {
  const { z } = await import('zod');
  return {
    assertShopifyAdminUrl: (u: string) => u,
    CmsPublishError: class extends Error {},
    validateHttpTargetUrl: async (u: string) => u,
    verifyCmsConnection: vi.fn(),
    publishToCms: vi.fn(),
    WordPressCredentialsSchema: z.object({ username: z.string(), applicationPassword: z.string() }),
    ShopifyCredentialsSchema: z.object({ accessToken: z.string() }),
    PublishPayloadSchema: z.object({ targetUrl: z.string().url(), seoTitle: z.string().optional() }),
  };
});

const cmsRoute = await import('@/app/api/agency/projects/[id]/cms/route');
const publishRoute = await import('@/app/api/agency/projects/[id]/tasks/[taskId]/publish/route');

const PID = '11111111-1111-4111-8111-111111111111';
const TID = '22222222-2222-4222-8222-222222222222';
const projectCtx = { params: Promise.resolve({ id: PID }) };
const taskCtx = { params: Promise.resolve({ id: PID, taskId: TID }) };

function jsonReq(method: string, body?: unknown) {
  return new Request('http://localhost/x', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const wpBody = {
  cmsType: 'wordpress',
  siteUrl: 'https://example.com',
  seoPlugin: 'yoast',
  credentials: { username: 'a', applicationPassword: 'abcd efgh ijkl mnop' },
};

beforeEach(() => {
  dbTouched.mockClear();
});

describe('M10 credential writes are super-admin only', () => {
  for (const role of ['agency_analyst', 'client_admin', 'client_viewer'] as AppRole[]) {
    it(`PUT /cms returns 403 for ${role}`, async () => {
      sessionRole.current = role;
      const res = await cmsRoute.PUT(jsonReq('PUT', wpBody), projectCtx);
      expect(res.status).toBe(403);
      expect(dbTouched).not.toHaveBeenCalled();
    });
    it(`DELETE /cms returns 403 for ${role}`, async () => {
      sessionRole.current = role;
      const res = await cmsRoute.DELETE(jsonReq('DELETE'), projectCtx);
      expect(res.status).toBe(403);
      expect(dbTouched).not.toHaveBeenCalled();
    });
  }
});

describe('M10 client roles cannot see connections or publish', () => {
  for (const role of ['client_admin', 'client_viewer'] as AppRole[]) {
    it(`GET /cms returns 403 for ${role}`, async () => {
      sessionRole.current = role;
      expect((await cmsRoute.GET(jsonReq('GET'), projectCtx)).status).toBe(403);
    });
    it(`POST publish returns 403 for ${role}`, async () => {
      sessionRole.current = role;
      const res = await publishRoute.POST(jsonReq('POST', { dryRun: false }), taskCtx);
      expect(res.status).toBe(403);
      expect(dbTouched).not.toHaveBeenCalled();
    });
    it(`PUT publish payload returns 403 for ${role}`, async () => {
      sessionRole.current = role;
      const res = await publishRoute.PUT(
        jsonReq('PUT', { targetUrl: 'https://example.com/a', seoTitle: 'T' }),
        taskCtx
      );
      expect(res.status).toBe(403);
    });
  }
});

describe('M10 publish approval gate', () => {
  it('allows staff to publish after client_admin approval', () => {
    for (const role of ['agency_analyst', 'agency_super_admin'] as AppRole[]) {
      expect(
        evaluatePublishGate({ role, approvalStatus: 'approved', approverRole: 'client_admin', confirmOverride: false })
      ).toEqual({ allowed: true, basis: 'client_approved' });
    }
  });

  it('does not count approval recorded by agency staff', () => {
    const r = evaluatePublishGate({
      role: 'agency_analyst',
      approvalStatus: 'approved',
      approverRole: 'agency_analyst',
      confirmOverride: false,
    });
    expect(r).toMatchObject({ allowed: false, status: 403 });
  });

  it('analysts can never override', () => {
    const r = evaluatePublishGate({
      role: 'agency_analyst',
      approvalStatus: 'pending',
      approverRole: null,
      confirmOverride: true,
    });
    expect(r).toMatchObject({ allowed: false, status: 403 });
  });

  it('super admin needs an explicit override without client approval', () => {
    expect(
      evaluatePublishGate({ role: 'agency_super_admin', approvalStatus: 'pending', approverRole: null, confirmOverride: false })
    ).toMatchObject({ allowed: false, status: 409 });
    expect(
      evaluatePublishGate({ role: 'agency_super_admin', approvalStatus: 'changes_requested', approverRole: 'client_admin', confirmOverride: true })
    ).toEqual({ allowed: true, basis: 'super_admin_override' });
  });

  it('client roles are always refused', () => {
    for (const role of ['client_admin', 'client_viewer'] as AppRole[]) {
      expect(
        evaluatePublishGate({ role, approvalStatus: 'approved', approverRole: 'client_admin', confirmOverride: true })
      ).toMatchObject({ allowed: false, status: 403 });
    }
  });

  it('only super admins manage credentials', () => {
    expect(canManageCmsCredentials('agency_super_admin')).toBe(true);
    expect(canManageCmsCredentials('agency_analyst')).toBe(false);
  });

  it('target URLs must stay on the project domain', () => {
    expect(isUrlOnProjectDomain('https://www.aurextruckparts.com.au/products/x', 'aurextruckparts.com.au')).toBe(true);
    expect(isUrlOnProjectDomain('https://shop.aurextruckparts.com.au/', 'aurextruckparts.com.au')).toBe(true);
    expect(isUrlOnProjectDomain('https://aurextruckparts.com.au.evil.com/', 'aurextruckparts.com.au')).toBe(false);
    expect(isUrlOnProjectDomain('not a url', 'aurextruckparts.com.au')).toBe(false);
  });
});
