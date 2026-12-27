import { describe, expect, it, vi } from 'vitest';
import {
  auditDependenciesWithOsv,
  extractDependenciesFromLockfiles,
  scanCodeFileEntries,
} from '../security/index.js';

describe('Step 4 — Codebase Static Scanner & OSV.dev CVE Audit', () => {
  it('parses package-lock.json, pnpm-lock.yaml, and requirements.txt cleanly', () => {
    const deps = extractDependenciesFromLockfiles([
      {
        path: 'pnpm-lock.yaml',
        content: [
          'packages:',
          "  '/lodash@4.17.20':",
          '    resolution: {integrity: sha512-x}',
          '  express@4.18.2:',
          '    resolution: {integrity: sha512-y}',
        ].join('\n'),
      },
      {
        path: 'requirements.txt',
        content: 'django==3.2.1\nrequests==2.31.0',
      },
    ]);

    expect(deps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ ecosystem: 'npm', name: 'lodash', version: '4.17.20' }),
        expect.objectContaining({ ecosystem: 'npm', name: 'express', version: '4.18.2' }),
        expect.objectContaining({ ecosystem: 'PyPI', name: 'django', version: '3.2.1' }),
      ])
    );
  });

  it('detects CVEs returned by OSV.dev batch endpoint', async () => {
    const fakeFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          results: [
            {
              vulns: [
                {
                  id: 'GHSA-jf85-cpcp-j695',
                  aliases: ['CVE-2020-8203'],
                  summary: 'Prototype Pollution in lodash',
                  database_specific: { severity: 'HIGH' },
                },
              ],
            },
          ],
        }),
        { status: 200 }
      )
    ) as unknown as typeof fetch;

    const osv = await auditDependenciesWithOsv(
      [{ ecosystem: 'npm', name: 'lodash', version: '4.17.20', sourceFile: 'pnpm-lock.yaml' }],
      { fetchFn: fakeFetch }
    );
    expect(osv.vulnerablePackagesCount).toBe(1);
    expect(osv.findings[0]?.ruleId).toBe('osv-vulnerable-dependency');
    expect(osv.findings[0]?.severity).toBe('high');
    expect(osv.findings[0]?.evidenceMasked).toContain('CVE-2020-8203');
  });

  it('catches SQLi, XSS, SSRF, missing BOLA auth, missing webhook HMAC, missing RLS, weak hashes, log leaks, N+1, and AI prompt injection', async () => {
    const scan = await scanCodeFileEntries(
      [
        {
          path: '.env.production',
          content: 'DATABASE_URL=postgres://admin:SuperSecretPass99@db.prod:5432/app\n',
        },
        {
          path: 'drizzle/0009_orders.sql',
          content:
            'CREATE TABLE tenant_orders (id uuid PRIMARY KEY, organization_id text NOT NULL, created_at TIMESTAMP);',
        },
        {
          path: 'apps/web/src/app/api/orders/[id]/route.ts',
          content: `
            import crypto from 'node:crypto';
            export async function POST(req: Request) {
              const body = await req.json();
              const hash = crypto.createHash('md5').update(body.password).digest('hex');
              console.log('debug secret:', req.headers);
              const q = sql.raw(\`SELECT * FROM orders WHERE id = \${body.id}\`);
              await fetch(body.callbackUrl);
              for (const item of body.items) {
                await db.select().from(orders);
              }
              return Response.json({ q, hash });
            }
          `,
        },
        {
          path: 'apps/web/src/app/api/webhooks/stripe/route.ts',
          content: `export async function POST(req: Request) { return Response.json({ ok: true }); }`,
        },
        {
          path: 'apps/web/src/components/BadHtml.tsx',
          content: `export function Bad({ html }: { html: string }) { return <div dangerouslySetInnerHTML={{ __html: html }} />; }`,
        },
        {
          path: 'packages/ai/src/unsafe.ts',
          content: `export async function ask(req: { query: string }) { return generateText({ system: \`Help user with \${req.query}\`, prompt: 'go' }); }`,
        },
      ],
      { skipOsv: true }
    );

    const ruleIds = new Set(scan.findings.map((f) => f.ruleId));
    expect(ruleIds.has('committed-env-file')).toBe(true);
    expect(ruleIds.has('sql-missing-rls')).toBe(true);
    expect(ruleIds.has('sql-naive-timestamp')).toBe(true);
    expect(ruleIds.has('sql-string-interpolation')).toBe(true);
    expect(ruleIds.has('unsanitized-dangerously-set-inner-html')).toBe(true);
    expect(ruleIds.has('unvalidated-fetch-ssrf')).toBe(true);
    expect(ruleIds.has('webhook-missing-signature-check')).toBe(true);
    expect(ruleIds.has('api-route-missing-server-auth')).toBe(true);
    expect(ruleIds.has('weak-password-hash')).toBe(true);
    expect(ruleIds.has('sensitive-data-in-logs')).toBe(true);
    expect(ruleIds.has('api-missing-zod-validation')).toBe(true);
    expect(ruleIds.has('potential-n-plus-one-query')).toBe(true);
    expect(ruleIds.has('ai-prompt-injection-system-concat')).toBe(true);

    // Ensure raw secrets from .env.production are ALWAYS masked
    expect(
      scan.findings.every((f) => !f.evidenceMasked.includes('SuperSecretPass99'))
    ).toBe(true);
    expect(scan.overallScore).toBeLessThan(60);
  });

  it('scores clean security-hardened repositories highly with zero false positives', async () => {
    const clean = await scanCodeFileEntries(
      [
        { path: '.github/workflows/ci.yml', content: 'name: CI\non: [push]' },
        { path: 'docker/Dockerfile', content: 'FROM node:22-alpine' },
        { path: 'CHANGELOG.md', content: '# Changelog' },
        {
          path: 'drizzle/0001_clean.sql',
          content:
            'CREATE TABLE items (id uuid PRIMARY KEY, organization_id text NOT NULL, created_at TIMESTAMPTZ);\nALTER TABLE items ENABLE ROW LEVEL SECURITY;',
        },
        {
          path: 'apps/web/src/app/api/items/[id]/route.ts',
          content: `
            import { z } from 'zod';
            const Schema = z.object({ url: z.string().url() });
            export async function POST(req: Request) {
              await requireSession(req);
              const parsed = Schema.parse(await req.json());
              const safeUrl = await validateHttpTargetUrl(parsed.url);
              await fetch(safeUrl, { signal: AbortSignal.timeout(5000) });
              return Response.json({ ok: true });
            }
          `,
        },
        {
          path: 'apps/web/src/__tests__/sample.test.ts',
          content: 'it("works", () => {});',
        },
        {
          path: 'frontend/src/pages/admin/Categories.jsx',
          content: `
            export function Categories({ parent }) {
              return <label>{\`Select parent category \${parent.name} or Update \${parent.id}\`}</label>;
            }
          `,
        },
        {
          path: 'frontend/src/lib/api.js',
          content: `
            const base = import.meta.env.VITE_API_URL;
            export async function getParts() {
              const token = localStorage.getItem('token');
              return fetch(\`\${base}/parts\`, { headers: { Authorization: \`Bearer \${token}\` } });
            }
          `,
        },
      ],
      { skipOsv: true }
    );

    expect(clean.findings).toHaveLength(0);
    expect(clean.overallScore).toBe(100);
    expect(clean.grade).toBe('A+');
    expect(clean.checklistUpdates.some((u) => u.itemKey === 'prod-049' && u.status === 'pass')).toBe(true);
  });
});
