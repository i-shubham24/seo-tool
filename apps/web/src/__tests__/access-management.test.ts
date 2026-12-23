import { beforeEach, describe, expect, it, vi } from 'vitest';
import { APIError } from 'better-auth/api';
import type { Database } from '@seo/db';
import { account, member, projectMemberAccess, user } from '@seo/db/schema';
import type { AppRole } from '@seo/db/schema';

// ---- Mocks: session role varies; the DB must never be reached on 403s ----
const sessionRole = { current: 'agency_super_admin' as AppRole };
const dbTouched = vi.fn();
const changePassword = vi.fn();

vi.mock('@/lib/rbac', () => {
  class AuthError extends Error {
    constructor(public readonly status: number, message: string) {
      super(message);
    }
  }
  class BadRequestError extends Error {
    readonly status = 400;
  }
  const requireSession = async () => ({
    user: { id: 'u1', name: 'U', email: 'u@x' },
    orgId: 'org-1',
    role: sessionRole.current,
  });
  return {
    AuthError,
    BadRequestError,
    requireSession,
    requireSuperAdmin: async () => {
      const s = await requireSession();
      if (s.role !== 'agency_super_admin') throw new AuthError(403, 'Forbidden: Super admin role required');
      return s;
    },
    getTenantDb: async () => ({
      run: async () => {
        dbTouched();
        return {};
      },
    }),
    handleApiError: (err: unknown) => {
      const status = (err as { status?: number }).status ?? ((err as Error).name === 'ZodError' ? 400 : 500);
      return new Response(JSON.stringify({ error: (err as Error).message }), { status });
    },
  };
});

vi.mock('better-auth/crypto', () => ({ hashPassword: async (p: string) => `scrypt:${p.length}` }));
vi.mock('@/lib/auth', () => ({ auth: { api: { changePassword: (...a: unknown[]) => changePassword(...a) } } }));

const usersRoute = await import('@/app/api/admin/users/route');
const passwordRoute = await import('@/app/api/account/password/route');
const { createClientLogin, removeClientLogin, resetClientPassword } = await import('@/lib/user-admin');
const { createClientLoginSchema } = await import('@/lib/schemas');

const ORG = 'org-1';
const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';

