/** Default accent (docs/16). */
export const DEFAULT_ACCENT = '#4361EE';

/** The previous default accent, saved on older orgs; treat it as "no brand colour set". */
const LEGACY_DEFAULT = '#e85d3f';

/** An org's white-label colour, or the default accent when unset or still the old default. */
export function resolveBrandColor(color: string | null | undefined): string {
  const c = color?.trim() ?? '';
  if (!c || c.toLowerCase() === LEGACY_DEFAULT) return DEFAULT_ACCENT;
  return c;
}
