import { z } from 'zod';
import { fetchWithRetry } from '../http.js';

export const CruxHistogramSchema = z.object({
  goodPct: z.number().min(0).max(100),
  needsImprovementPct: z.number().min(0).max(100),
  poorPct: z.number().min(0).max(100),
});

export const CruxMetricSchema = z.object({
  p75: z.number().nonnegative().nullable(),
  rating: z.enum(['good', 'needs-improvement', 'poor', 'unknown']),
  histogram: CruxHistogramSchema.nullable(),
});

export const CruxFieldReportSchema = z.object({
  target: z.string().url(),
  formFactor: z.enum(['PHONE', 'DESKTOP', 'TABLET', 'ALL']),
  available: z.boolean(),
  collectionStart: z.string().nullable(),
  collectionEnd: z.string().nullable(),
  lcpMs: CruxMetricSchema,
  inpMs: CruxMetricSchema,
  cls: CruxMetricSchema,
  fcpMs: CruxMetricSchema,
  ttfbMs: CruxMetricSchema,
  note: z.string().nullable().optional(),
});

export type CruxFieldReport = z.infer<typeof CruxFieldReportSchema>;

const RawCruxMetricSchema = z.object({
  histogram: z
    .array(
      z.object({
        start: z.union([z.number(), z.string()]).optional(),
        end: z.union([z.number(), z.string()]).optional(),
        density: z.number().optional(),
      })
    )
    .optional(),
  percentiles: z
    .object({
      p75: z.union([z.number(), z.string()]).optional(),
    })
    .optional(),
});

const RawCruxResponseSchema = z.object({
  record: z.object({
    key: z.object({
      origin: z.string().optional(),
      url: z.string().optional(),
      formFactor: z.string().optional(),
    }),
    metrics: z.record(RawCruxMetricSchema).default({}),
    collectionPeriod: z
      .object({
        firstDate: z
          .object({ year: z.number(), month: z.number(), day: z.number() })
          .optional(),
        lastDate: z
          .object({ year: z.number(), month: z.number(), day: z.number() })
          .optional(),
      })
      .optional(),
  }),
});

function formatCruxDate(
  d?: { year: number; month: number; day: number }
): string | null {
  if (!d) return null;
  const m = String(d.month).padStart(2, '0');
  const day = String(d.day).padStart(2, '0');
  return `${d.year}-${m}-${day}`;
}

function classifyMetric(
  p75: number | null,
  goodMax: number,
  poorMin: number
): 'good' | 'needs-improvement' | 'poor' | 'unknown' {
  if (p75 === null) return 'unknown';
  if (p75 <= goodMax) return 'good';
  if (p75 <= poorMin) return 'needs-improvement';
  return 'poor';
}

function parseCruxMetric(
  raw: z.infer<typeof RawCruxMetricSchema> | undefined,
  goodMax: number,
  poorMin: number
) {
  const rawP75 = raw?.percentiles?.p75;
  const p75 = rawP75 !== undefined ? Number(rawP75) : null;
  const safeP75 = p75 !== null && Number.isFinite(p75) ? p75 : null;

  let histogram: z.infer<typeof CruxHistogramSchema> | null = null;
  if (raw?.histogram && raw.histogram.length >= 3) {
    histogram = {
      goodPct: Number(((raw.histogram[0]?.density ?? 0) * 100).toFixed(1)),
      needsImprovementPct: Number(((raw.histogram[1]?.density ?? 0) * 100).toFixed(1)),
      poorPct: Number(((raw.histogram[2]?.density ?? 0) * 100).toFixed(1)),
    };
  }

  return {
    p75: safeP75,
    rating: classifyMetric(safeP75, goodMax, poorMin),
    histogram,
  };
}

