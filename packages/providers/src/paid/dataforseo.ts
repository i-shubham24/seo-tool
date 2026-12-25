import { z } from 'zod';
import { UnsafeEnvConfigError } from '../errors.js';
import { fetchWithRetry } from '../http.js';
import { normalizeDomain } from '../normalize.js';

import serpTaskGetFixture from '../../test/fixtures/dataforseo-serp-task-get.json' with { type: 'json' };
import labsIntersectionFixture from '../../test/fixtures/dataforseo-labs-intersection.json' with { type: 'json' };
import backlinksFixture from '../../test/fixtures/dataforseo-backlinks.json' with { type: 'json' };

export const COUNTRY_TO_LOCATION_CODE: Record<string, number> = {
  US: 2840,
  IN: 2356,
  GB: 2826,
  CA: 2124,
  AU: 2036,
  DE: 2276,
  FR: 2250,
  ES: 2724,
  IT: 2380,
  NL: 2528,
  BR: 2076,
  SG: 2702,
  AE: 2784,
};

export function resolveLocationCode(country: string): number {
  const code = COUNTRY_TO_LOCATION_CODE[country.trim().toUpperCase()];
  if (!code) {
    throw new Error(
      `Unsupported country code for DataForSEO location_code mapping: ${country}`
    );
  }
  return code;
}

export function getDataForSeoBaseUrl(): { baseUrl: string; isSandbox: boolean } {
  const env = process.env.DATAFORSEO_ENV ?? 'sandbox';
  if (env === 'live' && process.env.NODE_ENV === 'test') {
    throw new UnsafeEnvConfigError(
      'SAFETY BLOCK: DATAFORSEO_ENV=live is forbidden while NODE_ENV=test.'
    );
  }
  const isSandbox = env !== 'live';
  return {
    baseUrl: isSandbox
      ? 'https://sandbox.dataforseo.com'
      : 'https://api.dataforseo.com',
    isSandbox,
  };
}

function getAuthHeader(): string {
  const login = process.env.DATAFORSEO_LOGIN;
  const password = process.env.DATAFORSEO_PASSWORD;
  if (!login || !password) {
    throw new Error('DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD are required');
  }
  return `Basic ${Buffer.from(`${login}:${password}`).toString('base64')}`;
}

export const DataForSeoEnvelopeSchema = <T extends z.ZodTypeAny>(resultSchema: T) =>
  z.object({
    status_code: z.number(),
    status_message: z.string(),
    cost: z.number().nonnegative().default(0),
    tasks: z
      .array(
        z.object({
          id: z.string(),
          status_code: z.number(),
          status_message: z.string(),
          cost: z.number().nonnegative().default(0),
          result: z.array(resultSchema).nullable().optional(),
        })
      )
      .default([]),
  });

export async function callDataForSeo<T extends z.ZodTypeAny>(params: {
  path: string;
  method: 'GET' | 'POST';
  body?: unknown;
  resultSchema: T;
  mockFixture?: unknown;
}): Promise<{
  isSandbox: boolean;
  costUsd: number;
  tasks: Array<{ id: string; statusCode: number; result: z.infer<T>[] }>;
}> {
  const { baseUrl, isSandbox } = getDataForSeoBaseUrl();
  const envelopeSchema = DataForSeoEnvelopeSchema(params.resultSchema);

  let rawJson: unknown;
  if (process.env.MOCK_PAID_PROVIDERS === 'true' && params.mockFixture !== undefined) {
    rawJson = params.mockFixture;
  } else {
    const res = await fetchWithRetry(`${baseUrl}${params.path}`, {
      method: params.method,
      headers: {
        Authorization: getAuthHeader(),
        'Content-Type': 'application/json',
      },
      ...(params.body !== undefined ? { body: JSON.stringify(params.body) } : {}),
    });
    rawJson = await res.json();
  }

  const parsed = envelopeSchema.parse(rawJson);
  if (parsed.status_code !== 20000) {
    throw new Error(
      `DataForSEO error ${parsed.status_code}: ${parsed.status_message}`
    );
  }

  const tasks = parsed.tasks.map((t) => {
    if (t.status_code !== 20000 && t.status_code !== 20100) {
      throw new Error(
        `DataForSEO task ${t.id} error ${t.status_code}: ${t.status_message}`
      );
    }
    return {
      id: t.id,
      statusCode: t.status_code,
      result: t.result ?? [],
    };
  });

  return {
    isSandbox,
    costUsd: parsed.cost,
    tasks,
  };
}

