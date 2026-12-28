import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeSeoOutcomeScore, fingerprintIncident, maskSensitiveText } from '../evolve-store.js';

describe('0029 Self-Improving Evolve Engine Schema & Helpers', () => {
  it('enforces ENABLE and FORCE RLS on all tenant-scoped evolve tables', () => {
    const sql = readFileSync(
      join(__dirname, '../../drizzle/0029_self_improving_engine.sql'),
      'utf8'
    );
    for (const tbl of [
      'security_rule_feedback',
      'seo_outcome_ledger',
      'platform_incidents',
      'evolve_proposals',
    ]) {
      expect(sql).toContain(`ALTER TABLE ${tbl}`);
      expect(sql).toContain(`ENABLE ROW LEVEL SECURITY`);
      expect(sql).toContain(`FORCE ROW LEVEL SECURITY`);
    }
    expect(sql).toContain('app_is_agency_super_admin()');
    expect(sql).toContain('app_current_org_id()');
  });

  it('masks secrets cleanly and produces deterministic incident fingerprints', () => {
    const dirty =
      'Failed connecting postgres://seo:SuperPass99@db:5432/app with sk-ant-api03-secret1234567890 and Bearer mysecrettoken';
    const clean = maskSensitiveText(dirty);
    expect(clean).not.toContain('SuperPass99');
    expect(clean).not.toContain('sk-ant-api03-secret');
    expect(clean).not.toContain('mysecrettoken');

    const fp1 = fingerprintIncident(['seo', 'api_5xx', '/api/test', 'timeout']);
    const fp2 = fingerprintIncident(['seo', 'api_5xx', '/api/test', 'timeout']);
    expect(fp1).toHaveLength(64);
    expect(fp1).toBe(fp2);
  });

  it('computes SEO win/neutral/regression effectiveness scores accurately', () => {
    const win = computeSeoOutcomeScore({
      baselineClicks: 100,
      postClicks: 165,
      baselineCtr: 0.02,
      postCtr: 0.045,
      baselinePosition: 14.0,
      postPosition: 6.5,
    });
    expect(win.verdict).toBe('win');
    expect(win.effectivenessScore).toBeGreaterThanOrEqual(75);

    const regression = computeSeoOutcomeScore({
      baselineClicks: 200,
      postClicks: 100,
      baselineCtr: 0.05,
      postCtr: 0.02,
      baselinePosition: 5,
      postPosition: 12,
    });
    expect(regression.verdict).toBe('regression');
    expect(regression.effectivenessScore).toBeLessThanOrEqual(38);
  });
});