export function normalizeCruxResponse(
  raw: unknown,
  fallbackTarget: string,
  formFactor: 'PHONE' | 'DESKTOP' | 'TABLET' | 'ALL' = 'PHONE'
): CruxFieldReport {
  const parsed = RawCruxResponseSchema.parse(raw);
  const m = parsed.record.metrics;

  return CruxFieldReportSchema.parse({
    target: parsed.record.key.url ?? parsed.record.key.origin ?? fallbackTarget,
    formFactor,
    available: true,
    collectionStart: formatCruxDate(parsed.record.collectionPeriod?.firstDate),
    collectionEnd: formatCruxDate(parsed.record.collectionPeriod?.lastDate),
    lcpMs: parseCruxMetric(m.largest_contentful_paint, 2500, 4000),
    inpMs: parseCruxMetric(m.interaction_to_next_paint, 200, 500),
    cls: parseCruxMetric(m.cumulative_layout_shift, 0.1, 0.25),
    fcpMs: parseCruxMetric(m.first_contentful_paint, 1800, 3000),
    ttfbMs: parseCruxMetric(m.experimental_time_to_first_byte, 800, 1800),
  });
}

function emptyCruxReport(
  target: string,
  formFactor: 'PHONE' | 'DESKTOP' | 'TABLET' | 'ALL',
  note: string
): CruxFieldReport {
  const empty = { p75: null, rating: 'unknown' as const, histogram: null };
  return CruxFieldReportSchema.parse({
    target,
    formFactor,
    available: false,
    collectionStart: null,
    collectionEnd: null,
    lcpMs: empty,
    inpMs: empty,
    cls: empty,
    fcpMs: empty,
    ttfbMs: empty,
    note,
  });
}

/**
 * Free Google Chrome UX Report (CrUX) API — real-world 28-day field CWV.
 * Reuses CRUX_API_KEY or PAGESPEED_API_KEY (enable Chrome UX Report API in GCP).
 */
export async function fetchCruxFieldReport(
  targetUrlOrOrigin: string,
  options: { formFactor?: 'PHONE' | 'DESKTOP' | 'TABLET' | 'ALL'; mode?: 'origin' | 'url' } = {}
): Promise<CruxFieldReport> {
  const formFactor = options.formFactor ?? 'PHONE';
  const mode = options.mode ?? 'origin';
  const parsedUrl = new URL(targetUrlOrOrigin);
  const target = mode === 'origin' ? parsedUrl.origin : parsedUrl.toString();

  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    return CruxFieldReportSchema.parse({
      target,
      formFactor,
      available: true,
      collectionStart: '2026-11-20',
      collectionEnd: '2026-12-17',
      lcpMs: { p75: 2200, rating: 'good', histogram: { goodPct: 78.2, needsImprovementPct: 14.5, poorPct: 7.3 } },
      inpMs: { p75: 145, rating: 'good', histogram: { goodPct: 86.1, needsImprovementPct: 9.8, poorPct: 4.1 } },
      cls: { p75: 0.04, rating: 'good', histogram: { goodPct: 91.0, needsImprovementPct: 6.2, poorPct: 2.8 } },
      fcpMs: { p75: 1420, rating: 'good', histogram: { goodPct: 82.4, needsImprovementPct: 12.1, poorPct: 5.5 } },
      ttfbMs: { p75: 540, rating: 'good', histogram: { goodPct: 74.0, needsImprovementPct: 18.2, poorPct: 7.8 } },
      note: 'Mock CrUX field report (MOCK_FREE_PROVIDERS=true).',
    });
  }

  const apiKey = (process.env.CRUX_API_KEY || process.env.PAGESPEED_API_KEY || '').trim();
  if (!apiKey) {
    return emptyCruxReport(
      target,
      formFactor,
      'Set CRUX_API_KEY or PAGESPEED_API_KEY (and enable Chrome UX Report API in Google Cloud Console).'
    );
  }

  const endpoint = `https://chromeuxreport.googleapis.com/v1/records:queryRecord?key=${encodeURIComponent(apiKey)}`;
  const payload: Record<string, unknown> =
    mode === 'origin' ? { origin: target } : { url: target };
  if (formFactor !== 'ALL') {
    payload.formFactor = formFactor;
  }

  try {
    const res = await fetchWithRetry(
      endpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      { timeoutMs: 15_000, maxRetries: 1 }
    );
    return normalizeCruxResponse(await res.json(), target, formFactor);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('404')) {
      return emptyCruxReport(
        target,
        formFactor,
        'Insufficient Chrome real-user traffic yet for CrUX field data on this target.'
      );
    }
    if (msg.includes('403')) {
      return emptyCruxReport(
        target,
        formFactor,
        'Enable Chrome UX Report API on your Google Cloud project to pull live field CWV.'
      );
    }
    throw err;
  }
}
