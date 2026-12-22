import { z } from 'zod';
import { fetchWithRetry, ProviderHttpError } from '../http.js';

/**
 * CrUX History API: ~25 weekly p75 values (28-day rolling windows) of real-user
 * Core Web Vitals for an origin or URL. Same API key as CrUX / PageSpeed. Free.
 * Sites with too little Chrome traffic return 404 → { available: false }.
 */
const DateSchema = z.object({ year: z.number(), month: z.number(), day: z.number() });
const num = z.union([z.number(), z.string()]).nullable().transform((v) => (v === null ? null : Number(v)));

const HistoryResponseSchema = z.object({
  record: z.object({
    metrics: z
      .record(
        z
          .object({
            percentilesTimeseries: z.object({ p75s: z.array(num).default([]) }).optional(),
          })
          .passthrough()
      )
      .default({}),
    collectionPeriods: z.array(z.object({ firstDate: DateSchema, lastDate: DateSchema })).default([]),
  }),
});

export interface CruxHistory {
  target: string;
  formFactor: string;
  available: boolean;
  /** Last day of each 28-day window, oldest → newest (YYYY-MM-DD). */
  periods: string[];
  lcpMs: Array<number | null>;
  inpMs: Array<number | null>;
  cls: Array<number | null>;
  ttfbMs: Array<number | null>;
}

const iso = (d: z.infer<typeof DateSchema>) =>
  `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;

export async function fetchCruxHistory(params: {
  origin?: string;
  url?: string;
  formFactor?: 'PHONE' | 'DESKTOP' | 'TABLET' | 'ALL';
}): Promise<CruxHistory> {
  const target = params.url ?? params.origin ?? '';
  const formFactor = params.formFactor ?? 'PHONE';
  const empty: CruxHistory = { target, formFactor, available: false, periods: [], lcpMs: [], inpMs: [], cls: [], ttfbMs: [] };

  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    const periods = Array.from({ length: 6 }, (_, i) => `2026-0${i + 1}-28`);
    return { target, formFactor, available: true, periods, lcpMs: [3100, 2900, 2800, 2600, 2500, 2400], inpMs: [260, 240, 230, 210, 200, 190], cls: [0.12, 0.11, 0.1, 0.08, 0.07, 0.06], ttfbMs: [900, 880, 850, 800, 780, 760] };
  }

  const apiKey = (process.env.CRUX_API_KEY || process.env.PAGESPEED_API_KEY || '').trim();
  if (!apiKey) throw new Error('CRUX_API_KEY or PAGESPEED_API_KEY is not set');

  const body: Record<string, unknown> = {
    metrics: ['largest_contentful_paint', 'interaction_to_next_paint', 'cumulative_layout_shift', 'experimental_time_to_first_byte'],
  };
  if (params.url) body.url = params.url;
  else body.origin = params.origin;
  if (formFactor !== 'ALL') body.formFactor = formFactor;

  try {
    const res = await fetchWithRetry(
      `https://chromeuxreport.googleapis.com/v1/records:queryHistoryRecord?key=${encodeURIComponent(apiKey)}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
      { timeoutMs: 20_000, maxRetries: 1 }
    );
    const parsed = HistoryResponseSchema.parse(await res.json());
    const m = parsed.record.metrics;
    const series = (key: string) => m[key]?.percentilesTimeseries?.p75s ?? [];
    return {
      target,
      formFactor,
      available: true,
      periods: parsed.record.collectionPeriods.map((p) => iso(p.lastDate)),
      lcpMs: series('largest_contentful_paint'),
      inpMs: series('interaction_to_next_paint'),
      cls: series('cumulative_layout_shift'),
      ttfbMs: series('experimental_time_to_first_byte'),
    };
  } catch (err) {
    if (err instanceof ProviderHttpError && err.status === 404) return empty;
    throw err;
  }
}
