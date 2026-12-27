import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppRole } from '@seo/db/schema';
import {
  canAccessSecuritySuite,
  getSuiteSwitchTarget,
  isSuiteSwitchShortcut,
} from '@/lib/suite-switcher';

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

const statusRoute = await import('@/app/api/security/status/route');

describe('Step 1 — Security Suite Shortcut, RBAC & Gemini-Only Status', () => {
  beforeEach(() => {
    sessionState.authenticated = true;
    sessionState.role = 'agency_super_admin';
  });

  it('allows security suite shortcut strictly for agency_super_admin role', () => {
    expect(canAccessSecuritySuite('agency_super_admin')).toBe(true);
    expect(canAccessSecuritySuite('agency_analyst')).toBe(false);
    expect(canAccessSecuritySuite('client_admin')).toBe(false);
    expect(canAccessSecuritySuite('client_viewer')).toBe(false);
  });

  it('matches Ctrl+Shift+S outside editable controls and ignores typing inputs', () => {
    expect(
      isSuiteSwitchShortcut({
        ctrlKey: true,
        metaKey: false,
        shiftKey: true,
        altKey: false,
        key: 'S',
        targetTagName: 'DIV',
      })
    ).toBe(true);

    expect(
      isSuiteSwitchShortcut({
        ctrlKey: true,
        metaKey: false,
        shiftKey: true,
        altKey: false,
        key: 's',
        targetTagName: 'INPUT',
      })
    ).toBe(false);

    expect(
      isSuiteSwitchShortcut({
        ctrlKey: true,
        metaKey: false,
        shiftKey: true,
        altKey: false,
        key: 's',
        targetTagName: 'TEXTAREA',
      })
    ).toBe(false);

    expect(
      isSuiteSwitchShortcut({
        ctrlKey: true,
        metaKey: false,
        shiftKey: true,
        altKey: false,
        key: 's',
        targetTagName: 'DIV',
        targetIsContentEditable: true,
      })
    ).toBe(false);

    expect(
      isSuiteSwitchShortcut({
        ctrlKey: false,
        metaKey: true,
        shiftKey: true,
        altKey: false,
        key: 'S',
      })
    ).toBe(false);
  });

  it('preserves active project ID when toggling between SEO and Security suites', () => {
    expect(
      getSuiteSwitchTarget('/agency/projects/proj-123/health', 'seo')
    ).toBe('/security?project=proj-123');
    expect(getSuiteSwitchTarget('/agency', 'seo')).toBe('/security');
    expect(getSuiteSwitchTarget('/security', 'security', 'proj-123')).toBe(
      '/agency/projects/proj-123'
    );
    expect(getSuiteSwitchTarget('/security', 'security', null)).toBe('/agency');
  });

  it('enforces server-side super-admin RBAC on GET /api/security/status (401 & 403)', async () => {
    sessionState.authenticated = false;
    const unauthRes = await statusRoute.GET(
      new Request('http://localhost/api/security/status')
    );
    expect(unauthRes.status).toBe(401);

    sessionState.authenticated = true;
    for (const forbiddenRole of [
      'agency_analyst',
      'client_admin',
      'client_viewer',
    ] as AppRole[]) {
      sessionState.role = forbiddenRole;
      const res = await statusRoute.GET(
        new Request('http://localhost/api/security/status')
      );
      expect(res.status).toBe(403);
    }

    sessionState.role = 'agency_super_admin';
    const okRes = await statusRoute.GET(
      new Request('http://localhost/api/security/status')
    );
    expect(okRes.status).toBe(200);
    const body = (await okRes.json()) as {
      ok: boolean;
      suite: string;
      aiPolicy: string;
      anthropicBlocked: boolean;
    };
    expect(body.ok).toBe(true);
    expect(body.suite).toBe('security');
    expect(body.aiPolicy).toBe('gemini-only');
    expect(body.anthropicBlocked).toBe(true);
  });
});