// ============================================================================
// 1. Standard Queue SERP ONLY (NO /live/* endpoints permitted)
// ============================================================================

export const SerpTaskInputSchema = z.object({
  keyword: z.string().min(1),
  country: z.string().length(2).default('US'),
  language: z.string().min(2).max(10).default('en'),
  device: z.enum(['desktop', 'mobile']).default('desktop'),
  depth: z
    .union([z.literal(10), z.literal(20), z.literal(50), z.literal(100)])
    .default(20),
  /** City-level location in DataForSEO format, e.g. "Melbourne,Victoria,Australia". */
  locationName: z.string().min(2).max(120).optional(),
  tag: z.string().optional(),
});

export type SerpTaskInput = z.infer<typeof SerpTaskInputSchema>;

const SerpTaskPostResultSchema = z.record(z.unknown());
const TasksReadyResultSchema = z.object({
  id: z.string(),
  tag: z.string().optional(),
});

const SerpTaskGetResultSchema = z.object({
  keyword: z.string().optional(),
  items: z
    .array(
      z
        .object({
          type: z.string(),
          rank_group: z.number().int().optional(),
          rank_absolute: z.number().int().optional(),
          domain: z.string().optional(),
          url: z.string().optional(),
          title: z.string().optional(),
          description: z.string().optional(),
        })
        .passthrough()
    )
    .default([]),
});

export interface SerpOrganicResult {
  rank: number;
  url: string;
  domain: string;
  title: string;
  description: string;
}

export async function postSerpStandardTasks(
  rawTasks: SerpTaskInput[]
): Promise<{
  isSandbox: boolean;
  costUsd: number;
  taskIds: Array<{ taskId: string; keyword: string; tag?: string }>;
}> {
  if (rawTasks.length === 0) {
    return { isSandbox: true, costUsd: 0, taskIds: [] };
  }
  if (rawTasks.length > 100) {
    throw new Error('DataForSEO task_post accepts at most 100 tasks per batch');
  }

  const tasks = rawTasks.map((t) => SerpTaskInputSchema.parse(t));
  const payload = tasks.map((t) => ({
    keyword: t.keyword,
    ...(t.locationName
      ? { location_name: t.locationName }
      : { location_code: resolveLocationCode(t.country) }),
    language_code: t.language.toLowerCase(),
    device: t.device,
    depth: t.depth,
    ...(t.tag ? { tag: t.tag } : {}),
  }));

  if (process.env.MOCK_PAID_PROVIDERS === 'true') {
    const { isSandbox } = getDataForSeoBaseUrl();
    return {
      isSandbox,
      costUsd: tasks.reduce((s, t) => s + (t.depth / 10) * 0.0006, 0),
      taskIds: tasks.map((t, i) => ({
        taskId:
          i === 0
            ? '01234567-89ab-cdef-0123-456789abcdef'
            : `01234567-89ab-cdef-0123-456789abcde${i}`,
        keyword: t.keyword,
        tag: t.tag,
      })),
    };
  }

  const res = await callDataForSeo({
    path: '/v3/serp/google/organic/task_post',
    method: 'POST',
    body: payload,
    resultSchema: SerpTaskPostResultSchema,
  });

  return {
    isSandbox: res.isSandbox,
    costUsd: res.costUsd,
    taskIds: res.tasks.map((t, idx) => ({
      taskId: t.id,
      keyword: tasks[idx]?.keyword ?? '',
      tag: tasks[idx]?.tag,
    })),
  };
}

export async function getReadySerpTasks(): Promise<string[]> {
  if (process.env.MOCK_PAID_PROVIDERS === 'true') {
    return ['01234567-89ab-cdef-0123-456789abcdef'];
  }

  const res = await callDataForSeo({
    path: '/v3/serp/google/organic/tasks_ready',
    method: 'GET',
    resultSchema: TasksReadyResultSchema,
  });

  return res.tasks.flatMap((t) => t.result.map((r) => r.id));
}

