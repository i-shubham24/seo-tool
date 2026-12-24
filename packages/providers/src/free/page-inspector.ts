import { z } from 'zod';

/**
 * Page Inspector rules (spec 13, phase 1). Pure functions over facts collected from a
 * real browser visit, so they are unit-testable and identical on mobile and desktop.
 * Every issue carries a plain-English title and a one-line fix.
 */

export type InspectorDevice = 'mobile' | 'desktop';
export type InspectorCategory = 'images' | 'layout' | 'speed' | 'design' | 'writing' | 'slug';
export type InspectorSeverity = 'critical' | 'warning' | 'info';

export interface InspectorIssue {
  category: InspectorCategory;
  severity: InspectorSeverity;
  /** Stable id for grouping across pages, e.g. `image-missing-alt`. */
  rule: string;
  title: string;
  fix: string;
  /** Short evidence: selectors, file names, measurements. */
  evidence: string[];
  devices: InspectorDevice[];
}

export interface ImageFact {
  src: string;
  alt: string | null;
  naturalWidth: number;
  naturalHeight: number;
  renderedWidth: number;
  renderedHeight: number;
  hasDimensionAttrs: boolean;
  /** Decorative images (role=presentation / aria-hidden / alt="") are skipped for alt checks. */
  decorative: boolean;
  bytes: number | null;
}

export interface LayoutFact {
  viewportWidth: number;
  documentWidth: number;
  overflowingElements: string[];
  smallTapTargets: string[];
  clippedText: string[];
}

export interface SpeedFact {
  cls: number | null;
  longTasksDuringScroll: number;
  longestTaskMs: number;
  domNodes: number;
  firstContentfulPaintMs: number | null;
}

export const ImpeccableFindingSchema = z.object({
  antipattern: z.string(),
  name: z.string(),
  description: z.string().optional().default(''),
  severity: z.string().optional().default('warning'),
  category: z.string().optional().default('quality'),
  snippet: z.string().optional().default(''),
  selector: z.string().optional().default(''),
});
export type ImpeccableFinding = z.infer<typeof ImpeccableFindingSchema>;

const CAMERA_NAME = /^(img|dsc|dscn|dcim|pxl|photo|image|screenshot|screen[-_ ]?shot|whatsapp[-_ ]image|untitled|download|unnamed|capture)[-_ ]?\d*/i;
const HASH_NAME = /^[a-f0-9]{16,}$|^[a-z0-9]{24,}$/i;
const OLD_FORMATS = /\.(jpe?g|png|gif|bmp)(\?|$)/i;

/** File name of an image URL without extension, decoded. */
export function imageBaseName(src: string): string {
  try {
    const path = new URL(src, 'https://x.invalid').pathname;
    const file = decodeURIComponent(path.split('/').pop() ?? '');
    return file.replace(/\.[a-z0-9]{2,5}$/i, '');
  } catch {
    return '';
  }
}

/** True for names like IMG_1234, DSC0001, photo-2, WhatsApp Image…, long hashes. */
export function isMeaninglessImageName(src: string): boolean {
  if (src.startsWith('data:')) return false;
  const name = imageBaseName(src);
  if (!name) return false;
  return CAMERA_NAME.test(name) || HASH_NAME.test(name.replace(/[-_]/g, '')) || /^\d+$/.test(name);
}

function shortSrc(src: string): string {
  const name = imageBaseName(src);
  return name.length > 60 ? `${name.slice(0, 57)}…` : name || src.slice(0, 60);
}

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

