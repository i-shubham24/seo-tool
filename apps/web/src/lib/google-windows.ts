import { eq, sql } from 'drizzle-orm';
import type { Database } from '@seo/db';
import { ga4DailyMetrics, gscDailyMetrics, gscSiteDaily } from '@seo/db/schema';

/**
 * Date windows that match what the Google screens show:
 * - Search Console "Last 28 days" ends on the latest day that has data (fresh data included).
 * - GA4 "Last 28 days" ends yesterday in the property's time zone.
 */
export function shiftIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function utcDaysAgo(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

export interface IsoRange {
  start: string;
  end: string;
}

/** `days`-long range ending on `end`, shifted back by `periodsBack` whole periods. */
export function rangeEnding(end: string, days: number, periodsBack = 0): IsoRange {
  const e = shiftIso(end, -days * periodsBack);
  return { start: shiftIso(e, -(days - 1)), end: e };
}

/** Latest Search Console day stored for the project. */
export async function latestGscDate(tx: Database, projectId: string): Promise<string> {
  const [site] = await tx
    .select({ d: sql<string | null>`MAX(${gscSiteDaily.metricDate})::text` })
    .from(gscSiteDaily)
    .where(eq(gscSiteDaily.projectId, projectId));
  if (site?.d) return site.d;
  const [q] = await tx
    .select({ d: sql<string | null>`MAX(${gscDailyMetrics.metricDate})::text` })
    .from(gscDailyMetrics)
    .where(eq(gscDailyMetrics.projectId, projectId));
  return q?.d ?? utcDaysAgo(2);
}

/**
 * Last complete GA4 day. Sync stops at the property's "yesterday", so the stored maximum
 * is that day; UTC yesterday covers days with no organic sessions (no row returned).
 */
export async function latestGa4Date(tx: Database, projectId: string): Promise<string> {
  const [row] = await tx
    .select({ d: sql<string | null>`MAX(${ga4DailyMetrics.metricDate})::text` })
    .from(ga4DailyMetrics)
    .where(eq(ga4DailyMetrics.projectId, projectId));
  const utcYesterday = utcDaysAgo(1);
  return row?.d && row.d > utcYesterday ? row.d : utcYesterday;
}