export async function fetchSerpStandardResult(taskId: string): Promise<{
  isSandbox: boolean;
  costUsd: number;
  keyword: string;
  organicResults: SerpOrganicResult[];
  serpFeatures: string[];
}> {
  const res = await callDataForSeo({
    path: `/v3/serp/google/organic/task_get/advanced/${encodeURIComponent(taskId)}`,
    method: 'GET',
    resultSchema: SerpTaskGetResultSchema,
    mockFixture: serpTaskGetFixture,
  });

  const first = res.tasks[0]?.result[0];
  const items = first?.items ?? [];
  const serpFeatures = Array.from(
    new Set(items.filter((i) => i.type !== 'organic').map((i) => i.type))
  );

  const organicResults: SerpOrganicResult[] = items
    .filter((i) => i.type === 'organic' && i.url)
    .map((i) => ({
      rank: i.rank_group ?? i.rank_absolute ?? 1,
      url: i.url!,
      domain: i.domain ? normalizeDomain(i.domain) : normalizeDomain(i.url!),
      title: i.title ?? '',
      description: i.description ?? '',
    }));

  return {
    isSandbox: res.isSandbox,
    costUsd: res.costUsd,
    keyword: first?.keyword ?? '',
    organicResults,
    serpFeatures,
  };
}

// ============================================================================
// 2. DataForSEO Labs (Domain Intersection, Ranked Keywords, Keyword Suggestions)
// ============================================================================

const LabsIntersectionResultSchema = z.object({
  total_count: z.number().int().nonnegative().optional(),
  items: z
    .array(
      z.object({
        keyword_data: z.object({
          keyword: z.string(),
          keyword_info: z
            .object({
              search_volume: z.number().nullable().optional(),
              cpc: z.number().nullable().optional(),
            })
            .optional(),
          keyword_properties: z
            .object({
              keyword_difficulty: z.number().nullable().optional(),
            })
            .optional(),
          search_intent_info: z
            .object({
              main_intent: z.string().nullable().optional(),
            })
            .optional(),
        }),
        first_domain_serp_element: z
          .object({
            serp_item: z
              .object({
                rank_group: z.number().int().nullable().optional(),
                url: z.string().nullable().optional(),
              })
              .optional(),
          })
          .nullable()
          .optional(),
        second_domain_serp_element: z
          .object({
            serp_item: z
              .object({
                rank_group: z.number().int().nullable().optional(),
                url: z.string().nullable().optional(),
              })
              .optional(),
          })
          .nullable()
          .optional(),
      })
    )
    .nullable()
    .default([]),
});

export interface CompetitorKeywordGapItem {
  keyword: string;
  searchVolume: number | null;
  cpcMicroUsd: number | null;
  keywordDifficulty: number | null;
  searchIntent: string | null;
  clientPosition: number | null;
  clientUrl: string | null;
  competitorPosition: number | null;
  competitorUrl: string | null;
}

export async function fetchDomainIntersection(params: {
  domainA: string;
  domainB: string;
  country?: string;
  language?: string;
  limit?: number;
}): Promise<{
  isSandbox: boolean;
  costUsd: number;
  items: CompetitorKeywordGapItem[];
  rawPayload: unknown;
}> {
  const country = (params.country ?? 'US').toUpperCase();
  const language = (params.language ?? 'en').toLowerCase();
  const limit = Math.min(100, Math.max(1, params.limit ?? 100));

  const res = await callDataForSeo({
    path: '/v3/dataforseo_labs/google/domain_intersection/live',
    method: 'POST',
    body: [
      {
        target1: normalizeDomain(params.domainA),
        target2: normalizeDomain(params.domainB),
        location_code: resolveLocationCode(country),
        language_code: language,
        limit,
      },
    ],
    resultSchema: LabsIntersectionResultSchema,
    mockFixture: labsIntersectionFixture,
  });

  const rawResult = res.tasks[0]?.result[0];
  const items: CompetitorKeywordGapItem[] = (rawResult?.items ?? []).map((it) => ({
    keyword: it.keyword_data.keyword,
    searchVolume: it.keyword_data.keyword_info?.search_volume ?? null,
    cpcMicroUsd:
      it.keyword_data.keyword_info?.cpc !== null &&
      it.keyword_data.keyword_info?.cpc !== undefined
        ? Math.round(it.keyword_data.keyword_info.cpc * 1_000_000)
        : null,
    keywordDifficulty:
      it.keyword_data.keyword_properties?.keyword_difficulty ?? null,
    searchIntent: it.keyword_data.search_intent_info?.main_intent ?? null,
    clientPosition: it.first_domain_serp_element?.serp_item?.rank_group ?? null,
    clientUrl: it.first_domain_serp_element?.serp_item?.url ?? null,
    competitorPosition:
      it.second_domain_serp_element?.serp_item?.rank_group ?? null,
    competitorUrl: it.second_domain_serp_element?.serp_item?.url ?? null,
  }));

  return {
    isSandbox: res.isSandbox,
    costUsd: res.costUsd,
    items,
    rawPayload: rawResult ?? {},
  };
}

