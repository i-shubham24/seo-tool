import { describe, expect, it } from 'vitest';
import { applyLearnedSuppressions, scanCodeFileEntries } from '../security/index.js';
import { makeSecurityFinding } from '../security/types.js';

describe('Security Calibration & Learned False-Positive Suppression', () => {
  it('suppresses matching false-positive rule + pattern without dropping unrelated real issues', () => {
    const f1 = makeSecurityFinding({
      category: 'architecture_ops',
      ruleId: 'fetch-missing-timeout',
      checklistItemKeys: ['prod-020'],
      severity: 'low',
      urlOrFile: 'client/legacy-helper.js',
      title: 'fetch missing timeout',
      description: 'client browser call',
      evidenceMasked: 'fetch("/api/ping")',
      recommendation: 'add signal',
    });
    const f2 = makeSecurityFinding({
      category: 'injection_ssrf',
      ruleId: 'sql-string-interpolation',
      checklistItemKeys: ['prod-049'],
      severity: 'critical',
      urlOrFile: 'backend/routes/orders.js',
      title: 'SQL injection',
      description: 'raw query',
      evidenceMasked: 'db.query(`SELECT * FROM orders WHERE id=${req.id}`)',
      recommendation: 'use parameterized query',
    });

    const result = applyLearnedSuppressions([f1, f2], [
      {
        ruleId: 'fetch-missing-timeout',
        filePattern: 'client/*',
        learnedSuppressionRegex: 'legacy-helper',
      },
    ]);

    expect(result.suppressedCount).toBe(1);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.ruleId).toBe('sql-string-interpolation');
  });

  it('integrates learned suppressions directly inside scanCodeFileEntries', async () => {
    const res = await scanCodeFileEntries(
      [
        {
          path: 'backend/custom-cron.js',
          content: `export async function ping() { await fetch('https://example.com'); }`,
        },
      ],
      {
        skipOsv: true,
        suppressions: [
          {
            ruleId: 'fetch-missing-timeout',
            filePattern: 'backend/custom-cron.js',
          },
        ],
      }
    );

    expect(res.findings.some((f) => f.ruleId === 'fetch-missing-timeout')).toBe(false);
    expect(res.overallScore).toBe(100);
  });
});
