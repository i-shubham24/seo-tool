import { NextResponse } from 'next/server';
import {
  fetchGa4Breakdowns,
  fetchGscBreakdowns,
  resolveProjectCredential,
} from '@seo/providers';
import { loadDbAnalyticsVisuals } from '@/lib/analytics-visuals';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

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

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);

    const dbData = await loadDbAnalyticsVisuals(ctx, projectId);
    if (!dbData) throw new AuthError(404, 'Project not found');

    const cached = breakdownCache.get(projectId);
    if (cached && cached.expiresAt > Date.now()) {
      return NextResponse.json({
        topQueries: dbData.topQueries,
        topPages: dbData.topPages,
        ...cached.payload,
      });
    }

    // Same windows as the Google screens: Search Console's last 28 days end on the
    // latest day with data; GA4's end yesterday in the property's own time zone.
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
            devices = gsc.devices.map((d) => ({ key: d.key.toLowerCase(), value: d.impressions }));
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

    // GA4 reports unknown geography as "(not set)"; it is not a country.
    const countries = [...countriesMap.values()].filter(
      (c) => !/^\(not set\)$|^unknown$|^zzz$/i.test(String(c.country).trim())
    );
    const payload = {
      channels,
      countries,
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

    return NextResponse.json({
      topQueries: dbData.topQueries,
      topPages: dbData.topPages,
      ...payload,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