export function analyzeImages(images: ImageFact[], device: InspectorDevice): InspectorIssue[] {
  const visible = images.filter((i) => i.renderedWidth >= 24 && i.renderedHeight >= 24);
  const issues: InspectorIssue[] = [];
  const push = (rule: string, severity: InspectorSeverity, list: ImageFact[], title: string, fix: string, ev: (i: ImageFact) => string = (i) => shortSrc(i.src)) => {
    if (list.length) issues.push({ category: 'images', severity, rule, title, fix, evidence: list.slice(0, 8).map(ev), devices: [device] });
  };

  push(
    'image-missing-alt',
    'warning',
    visible.filter((i) => !i.decorative && !(i.alt ?? '').trim()),
    `${plural(visible.filter((i) => !i.decorative && !(i.alt ?? '').trim()).length, 'image has', 'images have')} no alt text`,
    'Describe each image in a few words (what it shows, with the product or place name). It helps Google Images and screen readers.'
  );
  const badNames = visible.filter((i) => isMeaninglessImageName(i.src));
  push(
    'image-meaningless-filename',
    'info',
    badNames,
    `${plural(badNames.length, 'image has', 'images have')} a camera-style or random file name`,
    'Rename files to describe the content, e.g. heavy-duty-tail-lift.webp instead of IMG_4821.jpg.'
  );
  push(
    'image-no-dimensions',
    'info',
    visible.filter((i) => !i.hasDimensionAttrs),
    `${plural(visible.filter((i) => !i.hasDimensionAttrs).length, 'image is', 'images are')} missing width and height`,
    'Set width and height on images so the page does not jump while they load.'
  );
  const upscaled = visible.filter((i) => i.naturalWidth > 0 && i.renderedWidth > i.naturalWidth * 1.15 && i.renderedWidth - i.naturalWidth >= 60);
  push(
    'image-upscaled-blurry',
    'warning',
    upscaled,
    `${plural(upscaled.length, 'image looks', 'images look')} blurry (shown larger than the file)`,
    'Upload a larger original (at least the displayed width, ideally 2× for high-density screens).',
    (i) => `${shortSrc(i.src)}: shown ${i.renderedWidth}px, file ${i.naturalWidth}px`
  );
  const heavy = visible.filter((i) => (i.bytes ?? 0) > 300_000);
  push(
    'image-heavy-file',
    heavy.some((i) => (i.bytes ?? 0) > 1_000_000) ? 'warning' : 'info',
    heavy,
    `${plural(heavy.length, 'image is', 'images are')} over 300 KB`,
    'Compress and resize these images; most photos look identical at under 200 KB in WebP.',
    (i) => `${shortSrc(i.src)}: ${Math.round((i.bytes ?? 0) / 1024)} KB`
  );
  const oversized = visible.filter((i) => i.renderedWidth > 0 && i.naturalWidth > i.renderedWidth * 2.5 && i.naturalWidth > 1200);
  push(
    'image-oversized',
    'info',
    oversized,
    `${plural(oversized.length, 'image is', 'images are')} much bigger than shown`,
    'Serve a smaller version (responsive srcset) instead of the full-size original.',
    (i) => `${shortSrc(i.src)}: file ${i.naturalWidth}px, shown ${i.renderedWidth}px`
  );
  const oldFmt = visible.filter((i) => OLD_FORMATS.test(i.src) && (i.bytes ?? 0) > 60_000);
  push(
    'image-old-format',
    'info',
    oldFmt,
    `${plural(oldFmt.length, 'image uses', 'images use')} JPEG/PNG where WebP or AVIF would be smaller`,
    'Convert large JPEG/PNG images to WebP or AVIF (usually 25–50% smaller).'
  );
  return issues;
}

