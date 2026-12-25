import { and, desc, eq, gte, lte, sql } from 'drizzle-orm';
import {
  fetchGa4Breakdowns,
  fetchGscBreakdowns,
  resolveProjectCredential,
} from '@seo/providers';
import { withTenantContext } from '@seo/db';
import { gscDailyMetrics, gscDimensionDaily, gscSiteDaily, projects } from '@seo/db/schema';
import type { SessionContext } from './rbac';
import { latestGa4Date, latestGscDate, rangeEnding } from './google-windows';

/**
 * Stored Search Console tables for the overview, using the same "Last 28 days"
 * window as Search Console (ending on the latest day with data).
 */
export async function loadDbAnalyticsVisuals(ctx: SessionContext, projectId: string) {
  return withTenantContext(
    { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
    async (tx) => {
      const [project] = await tx
        .select({
          id: projects.id,
          normalizedDomain: projects.normalizedDomain,
          targetCountry: projects.targetCountry,
          gscPropertyUri: projects.gscPropertyUri,
          ga4PropertyId: projects.ga4PropertyId,
        })
        .from(projects)
        .where(eq(projects.id, projectId));
      if (!project) return null;

      const gscRange = rangeEnding(await latestGscDate(tx, projectId), 28);
      const ga4Range = rangeEnding(await latestGa4Date(tx, projectId), 28);
      const startDate = gscRange.start;

      // Queries and pages exactly as the Search Console tables report them.
      // Position is impression-weighted, which is how Google averages it.
      async function topByDimension(dimension: 'query' | 'page') {
        return tx
          .select({
            key: gscDimensionDaily.dimensionValue,
            clicks: sql<number>`COALESCE(SUM(${gscDimensionDaily.clicks}), 0)::int`,
            impressions: sql<number>`COALESCE(SUM(${gscDimensionDaily.impressions}), 0)::int`,
            avgPosition: sql<number>`COALESCE(ROUND((SUM(${gscDimensionDaily.avgPosition} * ${gscDimensionDaily.impressions}) / NULLIF(SUM(${gscDimensionDaily.impressions}), 0))::numeric, 1), 0)::float`,
          })
          .from(gscDimensionDaily)
          .where(
            and(
              eq(gscDimensionDaily.projectId, projectId),
              eq(gscDimensionDaily.dimension, dimension),
              gte(gscDimensionDaily.metricDate, gscRange.start),
              lte(gscDimensionDaily.metricDate, gscRange.end)
            )
          )
          .groupBy(gscDimensionDaily.dimensionValue)
          .orderBy(desc(sql`SUM(${gscDimensionDaily.impressions})`), desc(sql`SUM(${gscDimensionDaily.clicks})`))
          .limit(8);
      }

      // Fallback for projects synced before per-dimension totals existed.
      async function legacyTop(column: typeof gscDailyMetrics.query | typeof gscDailyMetrics.page) {
        return tx
          .select({
            key: column,
            clicks: sql<number>`COALESCE(SUM(${gscDailyMetrics.clicks}), 0)::int`,
            impressions: sql<number>`COALESCE(SUM(${gscDailyMetrics.impressions}), 0)::int`,
            avgPosition: sql<number>`COALESCE(ROUND((SUM(${gscDailyMetrics.avgPosition} * ${gscDailyMetrics.impressions}) / NULLIF(SUM(${gscDailyMetrics.impressions}), 0))::numeric, 1), 0)::float`,
          })
          .from(gscDailyMetrics)
          .where(
            and(
              eq(gscDailyMetrics.projectId, projectId),
              gte(gscDailyMetrics.metricDate, gscRange.start),
              lte(gscDailyMetrics.metricDate, gscRange.end)
            )
          )
          .groupBy(column)
          .orderBy(desc(sql`SUM(${gscDailyMetrics.impressions})`))
          .limit(8);
      }

      let queryRows = await topByDimension('query');
      let pageRows = await topByDimension('page');
      if (queryRows.length === 0) queryRows = await legacyTop(gscDailyMetrics.query);
      if (pageRows.length === 0) pageRows = await legacyTop(gscDailyMetrics.page);

      const topQueries = queryRows.map((r) => ({ query: r.key, clicks: r.clicks, impressions: r.impressions, avgPosition: r.avgPosition }));
      const topPages = pageRows.map((r) => ({ page: r.key, clicks: r.clicks, impressions: r.impressions, avgPosition: r.avgPosition }));

      // Stored Search Console country totals (include anonymised queries).
      const countries = await tx
        .select({
          code: gscSiteDaily.country,
          clicks: sql<number>`COALESCE(SUM(${gscSiteDaily.clicks}), 0)::int`,
          impressions: sql<number>`COALESCE(SUM(${gscSiteDaily.impressions}), 0)::int`,
        })
        .from(gscSiteDaily)
        .where(
          and(
            eq(gscSiteDaily.projectId, projectId),
            sql`${gscSiteDaily.country} <> '*'`,
            gte(gscSiteDaily.metricDate, gscRange.start),
            lte(gscSiteDaily.metricDate, gscRange.end)
          )
        )
        .groupBy(gscSiteDaily.country)
        .orderBy(desc(sql`SUM(${gscSiteDaily.impressions})`))
        .limit(25);

      return { project, topQueries, topPages, countries, startDate, gscRange, ga4Range };
    }
  );
}

const breakdownCache = new Map<
  string,
  {
    expiresAt: number;
    payload: {
      channels: Array<{ key: string; sessions: number; conversions: number }>;
      countries: Array<{
        country: string;
        code?: string;
        clicks?: number;
        impressions?: number;
        sessions?: number;
        conversions?: number;
      }>;
      devices: Array<{ key: string; value: number }>;
      liveSourceNote: string;
    };
  }
>();

/**
 * Shared $0 1st-party GSC + GA4 breakdown loader used by both the Agency live view
 * and the Client Portal publication snapshot (spec 14).
 */
export async function loadAnalyticsVisualsWithBreakdowns(
  ctx: SessionContext,
  projectId: string
) {
  const dbData = await loadDbAnalyticsVisuals(ctx, projectId);
  if (!dbData) return null;

  const cached = breakdownCache.get(projectId);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      dbData,
      topQueries: dbData.topQueries,
      topPages: dbData.topPages,
      ...cached.payload,
    };
  }

  const gscStart = dbData.gscRange.start;
  const gscEnd = dbData.gscRange.end;

  let channels: Array<{ key: string; sessions: number; conversions: number }> = [];
  const countriesMap = new Map<
    string,
    {
      country: string;
      code?: string;
      clicks?: number;
      impressions?: number;
      sessions?: number;
      conversions?: number;
    }
  >();
  let devices: Array<{ key: string; value: number }> = [];
  const notes: string[] = [];

  for (const c of dbData.countries) {
    countriesMap.set(c.code.toLowerCase(), {
      country: c.code,
      code: c.code,
      clicks: c.clicks,
      impressions: c.impressions,
    });
  }

  if (dbData.project.gscPropertyUri) {
    try {
      const cred = await resolveProjectCredential(projectId, 'google_gsc');
      if (cred && cred.authType !== 'api_key') {
        const gsc = await fetchGscBreakdowns({
          gscPropertyUri: dbData.project.gscPropertyUri,
          accessToken: cred.accessToken,
          startDate: gscStart,
          endDate: gscEnd,
        });
        for (const c of gsc.countries) {
          countriesMap.set(c.key.toLowerCase(), {
            country: c.key,
            code: c.key,
            clicks: c.clicks,
            impressions: c.impressions,
          });
        }
        if (devices.length === 0) {
          devices = gsc.devices.map((d) => ({
            key: d.key.toLowerCase(),
            value: d.impressions,
          }));
        }
        notes.push('Live GSC country/device');
      }
    } catch {
      // Non-fatal graceful fallback
    }
  }

  if (dbData.project.ga4PropertyId) {
    try {
      const cred = await resolveProjectCredential(projectId, 'google_ga4');
      if (cred && cred.authType !== 'api_key') {
        const ga4 = await fetchGa4Breakdowns({
          ga4PropertyId: dbData.project.ga4PropertyId,
          accessToken: cred.accessToken,
          startDate: '28daysAgo',
          endDate: 'yesterday',
        });
        channels = ga4.channels;
        for (const c of ga4.countries) {
          const k = c.key.toLowerCase();
          const existing = countriesMap.get(k);
          if (existing) {
            existing.sessions = c.sessions;
            existing.conversions = c.conversions;
          } else {
            countriesMap.set(k, {
              country: c.key,
              sessions: c.sessions,
              conversions: c.conversions,
            });
          }
        }
        if (ga4.devices.length > 0) {
          devices = ga4.devices.map((d) => ({ key: d.key, value: d.sessions }));
        }
        notes.push('Live GA4 channels/geo');
      }
    } catch {
      // Non-fatal graceful fallback
    }
  }

  const countries = [...countriesMap.values()].filter(
    (c) => !/^\(not set\)$|^unknown$|^zzz$/i.test(String(c.country).trim())
  );
  const payload = {
    channels,
    countries:
      countries.length > 0
        ? countries
        : [
            {
              country: dbData.project.targetCountry,
              code: dbData.project.targetCountry,
              clicks: dbData.topQueries.reduce((s, q) => s + q.clicks, 0),
              impressions: dbData.topQueries.reduce((s, q) => s + q.impressions, 0),
            },
          ],
    devices,
    liveSourceNote:
      notes.length > 1
        ? 'Search Console clicks and GA4 sessions by country, last 28 days.'
        : notes.length === 1 && notes[0]?.includes('GA4')
          ? 'GA4 sessions by country, last 28 days.'
          : 'Search Console clicks by country, last 28 days.',
  };

  breakdownCache.set(projectId, {
    expiresAt: Date.now() + 15 * 60 * 1000,
    payload,
  });

  return {
    dbData,
    topQueries: dbData.topQueries,
    topPages: dbData.topPages,
    ...payload,
  };
}
