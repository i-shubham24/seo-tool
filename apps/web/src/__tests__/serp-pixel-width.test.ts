import { describe, expect, it } from 'vitest';
import { fitSerpText, measureTextPx, SERP_LIMITS } from '../lib/serp-pixel-width';

describe('M8 SERP pixel-width estimator', () => {
  it('measures narrow glyphs narrower than wide glyphs', () => {
    expect(measureTextPx('iiiiiiiiii', 20)).toBeLessThan(measureTextPx('WWWWWWWWWW', 20));
    // 'W' is 944/1000 em → 10 × 18.88px ≈ 189px at 20px
    expect(measureTextPx('WWWWWWWWWW', 20)).toBe(189);
  });

  it('keeps a typical 55-char title untruncated on desktop', () => {
    const title = 'Truck Tail Lifts Melbourne | Supply & Install | Aurex';
    const fit = fitSerpText(title, 'desktop', 'title');
    expect(fit.truncated).toBe(false);
    expect(fit.display).toBe(title);
    expect(fit.widthPx).toBeLessThanOrEqual(SERP_LIMITS.desktop.title.maxPx);
  });

  it('truncates an over-long title at a word boundary with an ellipsis', () => {
    const title =
      'MEGA WAREHOUSE CLEARANCE: WORLD-CLASS HEAVY DUTY TRUCK & TRAILER PARTS WHOLESALE';
    const fit = fitSerpText(title, 'desktop', 'title');
    expect(fit.truncated).toBe(true);
    expect(fit.display.endsWith(' …')).toBe(true);
    expect(measureTextPx(fit.display, 20)).toBeLessThanOrEqual(600);
    expect(title.startsWith(fit.display.replace(/ …$/, ''))).toBe(true);
  });

  it('applies the tighter mobile description limit', () => {
    const desc =
      'Shop genuine truck, trailer and tail lift parts with same-day dispatch across Australia. Expert advice and trade pricing on every order.';
    const desktop = fitSerpText(desc, 'desktop', 'description');
    const mobile = fitSerpText(desc, 'mobile', 'description');
    expect(desktop.truncated).toBe(false);
    expect(mobile.truncated).toBe(true);
    expect(mobile.maxPx).toBeLessThan(desktop.maxPx);
  });
});
