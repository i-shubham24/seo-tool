import { describe, expect, it } from 'vitest';
import {
  analyzeImages,
  analyzeLayout,
  analyzeSlug,
  analyzeSpeed,
  isMeaninglessImageName,
  mapImpeccableFindings,
  mergeDeviceIssues,
  scoreInspection,
  type ImageFact,
} from '../free/page-inspector.js';

const img = (over: Partial<ImageFact>): ImageFact => ({
  src: 'https://example.com/images/truck-tail-lift.webp',
  alt: 'Truck tail lift',
  naturalWidth: 800,
  naturalHeight: 600,
  renderedWidth: 400,
  renderedHeight: 300,
  hasDimensionAttrs: true,
  decorative: false,
  bytes: 40_000,
  ...over,
});

describe('page inspector rules', () => {
  it('recognises camera-style and random file names but not descriptive ones', () => {
    expect(isMeaninglessImageName('https://x.com/IMG_4821.jpg')).toBe(true);
    expect(isMeaninglessImageName('https://x.com/uploads/DSC0001.JPG')).toBe(true);
    expect(isMeaninglessImageName('https://x.com/WhatsApp%20Image%202024-01-02.jpeg')).toBe(true);
    expect(isMeaninglessImageName('https://x.com/a8f3c9e1b2d4f6a7c8e9.png')).toBe(true);
    expect(isMeaninglessImageName('https://x.com/heavy-duty-latch.webp')).toBe(false);
    expect(isMeaninglessImageName('data:image/png;base64,AAAA')).toBe(false);
  });

  it('flags missing alt, blurry, heavy and oversized images; skips decorative and tiny ones', () => {
    const issues = analyzeImages(
      [
        img({}),
        img({ alt: null, src: 'https://x.com/IMG_1.jpg' }),
        img({ alt: '', decorative: true }),
        img({ naturalWidth: 300, renderedWidth: 600 }),
        img({ bytes: 1_400_000, src: 'https://x.com/hero.jpg', naturalWidth: 4000, renderedWidth: 1200 }),
        img({ alt: null, renderedWidth: 16, renderedHeight: 16 }),
      ],
      'mobile'
    );
    const rules = issues.map((i) => i.rule);
    expect(rules).toEqual(
      expect.arrayContaining(['image-missing-alt', 'image-meaningless-filename', 'image-upscaled-blurry', 'image-heavy-file', 'image-oversized', 'image-old-format'])
    );
    expect(issues.find((i) => i.rule === 'image-missing-alt')?.evidence).toHaveLength(1);
    expect(issues.find((i) => i.rule === 'image-heavy-file')?.severity).toBe('warning');
  });

  it('treats sideways scrolling on a phone as critical and needs 3+ small tap targets', () => {
    const issues = analyzeLayout(
      { viewportWidth: 390, documentWidth: 520, overflowingElements: ['table.specs'], smallTapTargets: ['a.x', 'a.y'], clippedText: [] },
      'mobile'
    );
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ rule: 'horizontal-scroll', severity: 'critical' });
    expect(issues[0]!.title).toContain('130px');
  });

  it('reports layout shift, laggy scrolling and slow first paint', () => {
    const rules = analyzeSpeed({ cls: 0.3, longTasksDuringScroll: 4, longestTaskMs: 500, domNodes: 3500, firstContentfulPaintMs: 4200 }, 'mobile').map(
      (i) => `${i.rule}:${i.severity}`
    );
    expect(rules).toEqual(['layout-shift:critical', 'laggy-scroll:warning', 'slow-first-paint:warning', 'large-dom:info']);
    expect(analyzeSpeed({ cls: 0.02, longTasksDuringScroll: 0, longestTaskMs: 0, domNodes: 400, firstContentfulPaintMs: 800 }, 'desktop')).toEqual([]);
  });

  it('checks whether the slug describes the page and suggests one', () => {
    const bad = analyzeSlug('https://shop.com/p/item-48213', 'Heavy Duty Truck Latch | Shop', 'Heavy Duty Truck Latch');
    expect(bad[0]).toMatchObject({ rule: 'slug-codes' });
    expect(analyzeSlug('https://shop.com/winter-jackets', 'Heavy Duty Truck Latch', 'Heavy Duty Truck Latch')[0]).toMatchObject({ rule: 'slug-irrelevant' });
    expect(bad[0]!.fix).toContain('/heavy-duty-truck-latch');
    expect(analyzeSlug('https://shop.com/heavy-duty-truck-latches', 'Heavy Duty Truck Latch', 'Heavy Duty Truck Latch')).toEqual([]);
    expect(analyzeSlug('https://shop.com/', 'Home', 'Welcome')).toEqual([]);
    // Generic section slugs are fine even when the heading uses other words.
    expect(analyzeSlug('https://shop.com/shop', 'All Products | Aurex', 'Shop All Products')).toEqual([]);
    expect(analyzeSlug('https://shop.com/products', 'Truck Parts Catalogue', 'Truck Parts Catalogue')).toEqual([]);
  });

  it('groups Impeccable findings by rule with plain-English copy and ignores bad input', () => {
    const issues = mapImpeccableFindings(
      [
        { antipattern: 'low-contrast', name: 'Low contrast text', severity: 'warning', snippet: '1.7:1', selector: 'a.card' },
        { antipattern: 'low-contrast', name: 'Low contrast text', severity: 'warning', snippet: '2.1:1', selector: 'p.x' },
        { antipattern: 'nested-cards', name: 'Nested cards', description: 'Card inside card. More text.', selector: 'div' },
      ],
      'desktop'
    );
    expect(issues).toHaveLength(2);
    expect(issues[0]).toMatchObject({ rule: 'design-low-contrast', severity: 'warning', category: 'design' });
    expect(issues[0]!.title).toContain('(2 places)');
    expect(issues[1]!.fix).toBe('Card inside card');
    expect(mapImpeccableFindings({ not: 'an array' }, 'mobile')).toEqual([]);
  });

  it('merges the same rule from both devices and keeps the worst severity', () => {
    const merged = mergeDeviceIssues([
      ...analyzeLayout({ viewportWidth: 1366, documentWidth: 1400, overflowingElements: ['div.a'], smallTapTargets: [], clippedText: [] }, 'desktop'),
      ...analyzeLayout({ viewportWidth: 390, documentWidth: 450, overflowingElements: ['div.b'], smallTapTargets: [], clippedText: [] }, 'mobile'),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ severity: 'critical', devices: ['desktop', 'mobile'] });
  });

  it('scores a clean page 100 and penalises by severity and weight', () => {
    expect(scoreInspection([]).score).toBe(100);
    const r = scoreInspection(analyzeLayout({ viewportWidth: 390, documentWidth: 500, overflowingElements: [], smallTapTargets: [], clippedText: [] }, 'mobile'));
    expect(r.categories.layout).toBe(55);
    expect(r.score).toBe(89);
  });
});