export function analyzeLayout(f: LayoutFact, device: InspectorDevice): InspectorIssue[] {
  const issues: InspectorIssue[] = [];
  const overflow = f.documentWidth - f.viewportWidth;
  if (overflow > 4) {
    issues.push({
      category: 'layout',
      severity: device === 'mobile' ? 'critical' : 'warning',
      rule: 'horizontal-scroll',
      title: `The page scrolls sideways by ${overflow}px on ${device}`,
      fix: 'Find the element wider than the screen (often a table, image or fixed-width box) and give it max-width: 100%.',
      evidence: f.overflowingElements.slice(0, 6),
      devices: [device],
    });
  } else if (f.overflowingElements.length) {
    issues.push({
      category: 'layout',
      severity: 'info',
      rule: 'element-off-screen',
      title: `${plural(f.overflowingElements.length, 'element sticks', 'elements stick')} out past the screen edge`,
      fix: 'Check these elements on a phone: they are partly cut off at the edge of the screen.',
      evidence: f.overflowingElements.slice(0, 6),
      devices: [device],
    });
  }
  if (device === 'mobile' && f.smallTapTargets.length >= 3) {
    issues.push({
      category: 'layout',
      severity: 'warning',
      rule: 'small-tap-targets',
      title: `${plural(f.smallTapTargets.length, 'link or button is', 'links or buttons are')} too small to tap`,
      fix: 'Make tappable items at least 24×24 px (ideally 44×44) with space between them.',
      evidence: f.smallTapTargets.slice(0, 6),
      devices: [device],
    });
  }
  if (f.clippedText.length) {
    issues.push({
      category: 'layout',
      severity: 'warning',
      rule: 'clipped-text',
      title: `${plural(f.clippedText.length, 'text block is', 'text blocks are')} cut off`,
      fix: 'Let these boxes grow with their text, or shorten the text, so nothing is hidden.',
      evidence: f.clippedText.slice(0, 6),
      devices: [device],
    });
  }
  return issues;
}

export function analyzeSpeed(f: SpeedFact, device: InspectorDevice): InspectorIssue[] {
  const issues: InspectorIssue[] = [];
  if (f.cls !== null && f.cls > 0.1) {
    issues.push({
      category: 'speed',
      severity: f.cls > 0.25 ? 'critical' : 'warning',
      rule: 'layout-shift',
      title: `Content jumps while the page loads (layout shift ${f.cls.toFixed(2)})`,
      fix: 'Reserve space for images, ads and banners (width/height or aspect-ratio) so content does not move.',
      evidence: [`CLS ${f.cls.toFixed(3)} on ${device}`],
      devices: [device],
    });
  }
  if (f.longTasksDuringScroll >= 3 || f.longestTaskMs > 400) {
    issues.push({
      category: 'speed',
      severity: f.longestTaskMs > 800 ? 'critical' : 'warning',
      rule: 'laggy-scroll',
      title: 'Scrolling feels laggy',
      fix: 'Reduce heavy scripts (sliders, chat widgets, trackers) or load them after the page is interactive.',
      evidence: [`${plural(f.longTasksDuringScroll, 'freeze')} over 200 ms while scrolling, longest ${Math.round(f.longestTaskMs)} ms`],
      devices: [device],
    });
  }
  if (f.firstContentfulPaintMs !== null && f.firstContentfulPaintMs > 3000) {
    issues.push({
      category: 'speed',
      severity: f.firstContentfulPaintMs > 5000 ? 'critical' : 'warning',
      rule: 'slow-first-paint',
      title: `Nothing shows for ${(f.firstContentfulPaintMs / 1000).toFixed(1)}s`,
      fix: 'Speed up the server response and remove render-blocking CSS/JS so the first content appears within 2 seconds.',
      evidence: [`First content at ${Math.round(f.firstContentfulPaintMs)} ms on ${device}`],
      devices: [device],
    });
  }
  if (f.domNodes > 3000) {
    issues.push({
      category: 'speed',
      severity: 'info',
      rule: 'large-dom',
      title: `Very large page (${f.domNodes.toLocaleString('en')} elements)`,
      fix: 'Remove hidden duplicate menus and unused sections; big pages are slow on phones.',
      evidence: [`${f.domNodes} DOM nodes`],
      devices: [device],
    });
  }
  return issues;
}

/** Plain-English titles for the most common Impeccable rules; others use the tool's own name. */
const IMPECCABLE_COPY: Record<string, { title: string; fix: string; category?: InspectorCategory }> = {
  'low-contrast': { title: 'Some text is hard to read (low contrast)', fix: 'Darken the text or lighten its background to at least 4.5:1 contrast.' },
  'undersized-ui-text': { title: 'Links or labels use text smaller than 11px', fix: 'Raise small functional text (links, buttons, labels) to at least 12px.' },
  'tiny-text': { title: 'Body text is too small', fix: 'Use at least 16px for body text on mobile.' },
  'skipped-heading': { title: 'Heading levels are skipped', fix: 'Use headings in order (H1, then H2, then H3) so the page structure is clear to Google and screen readers.' },
  'overused-font': { title: 'Uses an overused default font', fix: 'Consider a distinctive brand font; default fonts make the site look generic.' },
  'cramped-padding': { title: 'Content is cramped against its edges', fix: 'Add breathing room (padding) inside boxes and buttons.' },
};

