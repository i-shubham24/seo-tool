import { afterEach, describe, expect, it } from 'vitest';
import { InvalidAuditTargetError } from '../audit/validate-target.js';
import {
  captureCompetitorPageSnapshot,
  computeCompetitorHtmlSnapshot,
  evaluateGeoPrompt,
} from '../free/geo-monitor.js';

describe('Phase 2C GEO prompt monitor & competitor change radar', () => {
  afterEach(() => {
    delete process.env.MOCK_FREE_PROVIDERS;
  });

  it('rejects private/loopback URLs via SSRF guard before fetching watch snapshots', async () => {
    await expect(
      captureCompetitorPageSnapshot({ watchUrl: 'http://127.0.0.1:8080/pricing' })
    ).rejects.toBeInstanceOf(InvalidAuditTargetError);
    await expect(
      captureCompetitorPageSnapshot({ watchUrl: 'http://169.254.169.254/latest/meta-data/' })
    ).rejects.toBeInstanceOf(InvalidAuditTargetError);
  });

  it('detects meaningful title and word-count diffs across HTML snapshots', () => {
    const first = computeCompetitorHtmlSnapshot({
      watchUrl: 'https://rival.example.com/pricing',
      html: '<html><head><title>Pricing</title></head><body><h1>Plans</h1><p>One two three.</p></body></html>',
    });
    expect(first.changedFromPrev).toBe(false);
    expect(first.pageTitle).toBe('Pricing');

    const second = computeCompetitorHtmlSnapshot({
      watchUrl: 'https://rival.example.com/pricing',
      html:
        '<html><head><title>2026 Pricing & Packages</title></head><body><h1>Plans</h1><p>' +
        'word '.repeat(30) +
        '</p></body></html>',
      previousHash: first.contentHash,
      previousTitle: first.pageTitle,
      previousWordCount: first.wordCount,
    });
    expect(second.changedFromPrev).toBe(true);
    expect(second.diffSummary).toContain('Title changed');
    expect(second.diffSummary).toContain('Word count');
  });

  it('evaluates GEO prompt citations and detects change diffs in mock mode at $0', async () => {
    process.env.MOCK_FREE_PROVIDERS = 'true';
    const evalRes = await evaluateGeoPrompt({
      promptText: 'best dental clinic in austin',
      brandDomain: 'acmedental.example.com',
      competitorDomains: ['rival.example.com'],
      engine: 'gemini',
    });
    expect(evalRes.estimatedCostMicroUsd).toBe(0);
    expect(evalRes.excerpt.length).toBeGreaterThan(5);

    const baseline = await captureCompetitorPageSnapshot({
      watchUrl: 'https://rival.example.com/pricing',
    });
    expect(baseline.changedFromPrev).toBe(false);

    const next = await captureCompetitorPageSnapshot({
      watchUrl: 'https://rival.example.com/pricing',
      previousHash: baseline.contentHash,
      previousTitle: baseline.pageTitle,
      previousWordCount: baseline.wordCount,
    });
    expect(next.changedFromPrev).toBe(true);
  });
});
