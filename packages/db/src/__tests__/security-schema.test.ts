import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getTableName } from 'drizzle-orm';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import {
  ARCHITECTURE_RESILIENCE_ITEMS,
  PRODUCTION_103_ITEMS,
  SECURITY_CHECKLIST_CATALOG,
  buildInitialChecklistSeedRows,
} from '../security-checklist-catalog.js';
import {
  globalSecurityIntelCache,
  securityAuditIssues,
  securityAuditRuns,
  securityChecklistItems,
  securityPublications,
  securityRepoConnections,
} from '../schema.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const migrationSql =
  readFileSync(resolve(__dirname, '../../drizzle/0027_security_suite.sql'), 'utf8') +
  '\n' +
  readFileSync(resolve(__dirname, '../../drizzle/0028_security_multi_repo.sql'), 'utf8');

describe('Step 2 — Security Suite SQL Migration, Drizzle Schema & 103 Checklist Catalog', () => {
  it('defines all 103 production checklist items sequentially (#1..#103) plus all architecture resilience items', () => {
    expect(PRODUCTION_103_ITEMS).toHaveLength(103);
    const numbers = PRODUCTION_103_ITEMS.map((item) => item.itemNumber);
    expect(numbers).toEqual(Array.from({ length: 103 }, (_, idx) => idx + 1));

    const uniqueKeys = new Set(SECURITY_CHECKLIST_CATALOG.map((i) => `${i.checklistScope}:${i.itemKey}`));
    expect(uniqueKeys.size).toBe(
      PRODUCTION_103_ITEMS.length + ARCHITECTURE_RESILIENCE_ITEMS.length
    );
    expect(ARCHITECTURE_RESILIENCE_ITEMS).toHaveLength(24);

    // Spot-check critical items across all sections
    expect(PRODUCTION_103_ITEMS[0]?.title).toBe('Indexes');
    expect(PRODUCTION_103_ITEMS[48]?.title).toBe('SQL Injection');
    expect(PRODUCTION_103_ITEMS[76]?.title).toBe('Stripe Webhooks');
    expect(PRODUCTION_103_ITEMS[90]?.title).toBe('Prompt Injection');
    expect(PRODUCTION_103_ITEMS[102]?.title).toBe('Disaster Recovery Drills');

    const seed = buildInitialChecklistSeedRows('org-1', '11111111-1111-4111-8111-111111111111');
    expect(seed).toHaveLength(127);
    expect(seed.every((row) => row.status === 'pending')).toBe(true);
  });

  it('enables and forces RLS with super-admin policy on every tenant security table in 0027_security_suite.sql', () => {
    const rlsTables = [
      'security_audit_runs',
      'security_audit_issues',
      'security_checklist_items',
      'security_repo_connections',
      'security_publications',
    ];

    for (const table of rlsTables) {
      expect(migrationSql).toContain(`ALTER TABLE ${table}`);
      expect(migrationSql).toMatch(
        new RegExp(`ALTER TABLE ${table}\\s+ENABLE ROW LEVEL SECURITY;`, 'i')
      );
      expect(migrationSql).toMatch(
        new RegExp(`ALTER TABLE ${table}\\s+FORCE ROW LEVEL SECURITY;`, 'i')
      );
      expect(migrationSql).toContain(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${table}`);
    }

    expect(migrationSql).toContain('app_is_agency_super_admin()');
    expect(migrationSql).toContain('global_security_intel_cache');
    expect(migrationSql).not.toMatch(/ENABLE ROW LEVEL SECURITY.*global_security_intel_cache/i);
  });

  it('keeps Drizzle pgTable definitions aligned with 0027_security_suite.sql column names', () => {
    const tables = [
      securityAuditRuns,
      securityAuditIssues,
      securityChecklistItems,
      securityRepoConnections,
      securityPublications,
      globalSecurityIntelCache,
    ];

    for (const tbl of tables) {
      const sqlName = getTableName(tbl);
      expect(migrationSql).toContain(`CREATE TABLE IF NOT EXISTS ${sqlName}`);
      const cfg = getTableConfig(tbl);
      for (const col of cfg.columns) {
        expect(migrationSql).toContain(col.name);
      }
    }
  });
});
