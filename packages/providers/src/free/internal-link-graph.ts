import { z } from 'zod';

export const InternalLinkCandidateSchema = z.object({
  sourceUrl: z.string().url(),
  targetUrl: z.string().url(),
  anchorText: z.string().min(2).max(120),
  targetKeyword: z.string().min(1),
  reason: z.string().min(1),
});

export type InternalLinkCandidate = z.infer<typeof InternalLinkCandidateSchema>;

export interface PagePerformanceInput {
  page: string;
  clicks: number;
  impressions: number;
  avgPosition: number;
  topQuery: string;
}

/**
 * Pure $0 Internal Link Placement Finder:
 * Pairs high-authority donor pages (top clicks/impressions) with striking-distance
 * target pages (positions 4–20 with high impressions) on the same site.
 */
export function buildInternalLinkSuggestions(
  pages: PagePerformanceInput[],
  maxSuggestions = 12
): InternalLinkCandidate[] {
  if (pages.length < 2) return [];

  const donors = [...pages]
    .filter((p) => p.clicks > 0 || p.impressions >= 20)
    .sort((a, b) => b.clicks * 3 + b.impressions - (a.clicks * 3 + a.impressions))
    .slice(0, 6);

  const targets = [...pages]
    .filter((p) => p.avgPosition >= 4 && p.avgPosition <= 25 && p.impressions >= 15)
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, 8);

  const suggestions: InternalLinkCandidate[] = [];
  const seenPairs = new Set<string>();

  for (const target of targets) {
    for (const donor of donors) {
      if (donor.page === target.page) continue;
      const key = `${donor.page}=>${target.page}`;
      if (seenPairs.has(key)) continue;

      const cleanAnchor = target.topQuery.trim() || 'related guide';
      suggestions.push(
        InternalLinkCandidateSchema.parse({
          sourceUrl: donor.page,
          targetUrl: target.page,
          anchorText: cleanAnchor,
          targetKeyword: cleanAnchor,
          reason: `Donor has ${donor.clicks} clicks (${donor.impressions} impr); target ranks #${target.avgPosition.toFixed(1)} with ${target.impressions} impr.`,
        })
      );
      seenPairs.add(key);
      if (suggestions.length >= maxSuggestions) return suggestions;
    }
  }

  return suggestions;
}
