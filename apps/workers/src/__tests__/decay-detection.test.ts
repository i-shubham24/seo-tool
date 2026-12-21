import { describe, expect, it } from 'vitest';
import {
  buildDecayTaskCopy,
  dedupeDecayCandidates,
  detectDecayingPages,
  normalizeTaskUrl,
} from '../decay-detection.js';

describe('M9 content decay detection', () => {
  const rows = [
    { page: 'https://a.com/big-drop', priorClicks: 400, recentClicks: 200 }, // -50%
    { page: 'https://a.com/small-drop', priorClicks: 100, recentClicks: 85 }, // -15%
    { page: 'https://a.com/edge', priorClicks: 100, recentClicks: 80 }, // exactly -20% (not >20%)
    { page: 'https://a.com/just-over', priorClicks: 100, recentClicks: 79 }, // -21%
    { page: 'https://a.com/tiny', priorClicks: 10, recentClicks: 0 }, // below baseline
    { page: 'https://a.com/growing', priorClicks: 50, recentClicks: 90 },
  ];

  it('flags only pages that dropped more than 20% with enough baseline clicks', () => {
    const out = detectDecayingPages(rows);
    expect(out.map((r) => r.page)).toEqual(['https://a.com/big-drop', 'https://a.com/just-over']);
    expect(out[0]!.clickDelta).toBe(-200);
    expect(out[0]!.dropPct).toBeCloseTo(0.5);
  });

  it('respects maxTasks and sorts by biggest absolute loss', () => {
    const out = detectDecayingPages(rows, { maxTasks: 1 });
    expect(out).toHaveLength(1);
    expect(out[0]!.page).toBe('https://a.com/big-drop');
  });

  it('dedupes against content_decay tasks created within 14 days', () => {
    const now = new Date('2026-12-21T02:00:00Z');
    const candidates = detectDecayingPages(rows);
    const existing = [
      { targetUrl: 'https://A.com/big-drop/', createdAt: new Date('2026-12-15T00:00:00Z') }, // 6d ago
      { targetUrl: 'https://a.com/just-over', createdAt: new Date('2026-11-30T00:00:00Z') }, // 21d ago
    ];
    const out = dedupeDecayCandidates(candidates, existing, now);
    expect(out.map((c) => c.page)).toEqual(['https://a.com/just-over']);
  });

  it('normalises URLs for dedupe and builds readable task copy', () => {
    expect(normalizeTaskUrl('https://Example.com/Path/#x')).toBe('https://example.com/Path');
    const copy = buildDecayTaskCopy({
      page: 'https://a.com/blog/post',
      priorClicks: 400,
      recentClicks: 200,
      dropPct: 0.5,
      clickDelta: -200,
    });
    expect(copy.title).toBe('Refresh decaying page /blog/post');
    expect(copy.description).toContain('50%');
  });
});
