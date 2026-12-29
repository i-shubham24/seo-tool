import { describe, expect, it } from 'vitest';
import { checkSeoSafetyGuards } from '../audit/index.js';

describe('Pack 1 — Deterministic SEO Safety Guardrails', () => {
  it('blocks root Disallow: /, accidental public noindex, and localhost canonicals', () => {
    const res = checkSeoSafetyGuards([
      {
        path: 'public/robots.txt',
        content: 'User-agent: *\nDisallow: /\n',
      },
      {
        path: 'src/pages/Home.jsx',
        content:
          '<head><meta name="robots" content="noindex, nofollow" /><link rel="canonical" href="http://localhost:3000/" /></head>',
      },
    ]);

    expect(res.passed).toBe(false);
    const rules = new Set(res.issues.map((i) => i.ruleId));
    expect(rules.has('seo-guard-robots-disallow-all')).toBe(true);
    expect(rules.has('seo-guard-accidental-noindex')).toBe(true);
    expect(rules.has('seo-guard-localhost-canonical')).toBe(true);
  });

  it('passes clean production robots.txt and HTTPS canonical markup', () => {
    const res = checkSeoSafetyGuards([
      {
        path: 'public/robots.txt',
        content: 'User-agent: *\nAllow: /\nDisallow: /admin\nSitemap: https://aurextruckparts.com.au/sitemap.xml\n',
      },
      {
        path: 'src/pages/admin/Login.jsx',
        content: '<meta name="robots" content="index" /><link rel="canonical" href="https://aurextruckparts.com.au/" />',
      },
    ]);
    expect(res.passed).toBe(true);
    expect(res.issues).toHaveLength(0);
  });
});