/** Groups Impeccable findings by rule into inspector issues for one device. */
export function mapImpeccableFindings(raw: unknown, device: InspectorDevice): InspectorIssue[] {
  const parsed = z.array(ImpeccableFindingSchema).safeParse(raw);
  if (!parsed.success) return [];
  const byRule = new Map<string, ImpeccableFinding[]>();
  for (const f of parsed.data) byRule.set(f.antipattern, [...(byRule.get(f.antipattern) ?? []), f]);
  return [...byRule.entries()].map(([rule, list]) => {
    const copy = IMPECCABLE_COPY[rule];
    const first = list[0]!;
    return {
      category: copy?.category ?? 'design',
      severity: list.some((f) => f.severity === 'error') || rule === 'low-contrast' ? 'warning' : 'info',
      rule: `design-${rule}`,
      title: copy ? `${copy.title}${list.length > 1 ? ` (${list.length} places)` : ''}` : `${first.name}${list.length > 1 ? ` (${list.length} places)` : ''}`,
      fix: copy?.fix ?? first.description.split('. ')[0]?.slice(0, 220) ?? '',
      evidence: list.slice(0, 5).map((f) => [f.snippet, f.selector].filter(Boolean).join(' · ').slice(0, 200)),
      devices: [device],
    };
  });
}

const STOP = new Set(
  'a an the and or for of to in on at by with from your our you we is are be best buy online shop store page home index html htm php aspx product products category categories item items new sale au com in www'.split(' ')
);

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((t) => t.length > 2 && !STOP.has(t) && !/^\d+$/.test(t))
    .map((t) => t.replace(/(ies)$/, 'y').replace(/(es|s)$/, ''));
}

/** Checks whether the last URL segment describes the page (title / H1). */
export function analyzeSlug(url: string, title: string, h1: string): InspectorIssue[] {
  let path = '/';
  try {
    path = new URL(url).pathname;
  } catch {
    return [];
  }
  const segment = decodeURIComponent(path.replace(/\/+$/, '').split('/').pop() ?? '');
  if (!segment) return []; // homepage
  const issues: InspectorIssue[] = [];
  const slugTokens = tokens(segment);
  const pageTokens = new Set(tokens(`${title} ${h1}`));
  const idHeavy = (segment.match(/\d/g)?.length ?? 0) >= Math.max(4, segment.length * 0.3);
  const suggestion = [...new Set(tokens(h1 || title))].slice(0, 6).join('-');
  // Plain section slugs made only of generic words (/shop, /products, /about-us) are fine.
  if (pageTokens.size >= 2 && slugTokens.length > 0 && !slugTokens.some((t) => pageTokens.has(t))) {
    issues.push({
      category: 'slug',
      severity: 'warning',
      rule: 'slug-irrelevant',
      title: 'The URL does not describe the page',
      fix: suggestion ? `Use a descriptive slug such as /${suggestion} (and redirect the old URL).` : 'Use a short descriptive slug and redirect the old URL.',
      evidence: [`/${segment} vs "${(h1 || title).slice(0, 80)}"`],
      devices: ['mobile', 'desktop'],
    });
  } else if (idHeavy) {
    issues.push({
      category: 'slug',
      severity: 'info',
      rule: 'slug-codes',
      title: 'The URL is mostly codes or numbers',
      fix: suggestion ? `Lead with words people search for, e.g. /${suggestion}.` : 'Lead with words people search for.',
      evidence: [`/${segment}`],
      devices: ['mobile', 'desktop'],
    });
  }
  if (segment.length > 75) {
    issues.push({
      category: 'slug',
      severity: 'info',
      rule: 'slug-too-long',
      title: `The URL slug is long (${segment.length} characters)`,
      fix: 'Keep slugs under about 60 characters; drop filler words.',
      evidence: [`/${segment.slice(0, 90)}`],
      devices: ['mobile', 'desktop'],
    });
  }
  return issues;
}

