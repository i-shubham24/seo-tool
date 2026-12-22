import { getAdminDb, type Database } from '@seo/db';
import { apiUsageLedger } from '@seo/db/schema';
import { PAID_COST_ESTIMATES_MICRO_USD } from '../cost-estimates.js';
import { BudgetExceededError, ForbiddenRoleError } from '../errors.js';
import { normalizeDomain } from '../normalize.js';
import { searchSerperMaps, type SerperPlace } from '../paid/serper.js';
import { getRemainingOrgBudgetMicroUsd, type WaterfallCallerRole } from '../waterfall.js';

/**
 * Local map-grid rank scan (heat map) on Serper Maps: the same keyword is searched
 * from N×N points around the business, recording where the business appears in
 * Google Maps results at each point (1–20, or not found).
 */
export interface LocalGridTarget {
  name: string;
  /** Business website domain (best match key). */
  domain?: string | null;
  /** Google Maps CID (exact match key). */
  cid?: string | null;
  lat: number;
  lng: number;
}

export interface LocalGridPoint {
  row: number;
  col: number;
  lat: number;
  lng: number;
  rank: number | null;
  /** Top 3 businesses at this point (who beats you there). */
  top: Array<{ title: string; rank: number; rating: number | null }>;
}

export interface LocalGridScanResult {
  points: LocalGridPoint[];
  avgRank: number | null;
  foundPoints: number;
  top3Points: number;
  costMicroUsd: number;
  /** Businesses most often in the top 3 across the grid. */
  competitors: Array<{ title: string; top3Count: number; avgRank: number }>;
}

interface Ctx {
  db?: Database;
  organizationId: string;
  projectId: string;
  userId?: string | null;
  callerRole: WaterfallCallerRole;
}

const AGENCY_ROLES = new Set<string>(['worker_system', 'agency_super_admin', 'agency_analyst']);

function guardRole(role: WaterfallCallerRole) {
  if (!AGENCY_ROLES.has(role)) {
    throw new ForbiddenRoleError('Client roles have a hard $0 paid API allowance.');
  }
}

function hostOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return normalizeDomain(new URL(url).hostname);
  } catch {
    return null;
  }
}

const simplify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function placeMatchesTarget(place: SerperPlace, target: LocalGridTarget): boolean {
  if (target.cid && place.cid && place.cid === target.cid) return true;
  const domain = target.domain ? normalizeDomain(target.domain) : null;
  const host = hostOf(place.website);
  if (domain && host && (host === domain || host.endsWith(`.${domain}`))) return true;
  return simplify(place.title) === simplify(target.name);
}

/** Grid coordinates: size×size points, spacingKm apart, centred on the business. */
export function buildGrid(lat: number, lng: number, size: number, spacingKm: number) {
  const half = Math.floor(size / 2);
  const dLat = spacingKm / 111.32;
  const dLng = spacingKm / (111.32 * Math.cos((lat * Math.PI) / 180));
  const pts: Array<{ row: number; col: number; lat: number; lng: number }> = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      pts.push({ row: r, col: c, lat: lat + (half - r) * dLat, lng: lng + (c - half) * dLng });
    }
  }
  return pts;
}

async function assertBudget(db: Database, organizationId: string, costMicroUsd: number) {
  const budget = await getRemainingOrgBudgetMicroUsd(db, organizationId);
  if (budget.remainingMicroUsd < costMicroUsd) {
    throw new BudgetExceededError(
      `This scan costs about $${(costMicroUsd / 1e6).toFixed(3)} but only $${(budget.remainingMicroUsd / 1e6).toFixed(3)} of this month's budget is left.`
    );
  }
}

const isMock = () => process.env.MOCK_PAID_PROVIDERS === 'true';

/**
 * Country anchor for business lookups. Without a location Serper Maps biases toward
 * the caller's own location (our server), so search from the target country's centre.
 */
const COUNTRY_ANCHORS: Record<string, { lat: number; lng: number; zoom: number; name: string }> = {
  AU: { lat: -25.27, lng: 133.78, zoom: 4, name: 'Australia' },
  NZ: { lat: -41.0, lng: 174.0, zoom: 5, name: 'New Zealand' },
  US: { lat: 39.5, lng: -98.35, zoom: 4, name: 'USA' },
  CA: { lat: 56.13, lng: -106.35, zoom: 4, name: 'Canada' },
  GB: { lat: 54.0, lng: -2.5, zoom: 5, name: 'UK' },
  UK: { lat: 54.0, lng: -2.5, zoom: 5, name: 'UK' },
  IE: { lat: 53.4, lng: -8.0, zoom: 6, name: 'Ireland' },
  IN: { lat: 22.0, lng: 79.0, zoom: 4, name: 'India' },
  SG: { lat: 1.35, lng: 103.82, zoom: 10, name: 'Singapore' },
  ZA: { lat: -29.0, lng: 24.0, zoom: 5, name: 'South Africa' },
  AE: { lat: 24.0, lng: 54.0, zoom: 6, name: 'United Arab Emirates' },
};