function jsonReq(method: string, body?: unknown) {
  return new Request('http://localhost/x', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** Chainable fake transaction: selects resolve from a queue, writes are recorded. */
function fakeTx(selectResults: unknown[][]) {
  const queue = [...selectResults];
  const inserts: Array<{ table: unknown; values: unknown }> = [];
  const deletes: unknown[] = [];
  const updates: Array<{ table: unknown; set: unknown }> = [];
  const chain = () => {
    const c: Record<string, unknown> = {};
    for (const k of ['from', 'where', 'innerJoin', 'orderBy', 'groupBy']) c[k] = () => c;
    c.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
      Promise.resolve(queue.shift() ?? []).then(res, rej);
    return c;
  };
  const tx = {
    select: () => chain(),
    insert: (table: unknown) => ({
      values: async (values: unknown) => {
        inserts.push({ table, values });
      },
    }),
    delete: (table: unknown) => ({
      where: async () => {
        deletes.push(table);
      },
    }),
    update: (table: unknown) => ({
      set: (set: unknown) => ({
        where: () => ({
          returning: async () => {
            updates.push({ table, set });
            return [{ id: 'acc-1' }];
          },
        }),
      }),
    }),
  };
  return { tx: tx as unknown as Database, inserts, deletes, updates };
}

beforeEach(() => {
  dbTouched.mockClear();
  changePassword.mockReset();
  sessionRole.current = 'agency_super_admin';
});

describe('client login routes: server-side RBAC', () => {
  it.each(['agency_analyst', 'client_admin', 'client_viewer'] as AppRole[])(
    'rejects %s with 403 on every method without touching the DB',
    async (role) => {
      sessionRole.current = role;
      const valid = { organizationId: ORG, name: 'Sam', email: 'sam@client.com', password: 'longenough', role: 'client_admin' };
      const responses = await Promise.all([
        usersRoute.GET(jsonReq('GET')),
        usersRoute.POST(jsonReq('POST', valid)),
        usersRoute.PATCH(jsonReq('PATCH', { action: 'reset_password', organizationId: ORG, userId: 'x', password: 'longenough' })),
        usersRoute.DELETE(jsonReq('DELETE', { organizationId: ORG, userId: 'x' })),
      ]);
      expect(responses.map((r) => r.status)).toEqual([403, 403, 403, 403]);
      expect(dbTouched).not.toHaveBeenCalled();
    }
  );

  it('rejects a short password before reaching the DB', async () => {
    const res = await usersRoute.POST(
      jsonReq('POST', { organizationId: ORG, name: 'Sam', email: 'sam@client.com', password: 'short', role: 'client_admin' })
    );
    expect(res.status).toBe(400);
    expect(dbTouched).not.toHaveBeenCalled();
  });
});

describe('client login validation', () => {
  it('requires projects for viewers, lowercases email and enforces 8+ characters', () => {
    const base = { organizationId: ORG, name: 'Sam', email: ' Sam@Client.COM ', password: 'longenough' };
    expect(createClientLoginSchema.safeParse({ ...base, role: 'client_viewer' }).success).toBe(false);
    const ok = createClientLoginSchema.parse({ ...base, role: 'client_viewer', projectIds: [P1] });
    expect(ok.email).toBe('sam@client.com');
    expect(createClientLoginSchema.safeParse({ ...base, password: '1234567', role: 'client_admin' }).success).toBe(false);
  });
});

describe('client login management', () => {
  it('creates a viewer with a hashed password, membership and only the chosen projects', async () => {
    const { tx, inserts } = fakeTx([[{ id: ORG }], [], [{ id: P1 }, { id: P2 }]]);
    const { userId } = await createClientLogin(tx, {
      organizationId: ORG,
      name: 'Sam',
      email: 'sam@client.com',
      password: 'plain-text-secret',
      role: 'client_viewer',
      projectIds: [P1, P2, P1],
    });
    const byTable = (t: unknown) => inserts.filter((i) => i.table === t).map((i) => i.values);
    expect(byTable(user)[0]).toMatchObject({ id: userId, email: 'sam@client.com', emailVerified: true });
    const acc = byTable(account)[0] as { providerId: string; password: string; accountId: string };
    expect(acc).toMatchObject({ providerId: 'credential', accountId: userId });
    expect(acc.password).not.toContain('plain-text-secret');
    expect(byTable(member)[0]).toMatchObject({ organizationId: ORG, role: 'client_viewer' });
    expect((byTable(projectMemberAccess)[0] as unknown[]).length).toBe(2);
  });

  it('gives client admins org-wide access without project rows', async () => {
    const { tx, inserts } = fakeTx([[{ id: ORG }], []]);
    await createClientLogin(tx, {
      organizationId: ORG,
      name: 'Owner',
      email: 'owner@client.com',
      password: 'longenough',
      role: 'client_admin',
      projectIds: [P1],
    });
    expect(inserts.some((i) => i.table === projectMemberAccess)).toBe(false);
  });

  it('refuses a duplicate email and projects from another client', async () => {
    await expect(
      createClientLogin(fakeTx([[{ id: ORG }], [{ id: 'existing' }]]).tx, {
        organizationId: ORG, name: 'Sam', email: 'sam@client.com', password: 'longenough', role: 'client_admin', projectIds: [],
      })
    ).rejects.toThrow('already exists');
    await expect(
      createClientLogin(fakeTx([[{ id: ORG }], [], [{ id: P1 }]]).tx, {
        organizationId: ORG, name: 'Sam', email: 'sam@client.com', password: 'longenough', role: 'client_viewer', projectIds: [P1, P2],
      })
    ).rejects.toThrow('do not belong');
  });

  it('never resets or removes agency accounts', async () => {
    const agency = [[{ id: 'm1', role: 'agency_super_admin' }]];
    await expect(resetClientPassword(fakeTx(agency).tx, { organizationId: ORG, userId: 'u1', password: 'longenough' })).rejects.toThrow('not found');
    await expect(removeClientLogin(fakeTx(agency).tx, { organizationId: ORG, userId: 'u1' })).rejects.toThrow('not found');
  });

  it('resets a client password and signs that login out', async () => {
    const { tx, updates, deletes } = fakeTx([[{ id: 'm1', role: 'client_viewer' }]]);
    await resetClientPassword(tx, { organizationId: ORG, userId: 'c1', password: 'new-password' });
    expect(updates[0]?.table).toBe(account);
    expect(deletes.length).toBe(1);
  });
});

describe('own password change', () => {
  it('reports a wrong current password clearly and passes the sign-out choice', async () => {
    changePassword.mockRejectedValueOnce(new APIError('BAD_REQUEST', { message: 'Invalid password' }));
    const bad = await passwordRoute.POST(jsonReq('POST', { currentPassword: 'wrong', newPassword: 'longenough' }));
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toBe('The current password is incorrect');

    changePassword.mockResolvedValueOnce({});
    const ok = await passwordRoute.POST(
      jsonReq('POST', { currentPassword: 'right', newPassword: 'longenough', signOutOthers: true })
    );
    expect(ok.status).toBe(200);
    expect(changePassword.mock.calls.at(-1)?.[0]).toMatchObject({ body: { revokeOtherSessions: true } });
  });
});