/**
 * Stock marketing phrases that make copy read as generic. Our own list, informed by the
 * patterns catalogued in stop-slop (MIT, © Hardik Pandya). It flags weak writing only:
 * it never claims a page was written by AI, because that cannot be detected reliably.
 */
export const STOCK_PHRASES: string[] = [
  "in today's fast-paced world", "in today's digital age", 'in the ever-evolving', 'ever-evolving landscape',
  'unlock the power', 'unlock the potential', 'unleash', 'elevate your', 'take your business to the next level',
  'to the next level', 'look no further', 'whether you are a', "whether you're a", 'we pride ourselves',
  'one-stop shop', 'one stop shop', 'world-class', 'state-of-the-art', 'cutting-edge', 'game-changer', 'game changer',
  'seamless experience', 'seamlessly', 'tailored solutions', 'tailor-made solutions', 'robust solutions',
  'leverage the power', 'harness the power', 'delve into', 'dive deep', 'deep dive', 'embark on', 'journey of',
  'navigate the complexities', 'in the realm of', 'a testament to', "it's important to note", 'it is important to note',
  'unparalleled', 'best-in-class', 'second to none', 'top-notch', 'innovative solutions', 'end-to-end solutions',
  'customer-centric', 'synergy', 'paradigm', 'revolutionize', 'revolutionise', 'empower your', 'empowering businesses',
  'stand out from the crowd', 'peace of mind', 'without further ado', 'at the end of the day', 'needless to say',
  'commitment to excellence', 'passion for excellence', 'quality you can trust', 'your trusted partner',
];

export interface WritingFact {
  /** Main visible text of the page (navigation and footer removed). */
  text: string;
  /** True for the homepage, which is allowed to be shorter. */
  isHomepage: boolean;
}

function sentencesOf(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'])/)
    .map((s) => s.trim())
    .filter((s) => s.split(' ').length >= 4);
}

