/**
 * Content briefs store the analysed search results as plain URLs, but older briefs stored
 * whole result objects ({ url, rank, title, description }). Returns just the URLs either way.
 */
export function toSerpUrlList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((u) =>
      typeof u === 'string'
        ? u
        : u && typeof u === 'object' && typeof (u as { url?: unknown }).url === 'string'
          ? (u as { url: string }).url
          : null
    )
    .filter((u): u is string => Boolean(u));
}
