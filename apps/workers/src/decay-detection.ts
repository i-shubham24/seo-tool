/**
 * M9 Content Decay Autopilot — pure detection & dedupe logic (no DB, unit-testable).
 *
 * A page is "decaying" when its GSC clicks over the most recent 28 days dropped
 * more than `dropThreshold` (default 20%) versus the prior 28 days, and the prior
 * window had at least `minBaselineClicks` clicks (so tiny pages don't spam tasks).
 */

export interface PageClickWindow {
  page: string;
  recentClicks: number;
  priorClicks: number;
}

export interface DecayCandidate extends PageClickWindow {
  dropPct: number;
  clickDelta: number;
}

export interface DecayDetectionOptions {
  dropThreshold?: number;
  minBaselineClicks?: number;
  maxTasks?: number;
}

export const DECAY_DEFAULTS = {
  dropThreshold: 0.2,
  minBaselineClicks: 20,
  maxTasks: 5,
  dedupeDays: 14,
} as const;

/** Returns decaying pages, biggest absolute click loss first. */
export function detectDecayingPages(
  rows: PageClickWindow[],
  opts: DecayDetectionOptions = {}
): DecayCandidate[] {
  const dropThreshold = opts.dropThreshold ?? DECAY_DEFAULTS.dropThreshold;
  const minBaseline = opts.minBaselineClicks ?? DECAY_DEFAULTS.minBaselineClicks;
  const maxTasks = opts.maxTasks ?? DECAY_DEFAULTS.maxTasks;

  return rows
    .filter((r) => r.priorClicks >= minBaseline)
    .map((r) => {
      const dropPct = (r.priorClicks - r.recentClicks) / r.priorClicks;
      return { ...r, dropPct, clickDelta: r.recentClicks - r.priorClicks };
    })
    .filter((r) => r.dropPct > dropThreshold)
    .sort((a, b) => a.clickDelta - b.clickDelta)
    .slice(0, maxTasks);
}

/** Normalises a URL for dedupe comparisons (case-insensitive host, no trailing slash/hash). */
export function normalizeTaskUrl(url: string): string {
  try {
    const u = new URL(url);
    u.hash = '';
    const path = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, '') : u.pathname;
    return `${u.protocol}//${u.hostname.toLowerCase()}${path}${u.search}`;
  } catch {
    return url.trim().replace(/\/+$/, '');
  }
}

/**
 * Removes candidates that already have a content_decay task for the same URL
 * created within the dedupe window (any status — a finished refresh shouldn't
 * immediately respawn either).
 */
export function dedupeDecayCandidates(
  candidates: DecayCandidate[],
  existingTasks: Array<{ targetUrl: string | null; createdAt: Date }>,
  now: Date = new Date(),
  dedupeDays: number = DECAY_DEFAULTS.dedupeDays
): DecayCandidate[] {
  const cutoff = now.getTime() - dedupeDays * 24 * 60 * 60 * 1000;
  const recent = new Set(
    existingTasks
      .filter((t) => t.targetUrl && t.createdAt.getTime() >= cutoff)
      .map((t) => normalizeTaskUrl(t.targetUrl!))
  );
  return candidates.filter((c) => !recent.has(normalizeTaskUrl(c.page)));
}

export function buildDecayTaskCopy(c: DecayCandidate): { title: string; description: string } {
  let pathname = c.page;
  try {
    pathname = new URL(c.page).pathname || '/';
  } catch {
    /* keep raw */
  }
  return {
    title: `Refresh decaying page ${pathname}`.slice(0, 180),
    description: [
      `Autopilot: clicks fell ${Math.round(c.dropPct * 100)}% (${c.priorClicks} → ${c.recentClicks}) over the last 28 days vs the prior 28 days.`,
      'Suggested refresh checklist:',
      '- Re-check search intent for the top queries driving this page and update the intro/H2s.',
      '- Refresh stats, dates, screenshots and product/spec details.',
      '- Run the CTR Optimizer and Content Grader on this URL.',
      '- Add 2–3 internal links from strong pages pointing here.',
    ].join('\n'),
  };
}
