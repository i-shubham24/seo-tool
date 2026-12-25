import { describe, expect, it } from 'vitest';
import type { KeywordPairRow } from '@seo/providers';
import {
  buildKeywordGap,
  computeShareOfVoice,
  countGapBuckets,
  ctrForPosition,
  domainMatches,
  mergeLinkOpportunities,
  shareOfVoiceTrend,
  suggestCompetitorsFromSerps,
  type KeywordSerpSnapshot,
} from '@/lib/intel-math';

// Spec 15: competitor maths (share of voice, keyword gap buckets, suggestions, link opportunities).

const pair = (keyword: string, first: number | null, second: number | null, volume = 100): KeywordPairRow => ({
  keyword,
  searchVolume: volume,
  cpcUsd: null,
  keywordDifficulty: 20,
  intent: 'commercial',
  firstPosition: first,
  firstUrl: first ? `https://x.example/${keyword}` : null,
  secondPosition: second,
  secondUrl: null,
});

describe('share of voice', () => {
  const snaps: KeywordSerpSnapshot[] = [
    { keywordId: 'k1', checkedDate: '2026-12-22', topResults: [{ domain: 'me.example', rank: 5 }] },
    { keywordId: 'k1', checkedDate: '2026-12-23', topResults: [{ domain: 'me.example', rank: 1 }, { domain: 'www.rival.example', rank: 2 }] },
    { keywordId: 'k2', checkedDate: '2026-12-23', topResults: [{ domain: 'shop.rival.example', rank: 1 }, { domain: 'me.example', rank: 12 }] },
    { keywordId: 'k3', checkedDate: '2026-12-23', topResults: [] },
  ];

  it('uses the newest check per keyword and matches subdomains', () => {
    const rows = computeShareOfVoice(snaps, [
      { domain: 'me.example', isClient: true },
      { domain: 'rival.example', isClient: false },
    ]);
    const me = rows.find((r) => r.isClient)!;
    const rival = rows.find((r) => !r.isClient)!;
    // 2 keywords with results; me: #1 (0.28) + #12 (0.01) of max 0.56
    expect(me.visibility).toBeCloseTo(51.8, 1);
    expect(me).toMatchObject({ keywordsRanked: 2, top3: 1, top10: 1, avgPosition: 6.5 });
    // rival: #2 (0.15) + #1 (0.28)
    expect(rival.visibility).toBeCloseTo(76.8, 1);
    expect(rows[0]!.domain).toBe('rival.example');
  });

  it('builds a per-day trend', () => {
    const trend = shareOfVoiceTrend(snaps, ['me.example']);
    expect(trend.map((t) => t.date)).toEqual(['2026-12-22', '2026-12-23']);
    expect(trend[0]!['me.example']).toBeCloseTo(25, 0); // #5 = 0.07 of 0.28
  });

  it('CTR curve and domain matching basics', () => {
    expect(ctrForPosition(1)).toBe(0.28);
    expect(ctrForPosition(15)).toBe(0.01);
    expect(ctrForPosition(25)).toBe(0);
    expect(ctrForPosition(null)).toBe(0);
    expect(domainMatches('blog.rival.example', 'rival.example')).toBe(true);
    expect(domainMatches('notrival.example', 'rival.example')).toBe(false);
  });
});

describe('free competitor suggestions', () => {
  it('ranks domains by how often they are top 10, skipping you, known competitors and big platforms', () => {
    const snaps: KeywordSerpSnapshot[] = [
      { keywordId: 'a', checkedDate: '2026-12-23', topResults: [{ domain: 'new-rival.example', rank: 2 }, { domain: 'youtube.com', rank: 1 }, { domain: 'me.example', rank: 3 }] },
      { keywordId: 'b', checkedDate: '2026-12-23', topResults: [{ domain: 'new-rival.example', rank: 4 }, { domain: 'known.example', rank: 1 }, { domain: 'other.example', rank: 15 }] },
    ];
    const out = suggestCompetitorsFromSerps(snaps, ['me.example', 'known.example']);
    expect(out).toEqual([{ domain: 'new-rival.example', keywords: 2, avgPosition: 3 }]);
  });
});

describe('keyword gap buckets', () => {
  it('sorts keywords into missing / untapped / weak / strong / shared', () => {
    const rows = buildKeywordGap([
      {
        competitor: 'a.example',
        shared: [pair('weak kw', 15, 3, 500), pair('strong kw', 2, 9, 300), pair('mixed kw', 5, 2, 200)],
        missing: [pair('missing kw', 4, null, 900), pair('untapped kw', 6, null, 400)],
      },
      {
        competitor: 'b.example',
        shared: [pair('weak kw', 15, 7, 500), pair('strong kw', 2, 11, 300), pair('mixed kw', 5, 8, 200)],
        missing: [pair('missing kw', 1, null, 900)],
      },
    ]);
    const byKw = Object.fromEntries(rows.map((r) => [r.keyword, r]));
    expect(byKw['missing kw']!.bucket).toBe('missing');
    expect(byKw['missing kw']!.competitorPositions).toEqual({ 'a.example': 4, 'b.example': 1 });
    expect(byKw['untapped kw']!.bucket).toBe('untapped');
    expect(byKw['weak kw']!.bucket).toBe('weak');
    expect(byKw['strong kw']!.bucket).toBe('strong');
    expect(byKw['mixed kw']!.bucket).toBe('shared');
    expect(rows[0]!.keyword).toBe('missing kw'); // highest volume first
    expect(countGapBuckets(rows)).toEqual({ missing: 1, untapped: 1, weak: 1, strong: 1, shared: 1 });
  });
});

describe('link opportunities', () => {
  it('merges per-competitor lists and puts sites linking to more competitors first', () => {
    const out = mergeLinkOpportunities(
      [
        { competitor: 'a.example', rows: [{ domain: 'mag.example', rank: 50, spamScore: 2 }, { domain: 'dir.example', rank: 70, spamScore: 40 }] },
        { competitor: 'b.example', rows: [{ domain: 'www.mag.example', rank: 55, spamScore: 1 }, { domain: 'me.example', rank: 90, spamScore: 0 }] },
      ],
      ['me.example']
    );
    expect(out.map((o) => o.domain)).toEqual(['mag.example', 'dir.example']);
    expect(out[0]).toMatchObject({ linksTo: ['a.example', 'b.example'], rank: 55, spamScore: 2 });
  });
});