/** Free writing checks: stock phrases, long sentences, thin content, repeated text, shouting. */
export function analyzeWriting(f: WritingFact): InspectorIssue[] {
  const issues: InspectorIssue[] = [];
  const text = f.text.replace(/\s+/g, ' ').trim();
  const lower = text.toLowerCase();
  const words = text ? text.split(' ').length : 0;
  const both: InspectorDevice[] = ['mobile', 'desktop'];

  const found = STOCK_PHRASES.filter((p) => lower.includes(p));
  if (found.length >= 2) {
    issues.push({
      category: 'writing',
      severity: found.length >= 5 ? 'warning' : 'info',
      rule: 'writing-stock-phrases',
      title: `Uses ${found.length} stock marketing phrases`,
      fix: 'Replace generic claims with specifics: what you sell, for whom, numbers, places and proof (reviews, years, results).',
      evidence: found.slice(0, 8).map((p) => `"${p}"`),
      devices: both,
    });
  }

  const sentences = sentencesOf(text);
  const long = sentences.filter((s) => s.split(' ').length > 30);
  if (sentences.length >= 5 && long.length / sentences.length > 0.25) {
    issues.push({
      category: 'writing',
      severity: 'info',
      rule: 'writing-long-sentences',
      title: `${long.length} of ${sentences.length} sentences are over 30 words`,
      fix: 'Split long sentences; aim for 15 to 20 words so the page is easy to scan on a phone.',
      evidence: long.slice(0, 3).map((s) => `${s.slice(0, 140)}…`),
      devices: both,
    });
  }

  if (!f.isHomepage && words > 0 && words < 150) {
    issues.push({
      category: 'writing',
      severity: 'warning',
      rule: 'writing-thin-content',
      title: `Very little text (${words} words)`,
      fix: 'Add useful detail: what it is, who it is for, specifications, pricing or delivery, and common questions.',
      evidence: [`${words} words of main content`],
      devices: both,
    });
  }

  const seen = new Map<string, number>();
  for (const s of sentences) {
    const key = s.toLowerCase().replace(/[^a-z0-9 ]/g, '');
    if (key.split(' ').length >= 8) seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  const repeated = [...seen.entries()].filter(([, n]) => n >= 3);
  if (repeated.length) {
    issues.push({
      category: 'writing',
      severity: 'info',
      rule: 'writing-repeated-text',
      title: `${repeated.length === 1 ? 'A sentence is' : `${repeated.length} sentences are`} repeated 3 or more times`,
      fix: 'Say it once; repeated blocks read as filler and dilute what the page is about.',
      evidence: repeated.slice(0, 3).map(([k, n]) => `${n}× "${k.slice(0, 100)}"`),
      devices: both,
    });
  }

  const exclaims = (text.match(/!/g) ?? []).length;
  if (exclaims >= 6 && exclaims > sentences.length * 0.2) {
    issues.push({
      category: 'writing',
      severity: 'info',
      rule: 'writing-exclamations',
      title: `${exclaims} exclamation marks`,
      fix: 'Use plain statements; frequent exclamation marks make copy feel like an advert.',
      evidence: [`${exclaims} "!" in ${sentences.length} sentences`],
      devices: both,
    });
  }
  return issues;
}

export interface GrammarFact {
  kind: string;
  message: string;
  context: string;
  suggestions: string[];
}

/** Groups LanguageTool spelling and grammar matches into one writing issue. */
export function analyzeGrammar(matches: GrammarFact[]): InspectorIssue[] {
  const real = matches.filter((m) => m.kind === 'spelling' || m.kind === 'grammar');
  if (real.length < 2) return [];
  return [
    {
      category: 'writing',
      severity: real.length >= 8 ? 'warning' : 'info',
      rule: 'writing-grammar',
      title: `${real.length} possible spelling or grammar mistakes`,
      fix: 'Proofread these lines; typos on product and service pages cost trust.',
      evidence: real
        .slice(0, 6)
        .map((m) => `${m.context.trim().slice(0, 90)}${m.suggestions[0] ? ` → ${m.suggestions[0]}` : ''}`),
      devices: ['mobile', 'desktop'],
    },
  ];
}

/** Merges the same rule seen on mobile and desktop into one issue with both devices. */
export function mergeDeviceIssues(issues: InspectorIssue[]): InspectorIssue[] {
  const out = new Map<string, InspectorIssue>();
  for (const i of issues) {
    const prev = out.get(i.rule);
    if (!prev) {
      out.set(i.rule, { ...i, devices: [...i.devices], evidence: [...i.evidence] });
      continue;
    }
    prev.devices = [...new Set([...prev.devices, ...i.devices])];
    prev.evidence = [...new Set([...prev.evidence, ...i.evidence])].slice(0, 8);
    const rank = { critical: 3, warning: 2, info: 1 } as const;
    if (rank[i.severity] > rank[prev.severity]) {
      prev.severity = i.severity;
      prev.title = i.title;
    }
  }
  return [...out.values()];
}

const WEIGHTS: Record<InspectorCategory, number> = { images: 20, layout: 20, speed: 15, design: 15, writing: 20, slug: 10 };
const PENALTY: Record<InspectorSeverity, number> = { critical: 45, warning: 20, info: 6 };
/** Design notes are often matters of taste, so minor ones weigh less. */
const DESIGN_INFO_PENALTY = 3;

/** 0–100 per category (100 = clean) and a weighted overall score. */
export function scoreInspection(issues: InspectorIssue[]): { score: number; categories: Record<InspectorCategory, number> } {
  const categories = { images: 100, layout: 100, speed: 100, design: 100, writing: 100, slug: 100 } as Record<InspectorCategory, number>;
  for (const i of issues) {
    const p = i.category === 'design' && i.severity === 'info' ? DESIGN_INFO_PENALTY : PENALTY[i.severity];
    categories[i.category] = Math.max(0, categories[i.category] - p);
  }
  const total = Object.values(WEIGHTS).reduce((s, w) => s + w, 0);
  const score = Math.round(
    (Object.entries(WEIGHTS) as Array<[InspectorCategory, number]>).reduce((s, [c, w]) => s + categories[c] * w, 0) / total
  );
  return { score, categories };
}
