import { describe, expect, it } from 'vitest';
import {
  classifyGscRankBucket,
  classifyHybridTier,
  isStrikingDistance,
} from '@/lib/hybrid-rank-tracker';

describe('M13 3-Tier Hybrid Rank Tracker classification', () => {
  it('assigns GSC queries into Top 3, Page 1, Striking Distance, and Page 2+ buckets', () => {
    expect(classifyGscRankBucket(2.1)).toBe('top3');
    expect(classifyGscRankBucket(8.4)).toBe('page1');
    expect(classifyGscRankBucket(15.2)).toBe('striking');
    expect(classifyGscRankBucket(34.0)).toBe('page2plus');
  });

  it('assigns priority/daily keywords to Tier C, #4-#25 to Tier B Weekly, and others to Tier A $0 GSC', () => {
    expect(classifyHybridTier(12.0, true, 'weekly')).toBe('tier_c_daily');
    expect(classifyHybridTier(40.0, false, 'daily')).toBe('tier_c_daily');
    expect(classifyHybridTier(11.5, false, null)).toBe('tier_b_weekly');
    expect(classifyHybridTier(45.0, false, null)).toBe('tier_a_gsc_free');
  });

  it('treats #4–#25 as striking distance, including page-1 positions', () => {
    expect(isStrikingDistance(4)).toBe(true);
    expect(isStrikingDistance(8.4)).toBe(true);
    expect(isStrikingDistance(25.4)).toBe(true);
    expect(isStrikingDistance(3.2)).toBe(false);
    expect(isStrikingDistance(26)).toBe(false);
  });
});
