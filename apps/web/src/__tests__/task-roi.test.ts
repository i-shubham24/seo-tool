import { describe, expect, it } from 'vitest';
import { addUtcDaysIso, computeTaskRoiDelta, normalizeUrlMatchPath } from '@/lib/task-roi';

describe('M11 Before/After Task ROI Attribution', () => {
  it('adds UTC days accurately across month boundaries', () => {
    expect(addUtcDaysIso('2026-12-25', -14)).toBe('2026-12-11');
    expect(addUtcDaysIso('2026-12-25', 13)).toBe('2027-01-07');
  });

  it('marks tasks with fewer than 3 post-completion days as measuring', () => {
    const res = computeTaskRoiDelta({
      before: { clicks: 20, impressions: 500, avgPosition: 18.4, daysWithData: 14 },
      after: { clicks: 5, impressions: 120, avgPosition: 15.0, daysWithData: 2 },
      avgConversionValueCents: 15000,
    });
    expect(res.outcome).toBe('measuring');
    expect(res.estimatedMonthlyValueLift).toBe(0);
    expect(res.positionDelta).toBe(3.4);
  });

  it('projects normalized 14-day click lift and positive monthly value when clicks and rank improve', () => {
    const res = computeTaskRoiDelta({
      before: { clicks: 28, impressions: 1400, avgPosition: 16.0, daysWithData: 14 },
      after: { clicks: 35, impressions: 1400, avgPosition: 10.5, daysWithData: 7 },
      avgConversionValueCents: 15000,
    });
    // 2/day before -> 5/day after => +3/day * 14 = +42 clicks / 14d
    expect(res.projected14dClickDelta).toBe(42);
    expect(res.positionDelta).toBe(5.5);
    expect(res.outcome).toBe('positive');
    expect(res.estimatedMonthlyValueLift).toBeGreaterThan(0);
  });

  it('flags negative outcome when normalized clicks and position both drop', () => {
    const res = computeTaskRoiDelta({
      before: { clicks: 56, impressions: 2000, avgPosition: 8.0, daysWithData: 14 },
      after: { clicks: 14, impressions: 900, avgPosition: 14.5, daysWithData: 14 },
      avgConversionValueCents: 15000,
    });
    expect(res.projected14dClickDelta).toBe(-42);
    expect(res.positionDelta).toBe(-6.5);
    expect(res.outcome).toBe('negative');
  });

  it('matches pages exactly, ignoring trailing slash and query string', () => {
    expect(normalizeUrlMatchPath('https://x.com.au/shop/')).toBe('/shop');
    expect(normalizeUrlMatchPath('https://x.com.au/shop?utm=1#top')).toBe('/shop');
    expect(normalizeUrlMatchPath('https://x.com.au/')).toBe('');
    expect(normalizeUrlMatchPath('/Truck_Parts/')).toBe('/truck_parts');
  });

  it('shows no dollar lift when no conversion value is set', () => {
    const res = computeTaskRoiDelta({
      before: { clicks: 10, impressions: 500, avgPosition: 12, daysWithData: 14 },
      after: { clicks: 40, impressions: 900, avgPosition: 8, daysWithData: 14 },
      avgConversionValueCents: 0,
    });
    expect(res.projected14dClickDelta).toBe(30);
    expect(res.estimatedMonthlyValueLift).toBe(0);
  });
});
