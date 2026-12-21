'use client';

import { useMemo, useState } from 'react';
import { Globe2 } from 'lucide-react';
import { geoNaturalEarth1, geoPath, geoGraticule10 } from 'd3-geo';
import { feature } from 'topojson-client';
import type { Feature, FeatureCollection, Geometry } from 'geojson';
import type { GeometryCollection, Topology } from 'topojson-specification';
import worldTopo from 'world-atlas/countries-110m.json';

export interface GeoMarkerDatum {
  country: string;
  code?: string;
  clicks?: number;
  impressions?: number;
  sessions?: number;
  conversions?: number;
  label?: string;
}

/**
 * ISO 3166 alpha-3 / alpha-2 → numeric code (world-atlas feature ids).
 * GSC reports alpha-3 lowercase ("usa"); GA4 reports country names.
 */
const ISO: Array<[a3: string, a2: string, num: string, name: string]> = [
  ['usa', 'us', '840', 'United States'],
  ['can', 'ca', '124', 'Canada'],
  ['mex', 'mx', '484', 'Mexico'],
  ['bra', 'br', '076', 'Brazil'],
  ['arg', 'ar', '032', 'Argentina'],
  ['chl', 'cl', '152', 'Chile'],
  ['col', 'co', '170', 'Colombia'],
  ['per', 'pe', '604', 'Peru'],
  ['gbr', 'gb', '826', 'United Kingdom'],
  ['irl', 'ie', '372', 'Ireland'],
  ['fra', 'fr', '250', 'France'],
  ['deu', 'de', '276', 'Germany'],
  ['nld', 'nl', '528', 'Netherlands'],
  ['bel', 'be', '056', 'Belgium'],
  ['che', 'ch', '756', 'Switzerland'],
  ['aut', 'at', '040', 'Austria'],
  ['esp', 'es', '724', 'Spain'],
  ['prt', 'pt', '620', 'Portugal'],
  ['ita', 'it', '380', 'Italy'],
  ['swe', 'se', '752', 'Sweden'],
  ['nor', 'no', '578', 'Norway'],
  ['dnk', 'dk', '208', 'Denmark'],
  ['fin', 'fi', '246', 'Finland'],
  ['pol', 'pl', '616', 'Poland'],
  ['cze', 'cz', '203', 'Czechia'],
  ['grc', 'gr', '300', 'Greece'],
  ['tur', 'tr', '792', 'Turkey'],
  ['rou', 'ro', '642', 'Romania'],
  ['ukr', 'ua', '804', 'Ukraine'],
  ['rus', 'ru', '643', 'Russia'],
  ['are', 'ae', '784', 'United Arab Emirates'],
  ['sau', 'sa', '682', 'Saudi Arabia'],
  ['qat', 'qa', '634', 'Qatar'],
  ['isr', 'il', '376', 'Israel'],
  ['egy', 'eg', '818', 'Egypt'],
  ['nga', 'ng', '566', 'Nigeria'],
  ['ken', 'ke', '404', 'Kenya'],
  ['zaf', 'za', '710', 'South Africa'],
  ['mar', 'ma', '504', 'Morocco'],
  ['ind', 'in', '356', 'India'],
  ['pak', 'pk', '586', 'Pakistan'],
  ['bgd', 'bd', '050', 'Bangladesh'],
  ['lka', 'lk', '144', 'Sri Lanka'],
  ['npl', 'np', '524', 'Nepal'],
  ['chn', 'cn', '156', 'China'],
  ['jpn', 'jp', '392', 'Japan'],
  ['kor', 'kr', '410', 'South Korea'],
  ['twn', 'tw', '158', 'Taiwan'],
  ['hkg', 'hk', '344', 'Hong Kong'],
  ['sgp', 'sg', '702', 'Singapore'],
  ['mys', 'my', '458', 'Malaysia'],
  ['idn', 'id', '360', 'Indonesia'],
  ['phl', 'ph', '608', 'Philippines'],
  ['tha', 'th', '764', 'Thailand'],
  ['vnm', 'vn', '704', 'Vietnam'],
  ['aus', 'au', '036', 'Australia'],
  ['nzl', 'nz', '554', 'New Zealand'],
];

