import { afterEach, describe, expect, it } from 'vitest';
import {
  AuditBlockedError,
  AuditRedirectError,
  AuditUnreachableError,
  InvalidAuditTargetError,
  SquirrelScanProvider,
  computeIssueFingerprint,
  computeAuditDiff,
  isPrivateOrReservedIp,
  mapSquirrelJsonToNormalized,
  normalizeAuditUrl,
  validateAuditTargetDomain,
} from '../audit/index.js';

import run1Fixture from '../../test/fixtures/squirrelscan-run1.json' with { type: 'json' };
import run2Fixture from '../../test/fixtures/squirrelscan-run2.json' with { type: 'json' };
import skippedFixture from '../../test/fixtures/squirrelscan-skipped.json' with { type: 'json' };

describe('SquirrelScan Audit Adapter, Fingerprinting, Diff & SSRF Guard', () => {
  afterEach(() => {
    delete process.env.MOCK_AUDIT_PROVIDER;
    delete process.env.MOCK_AUDIT_EXIT_CODE;
  });

  it('maps fixture JSON severities accurately (error->critical, warning->warning, notice->info)', () => {
    const normalized = mapSquirrelJsonToNormalized(
      run1Fixture,
      'acmedental.example.com'
    );

    expect(normalized.pagesCrawled).toBe(42);
    expect(normalized.healthScore).toBe(74);
    expect(normalized.geoScore).toBe(62);
    expect(normalized.hasLlmsTxt).toBe(false);
    expect(normalized.issues).toHaveLength(5);

    const byRule = new Map(normalized.issues.map((i) => [i.ruleId, i]));
    expect(byRule.get('seo-canonical-missing')?.severity).toBe('critical');
    expect(byRule.get('geo-llms-txt-missing')?.severity).toBe('warning');
    expect(byRule.get('meta-description-short')?.severity).toBe('info');
  });

  it('normalizes URLs deterministically and produces stable 64-char fingerprintHash', () => {
    const urlA = 'HTTPS://AcmeDental.Example.COM:443/services//dental-implants/?b=2&a=1#section';
    const urlB = 'https://acmedental.example.com/services/dental-implants?a=1&b=2';

    expect(normalizeAuditUrl(urlA)).toBe(
      'https://acmedental.example.com/services/dental-implants?a=1&b=2'
    );
    expect(normalizeAuditUrl('https://Example.COM:443/')).toBe(
      'https://example.com/'
    );

    const fpA = computeIssueFingerprint('SEO-Canonical-Missing', urlA);
    const fpB = computeIssueFingerprint('seo-canonical-missing', urlB);
    expect(fpA).toHaveLength(64);
    expect(fpA).toBe(fpB);
  });

  it('computes crawl-to-crawl regression diff cleanly and excludes fixed rows from active counts', () => {
    const run1 = mapSquirrelJsonToNormalized(
      run1Fixture,
      'acmedental.example.com'
    );
    const run2 = mapSquirrelJsonToNormalized(
      run2Fixture,
      'acmedental.example.com'
    );

    // Run 1 against empty baseline -> all 5 issues are new
    const diff1 = computeAuditDiff({
      currentIssues: run1.issues,
      previousIssues: [],
      currentSkippedRuleIds: run1.skippedRuleIds,
    });
    expect(diff1.newIssuesCount).toBe(5);
    expect(diff1.fixedIssuesCount).toBe(0);
    expect(diff1.persistingIssuesCount).toBe(0);
    expect(diff1.issues.every((i) => i.diffStatus === 'new')).toBe(true);
    expect(diff1.activeCriticalCount).toBe(1);
    expect(diff1.activeWarningCount).toBe(2);
    expect(diff1.activeInfoCount).toBe(2);

    // Run 2 removes 2 issues (geo-llms-txt-missing, seo-canonical-missing), keeps 3, adds 1 critical
    const diff2 = computeAuditDiff({
      currentIssues: run2.issues,
      previousIssues: run1.issues,
      currentSkippedRuleIds: run2.skippedRuleIds,
    });
    expect(diff2.fixedIssuesCount).toBe(2);
    expect(diff2.newIssuesCount).toBe(1);
    expect(diff2.persistingIssuesCount).toBe(3);

    // Active severity counts exclude the 2 fixed issues (including fixed critical seo-canonical-missing)
    expect(diff2.activeCriticalCount).toBe(1); // only new geo-ai-bot-rate-limit
    expect(diff2.activeWarningCount).toBe(1); // schema-organization-incomplete
    expect(diff2.activeInfoCount).toBe(2); // meta-description-short + perf-image-dimensions-missing
    expect(diff2.issues.filter((i) => i.diffStatus === 'fixed')).toHaveLength(2);
  });

  it('does NOT mark missing previous issues as fixed when their ruleId is in skippedRuleIds', () => {
    const run1 = mapSquirrelJsonToNormalized(
      run1Fixture,
      'acmedental.example.com'
    );
    const skippedRun = mapSquirrelJsonToNormalized(
      skippedFixture,
      'acmedental.example.com'
    );

    const diff = computeAuditDiff({
      currentIssues: skippedRun.issues,
      previousIssues: run1.issues,
      currentSkippedRuleIds: skippedRun.skippedRuleIds, // contains 'seo-canonical-missing'
    });

    expect(diff.skippedUnchangedCount).toBe(1);
    const fixedRuleIds = diff.issues
      .filter((i) => i.diffStatus === 'fixed')
      .map((i) => i.ruleId);
    expect(fixedRuleIds).not.toContain('seo-canonical-missing');
    expect(diff.fixedIssuesCount).toBe(3);
  });

  it('maps exit codes 3, 4, and 5 to AuditBlockedError, AuditRedirectError, and AuditUnreachableError', async () => {
    process.env.MOCK_AUDIT_PROVIDER = 'true';
    const provider = new SquirrelScanProvider();

    process.env.MOCK_AUDIT_EXIT_CODE = '3';
    await expect(
      provider.runAudit({
        domain: 'acmedental.example.com',
        level: 'surface',
        maxPages: 100,
        disableDiscoveryProbes: false,
      })
    ).rejects.toThrow(AuditBlockedError);

    process.env.MOCK_AUDIT_EXIT_CODE = '4';
    await expect(
      provider.runAudit({
        domain: 'acmedental.example.com',
        level: 'surface',
        maxPages: 100,
        disableDiscoveryProbes: false,
      })
    ).rejects.toThrow(AuditRedirectError);

    process.env.MOCK_AUDIT_EXIT_CODE = '5';
    await expect(
      provider.runAudit({
        domain: 'acmedental.example.com',
        level: 'surface',
        maxPages: 100,
        disableDiscoveryProbes: false,
      })
    ).rejects.toThrow(AuditUnreachableError);
  });

  it('rejects shell metacharacters, localhost, loopback, link-local, and RFC 1918 private IPs', async () => {
    const badInputs = [
      'example.com; rm -rf /',
      'example.com && whoami',
      'https://example.com/path with space',
      'localhost',
      '127.0.0.1',
      '169.254.169.254',
      '10.0.0.5',
      '192.168.1.1',
      '172.16.0.10',
    ];

    for (const bad of badInputs) {
      await expect(
        validateAuditTargetDomain(bad, { skipDnsLookup: true })
      ).rejects.toThrow(InvalidAuditTargetError);
    }

    expect(isPrivateOrReservedIp('127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('10.20.30.40')).toBe(true);
    expect(isPrivateOrReservedIp('172.16.5.4')).toBe(true);
    expect(isPrivateOrReservedIp('192.168.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('::1')).toBe(true);
    expect(isPrivateOrReservedIp('93.184.216.34')).toBe(false);

    // IPv6: public global unicast is allowed (dual-stack sites must not be rejected)
    expect(isPrivateOrReservedIp('2606:4700::6810:84e5')).toBe(false);
    expect(isPrivateOrReservedIp('2a00:1450:4001:80b::200e')).toBe(false);
    // NAT64 64:ff9b::/96 is judged by its embedded IPv4 (hex and dotted forms)
    expect(isPrivateOrReservedIp('64:ff9b::401d:1141')).toBe(false); // 64.29.17.65
    expect(isPrivateOrReservedIp('64:ff9b::93.184.216.34')).toBe(false);
    expect(isPrivateOrReservedIp('64:ff9b::7f00:1')).toBe(true); // 127.0.0.1
    expect(isPrivateOrReservedIp('64:ff9b::a9fe:a9fe')).toBe(true); // 169.254.169.254
    expect(isPrivateOrReservedIp('64:ff9b:1::a00:1')).toBe(true); // local-use NAT64
    // IPv4-mapped and 6to4 also unwrap to the embedded IPv4
    expect(isPrivateOrReservedIp('::ffff:10.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:7f00:1')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:93.184.216.34')).toBe(false);
    expect(isPrivateOrReservedIp('2002:c0a8:0101::1')).toBe(true); // 192.168.1.1
    // Always-blocked ranges
    expect(isPrivateOrReservedIp('::')).toBe(true);
    expect(isPrivateOrReservedIp('fd00::1')).toBe(true);
    expect(isPrivateOrReservedIp('fe80::1%eth0')).toBe(true);
    expect(isPrivateOrReservedIp('ff02::1')).toBe(true);
    expect(isPrivateOrReservedIp('2001:db8::1')).toBe(true);
    expect(isPrivateOrReservedIp('2001:0:4136:e378::1')).toBe(true); // Teredo

    await expect(
      validateAuditTargetDomain('acmedental.example.com', { skipDnsLookup: true })
    ).resolves.toBe('acmedental.example.com');
  });
});
