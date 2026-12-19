import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '@seo/db';
import { apiUsageLedger, globalKeywordCache } from '@seo/db/schema';
import { ForbiddenRoleError } from '../errors.js';
import {
  buildSeedVariations,
  classifyKeywordIntentAndModifier,
  parseGoogleSuggestPayload,
} from '../free/keyword-suggest.js';
import { discoverFreeKeywords } from '../services/seo-lookups.js';

function createFakeExpansionDb() {
  const cache = new Map<string, Record<string, unknown>>();
  const ledger: Array<Record<string, unknown>> = [];

  const db = {
    select: () => ({
      from: (table: unknown) => ({
        where: () => {
          if (table === globalKeywordCache) {
            return Promise.resolve(Array.from(cache.values()));
          }
          return Promise.resolve([]);
        },
      }),
    }),
    insert: (table: unknown) => ({
      values: (vals: Record<string, unknown>) => {
        if (table === apiUsageLedger) {
          ledger.push(vals);
          return Promise.resolve();
        }
        return {
          onConflictDoUpdate: async () => {
            if (table === globalKeywordCache) {
              cache.set(String(vals.keywordHash), {
                ...vals,
                fetchedAt: vals.fetchedAt ?? new Date(),
                expiresAt: vals.expiresAt ?? new Date(Date.now() + 86_400_000),
              });
            }
          },
        };
      },
    }),
  };

  return { db: db as unknown as Database, cache, ledger };
}

describe('Phase 2A $0 keyword suggest & discovery waterfall', () => {
  afterEach(() => {
    delete process.env.MOCK_FREE_PROVIDERS;
    vi.restoreAllMocks();
  });

  it('builds seed variations across base, questions, comparisons, commercial, local, and alpha', () => {
    const vars = buildSeedVariations('  Dental Implants ', true);
    expect(vars.some((v) => v.modifierType === 'base' && v.query === 'dental implants')).toBe(true);
    expect(vars.some((v) => v.modifierType === 'question' && v.query === 'how dental implants')).toBe(true);
    expect(vars.some((v) => v.modifierType === 'comparison' && v.query === 'dental implants vs')).toBe(true);
    expect(vars.some((v) => v.modifierType === 'local' && v.query === 'dental implants near me')).toBe(true);
    expect(vars.some((v) => v.modifierType === 'alpha' && v.query === 'dental implants a')).toBe(true);
  });

  it('classifies modifier types and search intents deterministically', () => {
    expect(
      classifyKeywordIntentAndModifier('dental implants vs veneers', 'base')
    ).toEqual({ modifierType: 'comparison', intent: 'commercial_investigation' });
    expect(
      classifyKeywordIntentAndModifier('how long do dental implants last', 'alpha')
    ).toEqual({ modifierType: 'question', intent: 'informational' });
    expect(
      classifyKeywordIntentAndModifier('emergency dentist near me', 'base')
    ).toEqual({ modifierType: 'local', intent: 'local' });
    expect(
      classifyKeywordIntentAndModifier('dental implants cost', 'base')
    ).toEqual({ modifierType: 'commercial', intent: 'transactional' });
  });

  it('validates Google Suggest tuple arrays via Zod and rejects malformed payloads', () => {
    expect(
      parseGoogleSuggestPayload(['seo audit', ['seo audit tool', 'seo audit checklist']])
    ).toEqual(['seo audit tool', 'seo audit checklist']);
    expect(() => parseGoogleSuggestPayload({ invalid: true })).toThrow();
    expect(() => parseGoogleSuggestPayload(['seo', [123]])).toThrow();
  });

  it('rejects client_viewer with ForbiddenRoleError before touching cache or network', async () => {
    const { db, ledger } = createFakeExpansionDb();
    await expect(
      discoverFreeKeywords({
        db,
        organizationId: 'org-a',
        projectId: 'proj-a1',
        userId: 'user-viewer',
        callerRole: 'client_viewer',
        seedKeyword: 'dental implants',
      })
    ).rejects.toBeInstanceOf(ForbiddenRoleError);
    expect(ledger).toHaveLength(0);
  });

  it('logs $0 cost in api_usage_ledger on Tier 2 miss and hits Zone B cache on second lookup', async () => {
    process.env.MOCK_FREE_PROVIDERS = 'true';
    const { db, ledger } = createFakeExpansionDb();

    const first = await discoverFreeKeywords({
      db,
      organizationId: 'org-a',
      projectId: 'proj-a1',
      userId: 'user-analyst',
      callerRole: 'agency_analyst',
      seedKeyword: 'cosmetic dentistry',
    });

    expect(first.cacheHit).toBe(false);
    expect(first.provider).toBe('google_suggest');
    expect(first.estimatedCostMicroUsd).toBe(0);
    expect(first.data.length).toBeGreaterThan(10);
    expect(ledger[0]?.estimatedCostMicroUsd).toBe(0);
    expect(ledger[0]?.queueMode).toBe('local');

    const second = await discoverFreeKeywords({
      db,
      organizationId: 'org-b',
      projectId: 'proj-b1',
      userId: 'user-admin-b',
      callerRole: 'agency_super_admin',
      seedKeyword: 'cosmetic dentistry',
    });

    expect(second.cacheHit).toBe(true);
    expect(second.provider).toBe('cache');
    expect(second.estimatedCostMicroUsd).toBe(0);
    expect(second.data.length).toBe(first.data.length);
  });
});