/** Find a business on Google Maps by name (one Maps call). */
export async function findBusinessOnMaps(
  ctx: Ctx & { query: string; country: string; language?: string }
): Promise<SerperPlace[]> {
  guardRole(ctx.callerRole);
  const db = ctx.db ?? getAdminDb();
  await assertBudget(db, ctx.organizationId, PAID_COST_ESTIMATES_MICRO_USD.serper_maps);
  const anchor = COUNTRY_ANCHORS[ctx.country.toUpperCase()];
  const { places, credits } = await searchSerperMaps({
    q: anchor && !ctx.query.toLowerCase().includes(anchor.name.toLowerCase()) ? `${ctx.query}, ${anchor.name}` : ctx.query,
    ...(anchor ? { lat: anchor.lat, lng: anchor.lng, zoom: anchor.zoom } : {}),
    gl: ctx.country,
    hl: ctx.language ?? 'en',
  });
  await db.insert(apiUsageLedger).values({
    organizationId: ctx.organizationId,
    projectId: ctx.projectId,
    userId: ctx.userId ?? null,
    provider: 'serper',
    endpoint: '/maps (business lookup)',
    queueMode: 'live',
    estimatedCostMicroUsd: isMock() ? 0 : credits * 1_000,
    cacheHit: false,
    metadataJson: { query: ctx.query },
  });
  // Prefer listings whose address is in the target country.
  const inCountry = anchor
    ? places.filter((p) => (p.address ?? '').toLowerCase().includes(anchor.name.toLowerCase()))
    : [];
  return (inCountry.length ? inCountry : places).slice(0, 5);
}

export async function runLocalGridScan(
  ctx: Ctx & {
    keyword: string;
    target: LocalGridTarget;
    gridSize: 3 | 5 | 7;
    spacingKm: number;
    country: string;
    language?: string;
    zoom?: number;
  }
): Promise<LocalGridScanResult> {
  guardRole(ctx.callerRole);
  const db = ctx.db ?? getAdminDb();
  const grid = buildGrid(ctx.target.lat, ctx.target.lng, ctx.gridSize, ctx.spacingKm);
  await assertBudget(db, ctx.organizationId, grid.length * PAID_COST_ESTIMATES_MICRO_USD.serper_maps);

  let credits = 0;
  const points: LocalGridPoint[] = new Array(grid.length);
  const tally = new Map<string, { top3: number; ranks: number[] }>();
  let next = 0;
  const worker = async () => {
    while (next < grid.length) {
      const i = next++;
      const g = grid[i]!;
      const res = await searchSerperMaps({
        q: ctx.keyword,
        lat: g.lat,
        lng: g.lng,
        zoom: ctx.zoom ?? 14,
        gl: ctx.country,
        hl: ctx.language ?? 'en',
      });
      credits += res.credits;
      const hit = res.places.find((p) => placeMatchesTarget(p, ctx.target));
      for (const p of res.places) {
        if (placeMatchesTarget(p, ctx.target)) continue;
        const t = tally.get(p.title) ?? { top3: 0, ranks: [] };
        t.ranks.push(p.position);
        if (p.position <= 3) t.top3 += 1;
        tally.set(p.title, t);
      }
      points[i] = {
        ...g,
        rank: hit?.position ?? null,
        top: res.places.slice(0, 3).map((p) => ({ title: p.title, rank: p.position, rating: p.rating ?? null })),
      };
    }
  };
  // 4 concurrent calls: fast, and gentle on the provider.
  await Promise.all(Array.from({ length: Math.min(4, grid.length) }, worker));

  const costMicroUsd = isMock() ? 0 : credits * 1_000;
  await db.insert(apiUsageLedger).values({
    organizationId: ctx.organizationId,
    projectId: ctx.projectId,
    userId: ctx.userId ?? null,
    provider: 'serper',
    endpoint: '/maps (local grid)',
    queueMode: 'live',
    estimatedCostMicroUsd: costMicroUsd,
    cacheHit: false,
    metadataJson: { keyword: ctx.keyword, gridSize: ctx.gridSize, spacingKm: ctx.spacingKm, credits },
  });

  const ranks = points.map((p) => p.rank).filter((r): r is number => r !== null);
  const competitors = [...tally.entries()]
    .map(([title, t]) => ({
      title,
      top3Count: t.top3,
      avgRank: Number((t.ranks.reduce((s, r) => s + r, 0) / t.ranks.length).toFixed(1)),
    }))
    .filter((c) => c.top3Count > 0)
    .sort((a, b) => b.top3Count - a.top3Count || a.avgRank - b.avgRank)
    .slice(0, 5);

  return {
    points,
    avgRank: ranks.length ? Number((ranks.reduce((s, r) => s + r, 0) / ranks.length).toFixed(1)) : null,
    foundPoints: ranks.length,
    top3Points: ranks.filter((r) => r <= 3).length,
    costMicroUsd,
    competitors,
  };
}
