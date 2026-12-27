import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import type { SecurityIntelCacheStore } from './external-intel.js';
import { scanCodeTextForLeaks } from './js-bundle-leaks.js';
import {
  auditDependenciesWithOsv,
  extractDependenciesFromLockfiles,
} from './osv-client.js';
import {
  makeSecurityFinding,
  maskSecretValue,
  scoreToGrade,
  type SecurityChecklistUpdate,
  type SecurityFinding,
  type SecurityGrade,
} from './types.js';

export interface CodeFileEntry {
  path: string;
  content: string;
}

export interface CodeSecurityScanResult {
  filesScanned: number;
  dependenciesChecked: number;
  vulnerableDependencies: number;
  overallScore: number;
  grade: SecurityGrade;
  categoryScores: {
    injectionSsrf: number;
    authRbac: number;
    secretsHygiene: number;
    dependencies: number;
    architectureReliability: number;
  };
  findings: SecurityFinding[];
  checklistUpdates: SecurityChecklistUpdate[];
}

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.next',
  'dist',
  'build',
  'coverage',
  '.turbo',
  '.cache',
]);

const CODE_EXTENSIONS =
  /\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rb|php|java|sql|yml|yaml|tf|dockerfile|json|env(?:\.[a-z0-9]+)?)$/i;

function lineAt(content: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < content.length; i++) {
    if (content.charCodeAt(i) === 10) line++;
  }
  return line;
}

function isTestFile(path: string): boolean {
  return /(?:^|\/)(?:__tests__|tests?)\/|(?:\.test|\.spec)\.[jt]sx?$/i.test(path);
}

/**
 * Pure static security & architecture scanner over uploaded or cloned repo files.
 * Strictly read-only, never executes repository code, and always masks secret values.
 */
