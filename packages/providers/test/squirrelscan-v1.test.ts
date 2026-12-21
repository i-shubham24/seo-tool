import { describe, expect, it } from 'vitest';
import realReport from './fixtures/squirrelscan-v1-real.json' with { type: 'json' };
import { mapSquirrelJsonToNormalized } from '../src/audit/squirrelscan.js';

// Trimmed output of a real `squirrel audit --format json` run (CLI 0.0.199, schema 1.32).
describe('SquirrelScan real CLI report (schema 1.x)', () => {
  const n = mapSquirrelJsonToNormalized(realReport, 'example-shop.com.au');

  it('reads the real scores instead of defaulting to 100', () => {
    expect(n.healthScore).toBe(90);
    expect(n.geoScore).toBe(94);
    expect(n.pagesCrawled).toBe(5);
    expect(n.categoryScores.trust).toBe(83);
    expect(n.categoryScores.agent_experience).toBe(94);
  });

  it('expands each failing check into per-page issues with stable fingerprints', () => {
    expect(n.issues.length).toBeGreaterThan(10);
    const csp = n.issues.find((i) => i.ruleId === 'security/csp#csp-missing');
    expect(csp).toMatchObject({ category: 'security', severity: 'warning', url: 'https://www.example-shop.com.au/' });
    expect(csp?.recommendation).toBeTruthy();
    const fps = new Set(n.issues.map((i) => i.fingerprintHash));
    expect(fps.size).toBe(n.issues.length);
  });

  it('detects llms.txt and skipped coverage', () => {
    expect(n.hasLlmsTxt).toBe(true);
    expect(n.skippedRulesCount).toBe(1);
  });
});
