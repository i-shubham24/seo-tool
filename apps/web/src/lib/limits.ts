/**
 * Active competitors per project. Adding a competitor is free; paid lookups for it
 * still go through the shared 30-day cache and the monthly budget cap, so a higher
 * limit does not bypass cost controls. Override with MAX_COMPETITORS_PER_PROJECT.
 */
export function maxActiveCompetitors(): number {
  const raw = Number(process.env.MAX_COMPETITORS_PER_PROJECT ?? 20);
  if (!Number.isFinite(raw)) return 20;
  return Math.min(50, Math.max(1, Math.round(raw)));
}

function envInt(name: string, fallback: number, max: number): number {
  const raw = Number(process.env[name] ?? fallback);
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(1, Math.round(raw)));
}

/**
 * Active tracked keywords per project, and how many of those may be checked daily. Daily
 * checks can fall through to Serper or DataForSEO, so this keeps one click from adding
 * unbounded recurring cost. Override with MAX_TRACKED_KEYWORDS_PER_PROJECT and
 * MAX_DAILY_KEYWORDS_PER_PROJECT.
 */
export function maxTrackedKeywords(): number {
  return envInt('MAX_TRACKED_KEYWORDS_PER_PROJECT', 300, 5000);
}

export function maxDailyKeywords(): number {
  return envInt('MAX_DAILY_KEYWORDS_PER_PROJECT', 25, 500);
}