const RankedOrSuggestedResultSchema = z.object({
  items: z
    .array(
      z.object({
        keyword_data: z
          .object({
            keyword: z.string(),
            keyword_info: z
              .object({
                search_volume: z.number().nullable().optional(),
                cpc: z.number().nullable().optional(),
              })
              .optional(),
            keyword_properties: z
              .object({
                keyword_difficulty: z.number().nullable().optional(),
              })
              .optional(),
            search_intent_info: z
              .object({
                main_intent: z.string().nullable().optional(),
              })
              .optional(),
          })
          .optional(),
        keyword: z.string().optional(),
        keyword_info: z
          .object({
            search_volume: z.number().nullable().optional(),
            cpc: z.number().nullable().optional(),
          })
          .optional(),
        keyword_properties: z
          .object({
            keyword_difficulty: z.number().nullable().optional(),
          })
          .optional(),
      })
    )
    .nullable()
    .default([]),
});

export interface KeywordSuggestionItem {
  keyword: string;
  searchVolume: number | null;
  cpcMicroUsd: number | null;
  keywordDifficulty: number | null;
  searchIntent: string | null;
}

export async function fetchRankedKeywords(params: {
  domain: string;
  country?: string;
  language?: string;
  limit?: number;
}): Promise<{
  isSandbox: boolean;
  costUsd: number;
  items: KeywordSuggestionItem[];
}> {
  const country = (params.country ?? 'US').toUpperCase();
  const language = (params.language ?? 'en').toLowerCase();
  const limit = Math.min(100, Math.max(1, params.limit ?? 100));

  const res = await callDataForSeo({
    path: '/v3/dataforseo_labs/google/ranked_keywords/live',
    method: 'POST',
    body: [
      {
        target: normalizeDomain(params.domain),
        location_code: resolveLocationCode(country),
        language_code: language,
        limit,
      },
    ],
    resultSchema: RankedOrSuggestedResultSchema,
    mockFixture: labsIntersectionFixture,
  });

  const rawItems = res.tasks[0]?.result[0]?.items ?? [];
  return {
    isSandbox: res.isSandbox,
    costUsd: res.costUsd,
    items: rawItems.map((it) => {
      const kwData = it.keyword_data ?? it;
      return {
        keyword: kwData.keyword ?? '',
        searchVolume: kwData.keyword_info?.search_volume ?? null,
        cpcMicroUsd:
          kwData.keyword_info?.cpc !== null &&
          kwData.keyword_info?.cpc !== undefined
            ? Math.round(kwData.keyword_info.cpc * 1_000_000)
            : null,
        keywordDifficulty: kwData.keyword_properties?.keyword_difficulty ?? null,
        searchIntent: it.keyword_data?.search_intent_info?.main_intent ?? null,
      };
    }),
  };
}