const LOOKUP = new Map<string, { num: string; name: string }>();
for (const [a3, a2, num, name] of ISO) {
  const v = { num, name };
  LOOKUP.set(a3, v);
  LOOKUP.set(a2, v);
  LOOKUP.set(name.toLowerCase(), v);
}
LOOKUP.set('uk', LOOKUP.get('gbr')!);
LOOKUP.set('uae', LOOKUP.get('are')!);
LOOKUP.set('united states of america', LOOKUP.get('usa')!);

const W = 800;
const H = 400;

type CountryFeature = Feature<Geometry, { name: string }>;

const topo = worldTopo as unknown as Topology<{ countries: GeometryCollection<{ name: string }> }>;
const COUNTRIES = (
  feature(topo, topo.objects.countries) as unknown as FeatureCollection<Geometry, { name: string }>
).features.filter((f) => f.properties.name !== 'Antarctica') as CountryFeature[];

const projection = geoNaturalEarth1().fitExtent(
  [
    [4, 4],
    [W - 4, H - 4],
  ],
  { type: 'FeatureCollection', features: COUNTRIES } as FeatureCollection
);
const pathGen = geoPath(projection);
const GRATICULE = pathGen(geoGraticule10()) ?? '';
const COUNTRY_PATHS = COUNTRIES.map((f) => ({
  id: String(f.id ?? ''),
  name: f.properties.name,
  d: pathGen(f) ?? '',
}));

function weightOf(d: GeoMarkerDatum) {
  return (d.clicks ?? 0) + (d.sessions ?? 0) + (d.impressions ?? 0) / 50;
}

