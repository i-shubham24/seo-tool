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