export async function scanCodeFileEntries(
  entries: CodeFileEntry[],
  options: {
    cache?: SecurityIntelCacheStore;
    fetchFn?: typeof fetch;
    skipOsv?: boolean;
  } = {}
): Promise<CodeSecurityScanResult> {
  const findings: SecurityFinding[] = [];
  const checklistUpdates: SecurityChecklistUpdate[] = [];

  let hasCiWorkflow = false;
  let hasIacOrDocker = false;
  let hasTests = false;
  let hasMigrations = false;
  let hasErrorBoundary = false;
  let hasChangelog = false;
  let hasSpendCapOrLedger = false;
  let hasUntrustedAiDelimiter = false;
  let hasAuthOrRbac = false;

  const lockfileEntries: CodeFileEntry[] = [];

  for (const rawEntry of entries.slice(0, 1500)) {
    const path = rawEntry.path.replace(/\\/g, '/');
    const lower = path.toLowerCase();
    const content = rawEntry.content;

    if (/(?:^|\/)\.github\/workflows\/[^/]+\.ya?ml$/i.test(lower)) {
      hasCiWorkflow = true;
    }
    if (
      /(?:^|\/)(?:dockerfile|docker-compose[^/]*\.ya?ml|main\.tf|chart\.ya?ml)$/i.test(
        lower
      )
    ) {
      hasIacOrDocker = true;
    }
    if (isTestFile(lower)) hasTests = true;
    if (/(?:drizzle|migrations)\/.*\.sql$/i.test(lower)) hasMigrations = true;
    if (/(?:^|\/)(?:error|global-error)\.[jt]sx?$/i.test(lower) || /componentDidCatch|ErrorBoundary/.test(content)) {
      hasErrorBoundary = true;
    }
    if (/(?:^|\/)changelog\.md$/i.test(lower)) hasChangelog = true;
    if (/api_usage_ledger|budget_?exceeded|spend.?cap/i.test(content)) {
      hasSpendCapOrLedger = true;
    }
    if (/wrapUntrustedContext|<\/untrusted_input_data>/.test(content)) {
      hasUntrustedAiDelimiter = true;
    }
    if (/requireSession|requireAgencyRole|requireSuperAdmin|getSession/.test(content)) {
      hasAuthOrRbac = true;
    }

    if (
      /(?:^|\/)(?:package\.json|package-lock\.json|pnpm-lock\.yaml|requirements\.txt)$/i.test(
        lower
      )
    ) {
      lockfileEntries.push({ path, content });
    }

    // Rule 0: Committed non-example .env file in repo (Attack #13)
    if (
      /(?:^|\/)\.env(?:\.(?:local|production|staging|development))?$/i.test(lower) &&
      !lower.endsWith('.example') &&
      !lower.endsWith('.sample') &&
      /(?:KEY|SECRET|PASSWORD|TOKEN|DATABASE_URL)\s*=/i.test(content)
    ) {
      findings.push(
        makeSecurityFinding({
          category: 'secrets',
          ruleId: 'committed-env-file',
          cweId: 'CWE-798',
          owaspRef: 'A07:2021-Identification and Authentication Failures',
          checklistItemKeys: ['prod-068', 'arch-015'],
          severity: 'critical',
          urlOrFile: path,
          lineNumber: 1,
          title: `Committed environment secrets file detected (${path})`,
          description: 'Non-example .env file with credential assignments should never be tracked in Git.',
          evidenceMasked: `file=${path}, first_assignment=${maskSecretValue(content.split('\n')[0] ?? '')}`,
          recommendation: 'Remove from Git tracking, add .env* to .gitignore, scrub history, and rotate exposed keys.',
        })
      );
    }

    // Skip further static rules on lockfiles / test fixtures / pure JSON
    if (
      lower.endsWith('-lock.yaml') ||
      lower.endsWith('package-lock.json') ||
      lower.endsWith('.json') ||
      isTestFile(lower)
    ) {
      continue;
    }

    // 1. Secret patterns inside code files
    const leakScan = scanCodeTextForLeaks({
      sourceUrl: path,
      code: content,
      isFirstParty: false,
    });
    for (const f of leakScan.findings) {
      findings.push({
        ...f,
        category: 'secrets',
      });
    }

    // 2. SQL migrations checks: RLS + Foreign Keys + Timezones (#1, #12, #15, RLS)
    if (lower.endsWith('.sql')) {
      const createMatches = Array.from(
        content.matchAll(/CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s+["']?([a-z0-9_]+)["']?\s*\(([\s\S]*?)\);/gi)
      );
      for (const m of createMatches) {
        const tblName = m[1]!;
        const body = m[2]!;
        const isTenantScoped = /\b(?:organization_id|tenant_id)\b/i.test(body);
        if (
          isTenantScoped &&
          !new RegExp(`ALTER\\s+TABLE\\s+["']?${tblName}["']?\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`, 'i').test(
            content
          )
        ) {
          findings.push(
            makeSecurityFinding({
              category: 'auth_rbac',
              ruleId: 'sql-missing-rls',
              cweId: 'CWE-284',
              owaspRef: 'A01:2021-Broken Access Control',
              checklistItemKeys: ['arch-013'],
              severity: 'high',
              urlOrFile: path,
              lineNumber: lineAt(content, m.index ?? 0),
              disambiguator: tblName,
              title: `Tenant table "${tblName}" missing ENABLE ROW LEVEL SECURITY`,
              description: 'Table stores organization_id/tenant_id without RLS enforcement in this migration.',
              evidenceMasked: `CREATE TABLE ${tblName} (... organization_id ...) missing RLS`,
              recommendation: `Add ALTER TABLE ${tblName} ENABLE ROW LEVEL SECURITY; and FORCE ROW LEVEL SECURITY; with tenant policy.`,
            })
          );
        }
      }

      const naiveTimestamp = /\bTIMESTAMP\b(?!\s+WITH\s+TIME\s+ZONE)/i.exec(content);
      if (naiveTimestamp) {
        findings.push(
          makeSecurityFinding({
            category: 'architecture_ops',
            ruleId: 'sql-naive-timestamp',
            cweId: 'CWE-682',
            checklistItemKeys: ['prod-015'],
            severity: 'info',
            urlOrFile: path,
            lineNumber: lineAt(content, naiveTimestamp.index),
            title: 'Column uses naive TIMESTAMP instead of TIMESTAMPTZ',
            description: 'Timezone-naive timestamps risk drift across deployments and UTC conversions.',
            evidenceMasked: naiveTimestamp[0],
            recommendation: 'Use TIMESTAMPTZ (TIMESTAMP WITH TIME ZONE) stored in UTC.',
          })
        );
      }
      continue;
    }

    // 3. SQL Injection (raw interpolation or sql.raw) — #49, Attack #14
    const sqliMatch =
      /(?:sql\.raw|\.(?:query|execute|unsafe)\s*\()\s*`[^`]*\$\{[^}]+\}[^`]*`|(?:SELECT|INSERT|UPDATE|DELETE)\b[^;\n`]{0,100}\$\{[^}]+\}/i.exec(
        content
      );
    if (sqliMatch) {
      findings.push(
        makeSecurityFinding({
          category: 'injection_ssrf',
          ruleId: 'sql-string-interpolation',
          cweId: 'CWE-89',
          owaspRef: 'A03:2021-Injection',
          checklistItemKeys: ['prod-049'],
          severity: 'critical',
          urlOrFile: path,
          lineNumber: lineAt(content, sqliMatch.index),
          title: 'Potential SQL injection via dynamic string interpolation',
          description: 'Interpolated template variables inside raw SQL bypass parameterized binding.',
          evidenceMasked: sqliMatch[0].slice(0, 120),
          recommendation: 'Use Drizzle parameterized sql`` template tags or query builder methods instead of sql.raw / string interpolation.',
        })
      );
    }

    // 4. XSS (`dangerouslySetInnerHTML`) — #50, Attack #11
    const rawHtmlMatch = /dangerouslySetInnerHTML\s*=\s*\{\{\s*__html\s*:([^}]+)\}\}/.exec(content);
    if (rawHtmlMatch && !/DOMPurify|sanitize/i.test(rawHtmlMatch[1]!)) {
      findings.push(
        makeSecurityFinding({
          category: 'injection_ssrf',
          ruleId: 'unsanitized-dangerously-set-inner-html',
          cweId: 'CWE-79',
          owaspRef: 'A03:2021-Injection',
          checklistItemKeys: ['prod-050'],
          severity: 'high',
          urlOrFile: path,
          lineNumber: lineAt(content, rawHtmlMatch.index),
          title: 'Unsanitized dangerouslySetInnerHTML usage',
          description: 'Rendering unescaped HTML strings enables stored or reflected XSS.',
          evidenceMasked: rawHtmlMatch[0].slice(0, 120),
          recommendation: 'Render plain JSX text or sanitize HTML strictly with DOMPurify allowlists.',
        })
      );
    }

    // 5. SSRF check (#53)
    const ssrfMatch =
      /\bfetch\s*\(\s*(?:req\.|body\.|input\.|params\.|query\.|searchParams\.get)/i.exec(content);
    if (ssrfMatch && !/validateHttpTargetUrl|isPrivateOrReservedIp|allowlist/i.test(content)) {
      findings.push(
        makeSecurityFinding({
          category: 'injection_ssrf',
          ruleId: 'unvalidated-fetch-ssrf',
          cweId: 'CWE-918',
          owaspRef: 'A10:2021-Server-Side Request Forgery',
          checklistItemKeys: ['prod-053'],
          severity: 'high',
          urlOrFile: path,
          lineNumber: lineAt(content, ssrfMatch.index),
          title: 'User-controlled URL passed to server fetch() without SSRF guard',
          description: 'Server-side requests using request input can probe cloud metadata (169.254.169.254) or internal LAN services.',
          evidenceMasked: ssrfMatch[0],
          recommendation: 'Validate target URLs through validateHttpTargetUrl() before fetching.',
        })
      );
    }

    // 6. Webhook Signature verification (#59, #77, Attack #6)
    if (
      /\/webhooks?\//i.test(path) &&
      /export\s+async\s+function\s+POST/i.test(content) &&
      !/signature|hmac|constructEvent|timingSafeEqual|verify/i.test(content)
    ) {
      findings.push(
        makeSecurityFinding({
          category: 'auth_rbac',
          ruleId: 'webhook-missing-signature-check',
          cweId: 'CWE-345',
          owaspRef: 'A08:2021-Software and Data Integrity Failures',
          checklistItemKeys: ['prod-059', 'prod-077'],
          severity: 'critical',
          urlOrFile: path,
          lineNumber: 1,
          title: 'Webhook endpoint missing HMAC / cryptographic signature verification',
          description: 'Incoming webhook POST handler lacks cryptographic signature validation.',
          evidenceMasked: `POST webhook in ${path} without HMAC/signature verification`,
          recommendation: 'Verify webhook payload HMAC signature with crypto.timingSafeEqual before trusting events.',
        })
      );
    }

    // 7. BOLA / Missing auth on API routes with [id] (Attack #2, arch-013)
    const isApiRoute = /\/api\/.*\/route\.[jt]s$/.test(lower);
    if (
      isApiRoute &&
      !lower.includes('/api/health') &&
      !lower.includes('/api/auth') &&
      !lower.includes('/api/webhooks') &&
      /\/\[[^\]]+\]\//.test(lower) &&
      !/requireSession|requireAgencyRole|requireSuperAdmin|getSession|auth\.api\.getSession/.test(content)
    ) {
      findings.push(
        makeSecurityFinding({
          category: 'auth_rbac',
          ruleId: 'api-route-missing-server-auth',
          cweId: 'CWE-639',
          owaspRef: 'A01:2021-Broken Access Control',
          checklistItemKeys: ['arch-013'],
          severity: 'critical',
          urlOrFile: path,
          lineNumber: 1,
          title: 'Parameterized API route missing server-side session & ownership check',
          description: 'Route accepts dynamic resource ID parameter without visible Better Auth session guard.',
          evidenceMasked: `${path} missing requireSession/requireAgencyRole/requireSuperAdmin`,
          recommendation: 'Authenticate session server-side, verify org/project ownership, and execute inside withTenantContext().',
        })
      );
    }

    // 8. Admin/Role Mass-Assignment at Signup (Attack #8)
    const massAssignMatch = /(?:signup|register|createUser|member)[\s\S]{0,160}(?:body\.role|req\.body\s*(?:,|\)))/i.exec(
      content
    );
    if (massAssignMatch && !/role\s*:\s*['"]client_viewer['"]|requireSuperAdmin/.test(content)) {
      findings.push(
        makeSecurityFinding({
          category: 'auth_rbac',
          ruleId: 'mass-assignment-role-signup',
          cweId: 'CWE-915',
          owaspRef: 'A01:2021-Broken Access Control',
          checklistItemKeys: ['arch-024'],
          severity: 'high',
          urlOrFile: path,
          lineNumber: lineAt(content, massAssignMatch.index),
          title: 'Possible privilege escalation via client-supplied role in signup/user flow',
          description: 'Accepting role fields directly from request payloads allows attackers to self-assign admin roles.',
          evidenceMasked: massAssignMatch[0].slice(0, 120),
          recommendation: 'Ignore client-provided role during self-signup; hardcode least-privilege default role.',
        })
      );
    }

    // 9. Weak Password Hashing (#54)
    const weakHashMatch = /createHash\s*\(\s*['"](?:md5|sha1|sha256)['"]\s*\)[\s\S]{0,80}(?:password|passwd|pwd)/i.exec(
      content
    );
    if (weakHashMatch) {
      findings.push(
        makeSecurityFinding({
          category: 'auth_rbac',
          ruleId: 'weak-password-hash',
          cweId: 'CWE-328',
          owaspRef: 'A02:2021-Cryptographic Failures',
          checklistItemKeys: ['prod-054'],
          severity: 'critical',
          urlOrFile: path,
          lineNumber: lineAt(content, weakHashMatch.index),
          title: 'Fast/unsalted hash (MD5/SHA1/SHA256) used on password',
          description: 'Fast cryptographic hashes allow offline GPU cracking of stolen password databases.',
          evidenceMasked: weakHashMatch[0].slice(0, 100),
          recommendation: 'Use Argon2id, bcrypt, or scrypt with per-user cryptographic salt.',
        })
      );
    }

    // 10. Hardcoded Weak JWT / Default Credentials
    const weakJwtMatch =
      /jwt\.sign\s*\([^,]+,\s*['"](?:secret|dev-secret|changeme|123456|mysecret|test)['"]/i.exec(
        content
      );
    if (weakJwtMatch) {
      findings.push(
        makeSecurityFinding({
          category: 'secrets',
          ruleId: 'hardcoded-weak-jwt-secret',
          cweId: 'CWE-798',
          owaspRef: 'A07:2021-Identification and Authentication Failures',
          checklistItemKeys: ['arch-015'],
          severity: 'critical',
          urlOrFile: path,
          lineNumber: lineAt(content, weakJwtMatch.index),
          title: 'Hardcoded weak JWT signing secret detected',
          description: 'Predictable hardcoded JWT secrets let attackers forge arbitrary admin session tokens.',
          evidenceMasked: weakJwtMatch[0].slice(0, 90),
          recommendation: 'Read a high-entropy 256-bit secret strictly from environment variables.',
        })
      );
    }

    // 11. Sensitive Data in Logs
    const sensitiveLogMatch =
      /console\.(?:log|info|warn|error)\s*\([^)]*\b(?:password|authorization|cookie|secret|apiKey|req\.headers)\b/i.exec(
        content
      );
    if (sensitiveLogMatch) {
      findings.push(
        makeSecurityFinding({
          category: 'privacy_ai',
          ruleId: 'sensitive-data-in-logs',
          cweId: 'CWE-532',
          owaspRef: 'A09:2021-Security Logging and Monitoring Failures',
          checklistItemKeys: ['prod-035', 'arch-015'],
          severity: 'medium',
          urlOrFile: path,
          lineNumber: lineAt(content, sensitiveLogMatch.index),
          title: 'Sensitive credential/header field potentially logged',
          description: 'Logging secrets, cookies, or auth headers exposes tokens in container and APM logs.',
          evidenceMasked: sensitiveLogMatch[0].slice(0, 120),
          recommendation: 'Redact sensitive fields before logging and emit structured JSON with request/user IDs only.',
        })
      );
    }

    // 12. File Upload MIME/Size check (#60, Attack #12)
    if (
      isApiRoute &&
      /req\.formData\s*\(|multipart\/form-data/i.test(content) &&
      !/(?:maxSize|MAX_.*SIZE|file\.size|content-type|allowedMime|startsWith\(['"]image\/)/i.test(
        content
      )
    ) {
      findings.push(
        makeSecurityFinding({
          category: 'injection_ssrf',
          ruleId: 'upload-missing-size-mime-check',
          cweId: 'CWE-434',
          owaspRef: 'A04:2021-Insecure Design',
          checklistItemKeys: ['prod-060', 'arch-024'],
          severity: 'high',
          urlOrFile: path,
          lineNumber: 1,
          title: 'File upload handler lacks file size or MIME type allowlist checks',
          description: 'Unrestricted uploads allow oversized DoS payloads or dangerous HTML/SVG/executable uploads.',
          evidenceMasked: `formData upload handler in ${path} without MIME/size enforcement`,
          recommendation: 'Enforce strict byte-size limit, MIME allowlist, and magic-byte verification.',
        })
      );
    }

    // 13. API Input Validation (Zod) (#48)
    if (
      isApiRoute &&
      /req\.json\s*\(/.test(content) &&
      !/\.safeParse\s*\(|\.parse\s*\(|z\.object/.test(content)
    ) {
      findings.push(
        makeSecurityFinding({
          category: 'injection_ssrf',
          ruleId: 'api-missing-zod-validation',
          cweId: 'CWE-20',
          owaspRef: 'A03:2021-Injection',
          checklistItemKeys: ['prod-048'],
          severity: 'medium',
          urlOrFile: path,
          lineNumber: 1,
          title: 'API route reads JSON body without Zod schema validation',
          description: 'Unvalidated request bodies risk unexpected types, mass assignment, and injection.',
          evidenceMasked: `${path} calls req.json() without Zod parse`,
          recommendation: 'Validate every request body with a Zod schema (`safeParse` / `parse`).',
        })
      );
    }

    // 14. External Fetch Timeout (#20)
    const bareFetchMatch = /\bfetch\s*\([^)]+\)/.exec(content);
    if (
      bareFetchMatch &&
      !/AbortSignal\.timeout|signal:|timeoutMs/i.test(content) &&
      !path.includes('apps/web/src/components/')
    ) {
      findings.push(
        makeSecurityFinding({
          category: 'architecture_ops',
          ruleId: 'fetch-missing-timeout',
          cweId: 'CWE-400',
          checklistItemKeys: ['prod-020'],
          severity: 'low',
          urlOrFile: path,
          lineNumber: lineAt(content, bareFetchMatch.index),
          title: 'Server fetch() call missing AbortSignal.timeout()',
          description: 'Hanging upstream APIs can exhaust Node connections/worker slots without timeouts.',
          evidenceMasked: bareFetchMatch[0].slice(0, 90),
          recommendation: 'Pass signal: AbortSignal.timeout(10_000) to outbound HTTP calls.',
        })
      );
    }

    // 15. N+1 Queries in loops (#2)
    const nPlusOneMatch =
      /for\s*\([^)]*\)\s*\{[\s\S]{0,220}await\s+(?:tx|db|prisma)\.(?:select|query|insert|update|findFirst|findUnique)/i.exec(
        content
      );
    if (nPlusOneMatch) {
      findings.push(
        makeSecurityFinding({
          category: 'architecture_ops',
          ruleId: 'potential-n-plus-one-query',
          cweId: 'CWE-1049',
          checklistItemKeys: ['prod-002'],
          severity: 'medium',
          urlOrFile: path,
          lineNumber: lineAt(content, nPlusOneMatch.index),
          title: 'Potential N+1 database query inside loop',
          description: 'Executing awaited DB queries per loop item degrades latency at scale.',
          evidenceMasked: nPlusOneMatch[0].slice(0, 120),
          recommendation: 'Batch queries with WHERE ... IN (...) or bulk insert/upsert outside loops.',
        })
      );
    }

    // 16. AI Prompt Injection Check (#91, Attack #10)
    const promptInjMatch =
      /generateText\s*\(\s*\{[\s\S]{0,180}system\s*:\s*`[^`]*\$\{[^}]*(?:req|user|input|query|body|html|scraped)/i.exec(
        content
      );
    if (promptInjMatch && !/wrapUntrustedContext/.test(content)) {
      findings.push(
        makeSecurityFinding({
          category: 'privacy_ai',
          ruleId: 'ai-prompt-injection-system-concat',
          cweId: 'CWE-74',
          checklistItemKeys: ['prod-091'],
          severity: 'high',
          urlOrFile: path,
          lineNumber: lineAt(content, promptInjMatch.index),
          title: 'Untrusted user/scraped input interpolated directly into AI system prompt',
          description: 'Raw interpolation into system instructions allows attackers to override rules or leak context.',
          evidenceMasked: promptInjMatch[0].slice(0, 120),
          recommendation: 'Isolate untrusted inputs in user messages inside wrapUntrustedContext() delimiters.',
        })
      );
    }
  }

  // Dependency CVE check via OSV.dev
  const parsedDeps = extractDependenciesFromLockfiles(lockfileEntries);
  const osvResult = options.skipOsv
    ? { checkedCount: parsedDeps.length, vulnerablePackagesCount: 0, findings: [] }
    : await auditDependenciesWithOsv(parsedDeps, {
        cache: options.cache,
        fetchFn: options.fetchFn,
      });
  findings.push(...osvResult.findings);

  // Compute Checklist Updates
  checklistUpdates.push(
    {
      checklistScope: 'production_103',
      itemKey: 'prod-066',
      status: hasCiWorkflow ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasCiWorkflow
        ? 'CI workflow file(s) found under .github/workflows.'
        : 'No .github/workflows CI pipeline found in repo.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-073',
      status: hasIacOrDocker ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasIacOrDocker
        ? 'Docker/IaC definitions detected in repository.'
        : 'No Dockerfile, docker-compose, Terraform, or Helm config detected.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-065',
      status: hasTests ? 'pass' : 'fail',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasTests
        ? 'Automated unit/integration tests detected.'
        : 'No automated test files detected.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-004',
      status: hasMigrations ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasMigrations
        ? 'Versioned SQL migrations detected.'
        : 'No versioned SQL migration files detected.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-039',
      status: hasErrorBoundary ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasErrorBoundary
        ? 'Error boundary / route error handler detected.'
        : 'No explicit ErrorBoundary or error.tsx detected.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-061',
      status: osvResult.vulnerablePackagesCount === 0 ? 'pass' : 'fail',
      autoSource: 'step4:osv-dev',
      evidenceSummary: `Checked ${osvResult.checkedCount} package(s); ${osvResult.vulnerablePackagesCount} vulnerable.`,
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-091',
      status: findings.some((f) => f.ruleId === 'ai-prompt-injection-system-concat')
        ? 'fail'
        : hasUntrustedAiDelimiter
        ? 'pass'
        : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasUntrustedAiDelimiter
        ? 'Untrusted AI context delimiter helper detected.'
        : 'Verify AI prompts isolate untrusted text cleanly.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-093',
      status: hasSpendCapOrLedger ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasSpendCapOrLedger
        ? 'AI budget cap & usage ledger guards detected.'
        : 'No API spend cap or ledger enforcement found in scanned files.',
    },
    {
      checklistScope: 'architecture_resilience',
      itemKey: 'arch-013',
      status:
        findings.some((f) =>
          ['sql-missing-rls', 'api-route-missing-server-auth'].includes(f.ruleId)
        )
          ? 'fail'
          : hasAuthOrRbac
          ? 'pass'
          : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasAuthOrRbac
        ? 'Server-side RBAC/session guards inspected across routes.'
        : 'Verify RBAC & tenant RLS guards on all routes.',
    }
  );
  if (hasChangelog) {
    checklistUpdates.push({
      checklistScope: 'production_103',
      itemKey: 'prod-072',
      status: 'pass',
      autoSource: 'step4:code-scanner',
      evidenceSummary: 'CHANGELOG.md detected in repository root.',
    });
  }

  // Category scores
  const penaltyFor = (cats: SecurityFinding['category'][]) => {
    let p = 0;
    for (const f of findings) {
      if (!cats.includes(f.category)) continue;
      if (f.severity === 'critical') p += 30;
      else if (f.severity === 'high') p += 18;
      else if (f.severity === 'medium') p += 8;
      else if (f.severity === 'low') p += 3;
    }
    return Math.max(0, 100 - p);
  };

  const categoryScores = {
    injectionSsrf: penaltyFor(['injection_ssrf']),
    authRbac: penaltyFor(['auth_rbac']),
    secretsHygiene: penaltyFor(['secrets', 'js_leaks']),
    dependencies: penaltyFor(['dependencies']),
    architectureReliability: penaltyFor(['architecture_ops', 'privacy_ai']),
  };

  const overallScore = Math.max(
    0,
    Math.min(
      100,
      Math.round(
        categoryScores.injectionSsrf * 0.24 +
          categoryScores.authRbac * 0.24 +
          categoryScores.secretsHygiene * 0.24 +
          categoryScores.dependencies * 0.16 +
          categoryScores.architectureReliability * 0.12
      )
    )
  );

  return {
    filesScanned: entries.length,
    dependenciesChecked: osvResult.checkedCount,
    vulnerableDependencies: osvResult.vulnerablePackagesCount,
    overallScore,
    grade: scoreToGrade(overallScore),
    categoryScores,
    findings,
    checklistUpdates,
  };
}

/**
 * Recursively collects readable source & config files from a local/cloned directory
 * with strict file count (1,500) and per-file size (512 KB) limits.
 */
export async function collectCodeFilesFromDirectory(
  rootDir: string,
  maxFiles = 1500
): Promise<CodeFileEntry[]> {
  const entries: CodeFileEntry[] = [];

  async function walk(dir: string) {
    if (entries.length >= maxFiles) return;
    const dirents = await readdir(dir, { withFileTypes: true });
    for (const d of dirents) {
      if (entries.length >= maxFiles) break;
      if (d.name.startsWith('.') && d.name !== '.github' && !d.name.startsWith('.env')) {
        continue;
      }
      if (SKIP_DIRS.has(d.name)) continue;
      const fullPath = join(dir, d.name);
      if (d.isDirectory()) {
        await walk(fullPath);
      } else if (d.isFile() && CODE_EXTENSIONS.test(d.name)) {
        try {
          const st = await stat(fullPath);
          if (st.size > 512 * 1024) continue;
          const content = await readFile(fullPath, 'utf8');
          entries.push({
            path: relative(rootDir, fullPath).replace(/\\/g, '/'),
            content,
          });
        } catch {
          // skip unreadable binary/file
        }
      }
    }
  }

  await walk(rootDir);
  return entries;
}
