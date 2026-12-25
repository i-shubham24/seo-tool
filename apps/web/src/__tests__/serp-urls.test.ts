import { describe, expect, it } from 'vitest';
import { toSerpUrlList } from '@/lib/serp-urls';

describe('toSerpUrlList', () => {
  it('keeps plain URLs and extracts url from old search-result objects', () => {
    expect(
      toSerpUrlList(['https://a.com/', { url: 'https://b.com/x', rank: 2, title: 'B', description: '' }, { rank: 3 }, null, 7])
    ).toEqual(['https://a.com/', 'https://b.com/x']);
  });
  it('returns an empty list for anything that is not an array', () => {
    expect(toSerpUrlList(null)).toEqual([]);
    expect(toSerpUrlList({ url: 'https://a.com' })).toEqual([]);
  });
});
