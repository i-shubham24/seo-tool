'use client';

import { useMemo, useState } from 'react';
import { Globe2 } from 'lucide-react';

export interface GeoMarkerDatum {
  country: string;
  code?: string;
  clicks?: number;
  impressions?: number;
  sessions?: number;
  conversions?: number;
  label?: string;
}

// Approximate equirectangular coordinates (lon, lat) projected onto a 640×300 SVG canvas
const COUNTRY_COORDS: Record<string, { name: string; lon: number; lat: number }> = {
  aus: { name: 'Australia', lon: 134, lat: -25 },
  au: { name: 'Australia', lon: 134, lat: -25 },
  australia: { name: 'Australia', lon: 134, lat: -25 },
  nzl: { name: 'New Zealand', lon: 173, lat: -41 },
  nz: { name: 'New Zealand', lon: 173, lat: -41 },
  'new zealand': { name: 'New Zealand', lon: 173, lat: -41 },
  usa: { name: 'United States', lon: -98, lat: 39 },
  us: { name: 'United States', lon: -98, lat: 39 },
  'united states': { name: 'United States', lon: -98, lat: 39 },
  can: { name: 'Canada', lon: -106, lat: 56 },
  ca: { name: 'Canada', lon: -106, lat: 56 },
  canada: { name: 'Canada', lon: -106, lat: 56 },
  gbr: { name: 'United Kingdom', lon: -2, lat: 54 },
  gb: { name: 'United Kingdom', lon: -2, lat: 54 },
  uk: { name: 'United Kingdom', lon: -2, lat: 54 },
  'united kingdom': { name: 'United Kingdom', lon: -2, lat: 54 },
  ind: { name: 'India', lon: 79, lat: 21 },
  in: { name: 'India', lon: 79, lat: 21 },
  india: { name: 'India', lon: 79, lat: 21 },
  deu: { name: 'Germany', lon: 10, lat: 51 },
  de: { name: 'Germany', lon: 10, lat: 51 },
  germany: { name: 'Germany', lon: 10, lat: 51 },
  fra: { name: 'France', lon: 2, lat: 47 },
  fr: { name: 'France', lon: 2, lat: 47 },
  france: { name: 'France', lon: 2, lat: 47 },
  sgp: { name: 'Singapore', lon: 104, lat: 1.3 },
  sg: { name: 'Singapore', lon: 104, lat: 1.3 },
  singapore: { name: 'Singapore', lon: 104, lat: 1.3 },
  jpn: { name: 'Japan', lon: 138, lat: 36 },
  jp: { name: 'Japan', lon: 138, lat: 36 },
  japan: { name: 'Japan', lon: 138, lat: 36 },
  zaf: { name: 'South Africa', lon: 24, lat: -29 },
  za: { name: 'South Africa', lon: 24, lat: -29 },
  'south africa': { name: 'South Africa', lon: 24, lat: -29 },
  are: { name: 'UAE', lon: 54, lat: 24 },
  ae: { name: 'UAE', lon: 54, lat: 24 },
  'united arab emirates': { name: 'UAE', lon: 54, lat: 24 },
  bra: { name: 'Brazil', lon: -51, lat: -14 },
  br: { name: 'Brazil', lon: -51, lat: -14 },
  brazil: { name: 'Brazil', lon: -51, lat: -14 },
  nld: { name: 'Netherlands', lon: 5.5, lat: 52 },
  nl: { name: 'Netherlands', lon: 5.5, lat: 52 },
  netherlands: { name: 'Netherlands', lon: 5.5, lat: 52 },
  irl: { name: 'Ireland', lon: -8, lat: 53 },
  ie: { name: 'Ireland', lon: -8, lat: 53 },
  ireland: { name: 'Ireland', lon: -8, lat: 53 },
  pak: { name: 'Pakistan', lon: 69, lat: 30 },
  phl: { name: 'Philippines', lon: 122, lat: 12 },
  mys: { name: 'Malaysia', lon: 102, lat: 4 },
  idn: { name: 'Indonesia', lon: 114, lat: -2 },
  chn: { name: 'China', lon: 104, lat: 35 },
  esp: { name: 'Spain', lon: -4, lat: 40 },
  ita: { name: 'Italy', lon: 12, lat: 42 },
  mex: { name: 'Mexico', lon: -102, lat: 23 },
};

function project(lon: number, lat: number, w = 640, h = 300) {
  const x = ((lon + 180) / 360) * w;
  const y = ((90 - lat) / 180) * h;
  return { x, y };
}

// Clean, lightweight simplified continent silhouettes (equirectangular 640×300)
const CONTINENT_PATHS = [
  // North America
  'M62,48 L120,38 L178,42 L208,65 L196,90 L165,105 L155,126 L138,136 L128,150 L114,132 L85,112 L68,84 Z',
  // Greenland
  'M206,22 L248,20 L256,42 L226,56 L204,44 Z',
  // South America
  'M158,152 L196,158 L220,186 L208,224 L186,258 L172,262 L166,220 L150,188 Z',
  // Europe
  'M296,46 L338,40 L372,48 L368,78 L342,92 L308,94 L292,76 Z',
  // Africa
  'M294,104 L344,100 L378,124 L374,166 L354,218 L328,228 L314,194 L298,156 L282,130 Z',
  // Asia
  'M368,44 L452,36 L546,48 L566,86 L542,116 L496,144 L468,162 L442,144 L406,138 L374,114 Z',
  // India peninsula detail
  'M442,116 L464,116 L466,148 L452,162 L440,142 Z',
  // Japan / SEA islands
  'M540,94 L554,96 L552,112 L540,108 Z M496,152 L528,156 L532,168 L502,166 Z',
  // Australia
  'M508,196 L562,188 L588,214 L574,244 L536,246 L508,228 Z',
  // New Zealand
  'M602,240 L612,236 L610,256 L598,260 Z',
];