export function WorldTrafficMap({
  title = 'Traffic by country',
  subtitle = 'Search Console clicks and GA4 sessions by country.',
  data,
  accentColor = '#E85D3F',
}: {
  title?: string;
  subtitle?: string;
  data: GeoMarkerDatum[];
  accentColor?: string;
}) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const rows = useMemo(() => {
    const byId = new Map<string, GeoMarkerDatum & { id: string; displayName: string; weight: number }>();
    for (const item of data) {
      const key = (item.code || item.country || '').trim().toLowerCase();
      if (!key || key === '(not set)' || key === 'unknown' || key === 'zzz') continue;
      const hit = LOOKUP.get(key) ?? LOOKUP.get(item.country.trim().toLowerCase());
      const id = hit?.num ?? `unmapped:${key}`;
      const prev = byId.get(id);
      const sum = (a?: number, b?: number) =>
        a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0);
      const merged = {
        ...item,
        id,
        displayName: item.label || hit?.name || item.country,
        clicks: sum(prev?.clicks, item.clicks),
        impressions: sum(prev?.impressions, item.impressions),
        sessions: sum(prev?.sessions, item.sessions),
        weight: 0,
      };
      merged.weight = weightOf(merged);
      byId.set(id, merged);
    }
    return [...byId.values()].sort((a, b) => b.weight - a.weight);
  }, [data]);

  const maxWeight = Math.max(...rows.map((r) => r.weight), 1);
  const rowById = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const totalWeight = rows.reduce((s, r) => s + r.weight, 0) || 1;

  const active = (hoveredId && rowById.get(hoveredId)) || rows[0] || null;
  const hoveredName = hoveredId
    ? COUNTRY_PATHS.find((c) => c.id === hoveredId)?.name ?? null
    : null;

  return (
    <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
      <div className="flex flex-wrap items-start justify-between gap-2 mb-4">
        <div>
          <h3 className="text-sm font-semibold text-[#111827] flex items-center gap-1.5">
            <Globe2 className="w-4 h-4 text-[#6B7280]" />
            <span>{title}</span>
          </h3>
          <p className="text-xs text-[#6B7280] mt-0.5">{subtitle}</p>
        </div>
        <div className="px-3 py-1.5 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] text-xs tabular-nums flex items-center gap-2.5 min-h-[30px]">
          {hoveredId && !rowById.get(hoveredId) ? (
            <>
              <span className="font-semibold text-[#111827]">{hoveredName}</span>
              <span className="text-[#9CA3AF]">No traffic</span>
            </>
          ) : active ? (
            <>
              <span className="font-semibold text-[#111827]">{active.displayName}</span>
              {active.clicks !== undefined && (
                <span style={{ color: accentColor }}>{active.clicks.toLocaleString()} clicks</span>
              )}
              {active.impressions !== undefined && (
                <span className="text-[#4F7CAC]">{active.impressions.toLocaleString()} impr.</span>
              )}
              {active.sessions !== undefined && (
                <span className="text-[#059669]">{active.sessions.toLocaleString()} sessions</span>
              )}
            </>
          ) : (
            <span className="text-[#9CA3AF]">No country data yet</span>
          )}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_200px]">
        <div className="relative rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] overflow-hidden">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="w-full h-auto block"
            role="img"
            aria-label="Traffic by country map"
            onMouseLeave={() => setHoveredId(null)}
          >
            <path d={GRATICULE} fill="none" className="stroke-[#EEF0F3] dark:stroke-[#1f2937]" strokeWidth={0.5} />
            {COUNTRY_PATHS.map((c) => {
              const row = rowById.get(c.id);
              const intensity = row ? 0.25 + 0.75 * Math.sqrt(row.weight / maxWeight) : 0;
              const isHover = hoveredId === c.id;
              return (
                <path
                  key={c.id || c.name}
                  d={c.d}
                  onMouseEnter={() => setHoveredId(c.id)}
                  className={
                    row
                      ? 'cursor-pointer'
                      : 'fill-[#E5E7EB] dark:fill-[#243042] stroke-white dark:stroke-[#0f172a]'
                  }
                  style={
                    row
                      ? { fill: accentColor, fillOpacity: intensity, stroke: 'var(--map-stroke, #ffffff)' }
                      : undefined
                  }
                  strokeWidth={isHover ? 1.4 : 0.5}
                  opacity={hoveredId && !isHover && row ? 0.85 : 1}
                >
                  <title>{row ? `${row.displayName}: ${(row.clicks ?? row.sessions ?? 0).toLocaleString()}` : c.name}</title>
                </path>
              );
            })}
          </svg>
          {rows.length > 0 && (
            <div className="absolute left-3 bottom-3 flex items-center gap-1.5 text-[10px] text-[#6B7280] bg-white/90 border border-[#E6E8EC] rounded-lg px-2 py-1">
              <span>Less</span>
              <span
                className="h-1.5 w-16 rounded-full"
                style={{ background: `linear-gradient(90deg, ${accentColor}40, ${accentColor})` }}
              />
              <span>More</span>
            </div>
          )}
        </div>

        <ol className="space-y-1.5 text-xs">
          {rows.length === 0 && (
            <li className="text-[#9CA3AF]">Country data appears after the first Search Console sync.</li>
          )}
          {rows.slice(0, 8).map((r, i) => {
            const share = Math.round((r.weight / totalWeight) * 100);
            return (
              <li
                key={r.id}
                onMouseEnter={() => setHoveredId(r.id)}
                onMouseLeave={() => setHoveredId(null)}
                className={`rounded-lg px-2.5 py-1.5 cursor-default ${
                  hoveredId === r.id ? 'bg-[#F3F4F6]' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[#111827] font-medium">
                    <span className="text-[#9CA3AF] tabular-nums mr-1.5">{i + 1}</span>
                    {r.displayName}
                  </span>
                  <span className="tabular-nums text-[#6B7280]">{share}%</span>
                </div>
                <div className="mt-1 h-1 rounded-full bg-[#F3F4F6] overflow-hidden">
                  <div className="h-full rounded-full" style={{ width: `${share}%`, backgroundColor: accentColor }} />
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
