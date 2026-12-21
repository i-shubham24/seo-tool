/**
 * Google SERP pixel-width estimator.
 *
 * Google renders titles in Arial ~20px and descriptions in Arial ~14px and
 * truncates by rendered pixel width, not characters. We approximate rendered
 * width with Arial/Helvetica advance widths (units per 1000 em). This is an
 * estimate (±3–5%), good enough to flag truncation before a page ships.
 */

// Arial / Helvetica advance widths per 1000 em for printable ASCII.
const ASCII_WIDTHS: Record<string, number> = {
  ' ': 278, '!': 278, '"': 355, '#': 556, $: 556, '%': 889, '&': 667, "'": 191,
  '(': 333, ')': 333, '*': 389, '+': 584, ',': 278, '-': 333, '.': 278, '/': 278,
  '0': 556, '1': 556, '2': 556, '3': 556, '4': 556, '5': 556, '6': 556, '7': 556,
  '8': 556, '9': 556, ':': 278, ';': 278, '<': 584, '=': 584, '>': 584, '?': 556,
  '@': 1015, A: 667, B: 667, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722,
  I: 278, J: 500, K: 667, L: 556, M: 833, N: 722, O: 778, P: 667, Q: 778,
  R: 722, S: 667, T: 611, U: 722, V: 667, W: 944, X: 667, Y: 667, Z: 611,
  '[': 278, '\\': 278, ']': 278, '^': 469, _: 556, '`': 333, a: 556, b: 556,
  c: 500, d: 556, e: 556, f: 278, g: 556, h: 556, i: 222, j: 222, k: 500,
  l: 222, m: 833, n: 556, o: 556, p: 556, q: 556, r: 333, s: 500, t: 278,
  u: 556, v: 500, w: 722, x: 500, y: 500, z: 500, '{': 334, '|': 260, '}': 334,
  '~': 584,
};

const EXTRA_WIDTHS: Record<string, number> = {
  '–': 556, // en dash
  '—': 1000, // em dash
  '…': 1000,
  '·': 278,
  '•': 350,
  '’': 222,
  '‘': 222,
  '“': 333,
  '”': 333,
  '®': 737,
  '©': 737,
  '™': 1000,
  '€': 556,
  '£': 556,
};

/** Fallback for unlisted glyphs: wide for CJK/emoji, average Latin otherwise. */
function fallbackWidth(ch: string): number {
  const cp = ch.codePointAt(0) ?? 0;
  if (cp >= 0x1100 && cp !== 0x2026) return 1000;
  return 556;
}

export function charWidthEm1000(ch: string): number {
  return ASCII_WIDTHS[ch] ?? EXTRA_WIDTHS[ch] ?? fallbackWidth(ch);
}

/** Estimated rendered width in CSS px for `text` in Arial at `fontSizePx`. */
export function measureTextPx(text: string, fontSizePx: number): number {
  let total = 0;
  for (const ch of text) total += charWidthEm1000(ch);
  return Math.round((total * fontSizePx) / 1000);
}

export type SerpDevice = 'desktop' | 'mobile';
export type SerpField = 'title' | 'description';

export const SERP_LIMITS: Record<SerpDevice, Record<SerpField, { fontPx: number; maxPx: number }>> = {
  desktop: {
    title: { fontPx: 20, maxPx: 600 },
    description: { fontPx: 14, maxPx: 920 },
  },
  mobile: {
    // Mobile titles wrap to two lines on a ~360px viewport.
    title: { fontPx: 20, maxPx: 700 },
    description: { fontPx: 14, maxPx: 680 },
  },
};

export interface SerpFit {
  widthPx: number;
  maxPx: number;
  truncated: boolean;
  /** Text as Google would likely show it (word-trimmed + "…" when truncated). */
  display: string;
}

export function fitSerpText(text: string, device: SerpDevice, field: SerpField): SerpFit {
  const { fontPx, maxPx } = SERP_LIMITS[device][field];
  const clean = text.replace(/\s+/g, ' ').trim();
  const widthPx = measureTextPx(clean, fontPx);
  if (widthPx <= maxPx) {
    return { widthPx, maxPx, truncated: false, display: clean };
  }

  const ellipsisPx = measureTextPx(' …', fontPx);
  const words = clean.split(' ');
  let display = '';
  for (const w of words) {
    const next = display ? `${display} ${w}` : w;
    if (measureTextPx(next, fontPx) + ellipsisPx > maxPx) break;
    display = next;
  }
  if (!display) {
    // Single very long word: cut by characters.
    for (const ch of clean) {
      if (measureTextPx(display + ch, fontPx) + ellipsisPx > maxPx) break;
      display += ch;
    }
  }
  return { widthPx, maxPx, truncated: true, display: `${display.replace(/[\s,;:|–—-]+$/, '')} …` };
}