export function WorldTrafficMap({
  title = 'Global Traffic & Target Markets',
  subtitle = 'Interactive geographic footprint from synced Search Console & GA4 dimensions',
  data,
  accentColor = '#E85D3F',
}: {
  title?: string;
  subtitle?: string;
  data: GeoMarkerDatum[];
  accentColor?: string;
}) {
  const [hovered, setHovered] = useState<string | null>(null);

  const markers = useMemo(() => {
    const resolved = data
      .map((item) => {
        const key = (item.code || item.country).trim().toLowerCase();
        const coords = COUNTRY_COORDS[key];
        if (!coords) return null;
        const weight =
          (item.clicks ?? 0) + (item.sessions ?? 0) + (item.impressions ?? 0) / 50;
        const { x, y } = project(coords.lon, coords.lat);
        return {
          ...item,
          key,
          displayName: item.label || coords.name,
          x,
          y,
          weight: Math.max(weight, 1),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => b.weight - a.weight);

    const maxWeight = Math.max(...resolved.map((m) => m.weight), 1);
    return resolved.map((m) => ({
      ...m,
      radius: 5 + Math.sqrt(m.weight / maxWeight) * 11,
    }));
  }, [data]);

  const active =
    markers.find((m) => m.key === hovered) ?? markers[0] ?? null;

  return (
    <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[#111827] flex items-center gap-1.5">
            <Globe2 className="w-4 h-4 text-[#E85D3F]" />
            <span>{title}</span>
          </h3>
          <p className="text-xs text-[#6B7280] mt-0.5">{subtitle}</p>
        </div>
        {active && (
          <div className="px-3 py-1.5 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] text-xs tabular-nums flex items-center gap-2.5">
            <span className="font-semibold text-[#111827]">{active.displayName}</span>
            {active.clicks !== undefined && (
              <span style={{ color: accentColor }}>{active.clicks.toLocaleString()} clicks</span>
            )}
            {active.impressions !== undefined && (
              <span className="text-[#4F7CAC]">{active.impressions.toLocaleString()} impr</span>
            )}
            {active.sessions !== undefined && (
              <span className="text-[#059669]">{active.sessions.toLocaleString()} sess</span>
            )}
          </div>
        )}
      </div>

      <div className="relative rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] overflow-hidden p-2">
        <svg
          viewBox="0 0 640 280"
          className="w-full h-56 sm:h-64 block"
          role="img"
          aria-label="Global traffic distribution map"
        >
          {/* Subtle latitude/longitude graticule */}
          {[70, 140, 210].map((y) => (
            <line
              key={`lat-${y}`}
              x1={0}
              x2={640}
              y1={y}
              y2={y}
              stroke="#E6E8EC"
              strokeWidth={0.75}
              strokeDasharray="3 4"
            />
          ))}
          {[160, 320, 480].map((x) => (
            <line
              key={`lon-${x}`}
              x1={x}
              x2={x}
              y1={0}
              y2={280}
              stroke="#E6E8EC"
              strokeWidth={0.75}
              strokeDasharray="3 4"
            />
          ))}

          {/* Simplified world continents */}
          <g className="fill-[#E5E7EB] dark:fill-[#1e293b] stroke-[#CBD5E1] dark:stroke-[#334155]" strokeWidth={0.8}>
            {CONTINENT_PATHS.map((d, i) => (
              <path key={i} d={d} />
            ))}
          </g>

          {/* Interactive country bubbles */}
          {markers.map((m) => {
            const isSel = active?.key === m.key;
            return (
              <g
                key={m.key}
                onMouseEnter={() => setHovered(m.key)}
                className="cursor-pointer"
              >
                <circle
                  cx={m.x}
                  cy={m.y}
                  r={m.radius + 5}
                  fill={accentColor}
                  opacity={isSel ? 0.25 : 0.12}
                />
                <circle
                  cx={m.x}
                  cy={m.y}
                  r={m.radius}
                  fill={accentColor}
                  opacity={isSel ? 0.95 : 0.78}
                  stroke="#FFFFFF"
                  strokeWidth={1.5}
                />
              </g>
            );
          })}
        </svg>
      </div>

      {markers.length > 0 && (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
          {markers.slice(0, 6).map((m) => (
            <button
              key={m.key}
              type="button"
              onMouseEnter={() => setHovered(m.key)}
              onClick={() => setHovered(m.key)}
              className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] hover:border-[#E85D3F]/50 text-left cursor-pointer"
            >
              <span className="font-medium text-[#111827] truncate">{m.displayName}</span>
              <span className="text-[#6B7280] tabular-nums shrink-0">
                {m.clicks !== undefined
                  ? `${m.clicks.toLocaleString()} clk`
                  : m.sessions !== undefined
                    ? `${m.sessions.toLocaleString()} sess`
                    : `${(m.impressions ?? 0).toLocaleString()} impr`}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