export async function fetchKeywordSuggestions(params: {
  seedKeyword: string;
  country?: string;
  language?: string;
  limit?: number;
}): Promise<{
  isSandbox: boolean;
  costUsd: number;
  items: KeywordSuggestionItem[];
}> {
  const country = (params.country ?? 'US').toUpperCase();
  const language = (params.language ?? 'en').toLowerCase();
  const limit = Math.min(100, Math.max(1, params.limit ?? 100));

  const res = await callDataForSeo({
    path: '/v3/dataforseo_labs/google/keyword_suggestions/live',
    method: 'POST',
    body: [
      {
        keyword: params.seedKeyword.trim(),
        location_code: resolveLocationCode(country),
        language_code: language,
        limit,
      },
    ],
    resultSchema: RankedOrSuggestedResultSchema,
    mockFixture: labsIntersectionFixture,
  });

  const rawItems = res.tasks[0]?.result[0]?.items ?? [];
  return {
    isSandbox: res.isSandbox,
    costUsd: res.costUsd,
    items: rawItems.map((it) => {
      const kwData = it.keyword_data ?? it;
      return {
        keyword: kwData.keyword ?? '',
        searchVolume: kwData.keyword_info?.search_volume ?? null,
        cpcMicroUsd:
          kwData.keyword_info?.cpc !== null &&
          kwData.keyword_info?.cpc !== undefined
            ? Math.round(kwData.keyword_info.cpc * 1_000_000)
            : null,
        keywordDifficulty: kwData.keyword_properties?.keyword_difficulty ?? null,
        searchIntent: it.keyword_data?.search_intent_info?.main_intent ?? null,
      };
    }),
  };
}

// ============================================================================
// 3. Backlinks API (Summary & Domain Intersection)
// ============================================================================

const BacklinksResultSchema = z.object({
  target: z.string().optional(),
  rank: z.number().optional(),
  referring_domains: z.number().int().nonnegative().optional(),
  backlinks: z.number().int().nonnegative().optional(),
  items: z
    .array(
      z.object({
        domain: z.string().optional(),
        rank: z.number().optional(),
        domain_from_rank: z.number().optional(),
        backlinks: z.number().int().nonnegative().optional(),
        /** backlinks/domain_intersection: per-target entries keyed "1", "2", … */
        domain_intersection: z
          .record(
            z
              .object({
                target: z.string().nullable().optional(),
                domain: z.string().nullable().optional(),
                rank: z.number().nullable().optional(),
                backlinks: z.number().nullable().optional(),
              })
              .passthrough()
          )
          .nullable()
          .optional(),
      }).passthrough()
    )
    .nullable()
    .default([]),
});

export interface BacklinkIntersectionItem {
  referringDomain: string;
  domainRank: number | null;
  backlinksCount: number;
}

export async function fetchBacklinksSummary(domain: string): Promise<{
  isSandbox: boolean;
  costUsd: number;
  referringDomainsCount: number;
  backlinksCount: number;
  rawPayload: unknown;
}> {
  const res = await callDataForSeo({
    path: '/v3/backlinks/summary/live',
    method: 'POST',
    body: [{ target: normalizeDomain(domain) }],
    resultSchema: BacklinksResultSchema,
    mockFixture: backlinksFixture,
  });

  const first = res.tasks[0]?.result[0];
  return {
    isSandbox: res.isSandbox,
    costUsd: res.costUsd,
    referringDomainsCount: first?.referring_domains ?? 0,
    backlinksCount: first?.backlinks ?? 0,
    rawPayload: first ?? {},
  };
}

export async function fetchBacklinkIntersection(params: {
  domainA: string;
  domainB: string;
  limit?: number;
}): Promise<{
  isSandbox: boolean;
  costUsd: number;
  items: BacklinkIntersectionItem[];
  rawPayload: unknown;
}> {
  const limit = Math.min(100, Math.max(1, params.limit ?? 100));
  const res = await callDataForSeo({
    path: '/v3/backlinks/domain_intersection/live',
    method: 'POST',
    body: [
      {
        targets: {
          1: normalizeDomain(params.domainB),
        },
        exclude_targets: [normalizeDomain(params.domainA)],
        limit,
      },
    ],
    resultSchema: BacklinksResultSchema,
    mockFixture: backlinksFixture,
  });

  const first = res.tasks[0]?.result[0];
  const items: BacklinkIntersectionItem[] = (first?.items ?? []).map((it) => {
    const entry = it.domain_intersection?.['1'];
    if (entry) {
      return {
        referringDomain: entry.domain ?? entry.target ?? 'unknown',
        domainRank: entry.rank ?? null,
        backlinksCount: entry.backlinks ?? 0,
      };
    }
    return {
      referringDomain: it.domain ?? 'unknown',
      domainRank: it.domain_from_rank ?? it.rank ?? null,
      backlinksCount: it.backlinks ?? 0,
    };
  });

  return {
    isSandbox: res.isSandbox,
    costUsd: res.costUsd,
    items,
    rawPayload: first ?? {},
  };
}
