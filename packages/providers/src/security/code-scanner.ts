import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { applyLearnedSuppressions, type SecurityRuleSuppression } from './calibration.js';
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

function isFrontendBrowserFile(lowerPath: string, content: string): boolean {
  if (/\.(?:jsx|tsx)$/i.test(lowerPath)) return true;
  if (
    /(?:^|\/)(?:src\/(?:pages|components|hooks|context|contexts|layouts|views|styles)|components)\//i.test(
      lowerPath
    )
  ) {
    return true;
  }
  return /\b(?:window|document|localStorage|sessionStorage)\b|import\.meta\.env/.test(
    content
  );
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
    suppressions?: SecurityRuleSuppression[];
    gitHistoryLogs?: Array<{ repoTag: string; diffText: string }>;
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
  let hasDbIndexes = false;
  let hasDbPooling = false;
  let hasTransactions = false;
  let hasRowLocking = false;
  let hasUniqueConstraint = false;
  let hasForeignKeys = false;
  let hasSoftDeletes = false;
  let hasPagination = false;
  let hasBackoffRetry = false;
  let hasQueues = false;
  let hasDeadLetterQueue = false;
  let hasCronJobs = false;
  let hasWebhooks = false;
  let hasDebounce = false;
  let hasErrorTracking = false;
  let hasStructuredLogs = false;
  let hasFallbacks = false;
  let hasSchemaValidation = false;
  let hasStrongPasswordHash = false;
  let hasSessionExpiry = false;
  let hasOAuthScopes = false;
  let hasWebhookSignatureVerify = false;
  let hasUploadGuards = false;
  let hasEnvExampleOrProdSplit = false;
  let hasSeedData = false;
  let hasSemverVersion = false;
  let hasStripeWebhooks = false;
  let hasRateLimits = false;
  let hasAiSdkUsage = false;
  let hasAiModelFallback = false;
  let hasAiCache = false;
  let hasPaymentIntegration = false;
  let hasRefundHandling = false;
  let hasFailedPaymentHandling = false;
  let hasTaxCalculation = false;
  let hasInvoiceGeneration = false;
  let hasSubscriptionBilling = false;
  let hasTokenRotation = false;
  let hasTwoFactorAuth = false;
  let hasAccountDeletion = false;
  let hasDataExport = false;
  let hasMigrationRollback = false;
  let hasCacheInvalidation = false;
  let hasIdempotency = false;
  let hasFeatureFlags = false;
  let hasCircuitBreaker = false;
  let hasStreamingAi = false;
  let hasEmbeddings = false;

  const lockfileEntries: CodeFileEntry[] = [];

  for (const rawEntry of entries.slice(0, 1500)) {
    const path = rawEntry.path.replace(/\\/g, '/');
    const lower = path.toLowerCase();
    const content = rawEntry.content;

    if (/(?:^|\/)\.github\/workflows\/[^/]+\.ya?ml$/i.test(lower)) {
      hasCiWorkflow = true;
    }
    if (
      /(?:^|\/)(?:dockerfile|docker-compose[^/]*\.ya?ml|main\.tf|chart\.ya?ml|vercel\.json|render\.ya?ml|railway\.json)$/i.test(
        lower
      )
    ) {
      hasIacOrDocker = true;
    }
    if (isTestFile(lower)) hasTests = true;
    if (/(?:drizzle|migrations|prisma\/migrations)\/.*\.sql$/i.test(lower)) {
      hasMigrations = true;
    }
    if (
      /(?:^|\/)(?:error|global-error)\.[jt]sx?$/i.test(lower) ||
      /componentDidCatch|ErrorBoundary/.test(content)
    ) {
      hasErrorBoundary = true;
    }
    if (/(?:^|\/)changelog\.md$/i.test(lower)) hasChangelog = true;
    if (/api_usage_ledger|budget_?exceeded|spend.?cap|maxBudget/i.test(content)) {
      hasSpendCapOrLedger = true;
    }
    if (/wrapUntrustedContext|<\/untrusted_input_data>/.test(content)) {
      hasUntrustedAiDelimiter = true;
    }
    if (/requireSession|requireAgencyRole|requireSuperAdmin|getSession|authenticateToken|requireAuth/.test(content)) {
      hasAuthOrRbac = true;
    }
    if (/\.index\s*\(|CREATE\s+INDEX|index\s*:\s*true/i.test(content)) {
      hasDbIndexes = true;
    }
    if (/\bnew\s+Pool\b|createPool|connectionLimit|mongoose\.connect|max:\s*\d+/i.test(content)) {
      hasDbPooling = true;
    }
    if (/\.transaction\s*\(|START\s+TRANSACTION|\bBEGIN\b[\s\S]{0,300}\bCOMMIT\b|startSession\s*\(/i.test(content)) {
      hasTransactions = true;
    }
    if (/FOR\s+UPDATE|findOneAndUpdate|\$inc\b|optimisticLock|lockVersion/i.test(content)) {
      hasRowLocking = true;
    }
    if (/\.unique\s*\(|CREATE\s+UNIQUE\s+INDEX|\bUNIQUE\b|unique\s*:\s*true/i.test(content)) {
      hasUniqueConstraint = true;
    }
    if (/\.references\s*\(|FOREIGN\s+KEY|\bREFERENCES\b|Schema\.Types\.ObjectId/i.test(content)) {
      hasForeignKeys = true;
    }
    if (/deletedAt|deleted_at|isDeleted|is_deleted|isArchived|archivedAt/i.test(content)) {
      hasSoftDeletes = true;
    }
    if (/\.limit\s*\(|\btake\s*:|\bLIMIT\b|\bpageSize\b|\.skip\s*\(|offset\s*:/i.test(content)) {
      hasPagination = true;
    }
    if (/exponential|backoff|retryDelay|retries\s*:|p-retry/i.test(content)) {
      hasBackoffRetry = true;
    }
    if (/bullmq|new\s+Queue\s*\(|new\s+Worker\s*\(|pg-boss|agenda/i.test(content)) {
      hasQueues = true;
    }
    if (/removeOnFail|dead.?letter|dlq/i.test(content)) {
      hasDeadLetterQueue = true;
    }
    if (/node-cron|CronJob|CronExpression|\bcron\b/i.test(content)) {
      hasCronJobs = true;
    }
    if (/\/webhooks?\//i.test(lower) || /\bwebhook/i.test(content)) {
      hasWebhooks = true;
    }
    if (/\bdebounce\b|useDeferredValue|clearTimeout/i.test(content)) {
      hasDebounce = true;
    }
    if (/@sentry\/|captureException|bugsnag|rollbar|newrelic/i.test(content)) {
      hasErrorTracking = true;
    }
    if (/\bpino\b|\bwinston\b|bunyan|JSON\.stringify\s*\(\s*\{[^}]*requestId/i.test(content)) {
      hasStructuredLogs = true;
    }
    if (/fallback|retry|getCached|cacheHit/i.test(content)) {
      hasFallbacks = true;
    }
    if (/\.safeParse\s*\(|\.parse\s*\(|from\s+['"]zod['"]|express-validator|\bjoi\b|\byup\b/i.test(content)) {
      hasSchemaValidation = true;
    }
    if (/\b(?:bcrypt|bcryptjs|argon2|scrypt)\b/i.test(content)) {
      hasStrongPasswordHash = true;
    }
    if (/expiresIn|maxAge|expiresAt|sessionTimeout/i.test(content)) {
      hasSessionExpiry = true;
    }
    if (/\bscopes?\s*[:=]/i.test(content)) {
      hasOAuthScopes = true;
    }
    if (/constructEvent|timingSafeEqual|verifyWebhook|x-hub-signature|stripe-signature/i.test(content)) {
      hasWebhookSignatureVerify = true;
    }
    if (/maxFileSize|MAX_.*SIZE|fileSize|allowedMime|mimetype\.startsWith/i.test(content)) {
      hasUploadGuards = true;
    }
    if (
      /\.env\.example|\.env\.sample/i.test(lower) ||
      /process\.env\.NODE_ENV/.test(content)
    ) {
      hasEnvExampleOrProdSplit = true;
    }
    if (/seed\.(?:ts|js|mjs|sql)|"seed"\s*:/.test(lower + content)) {
      hasSeedData = true;
    }
    if (
      (/(?:^|\/)package\.json$/i.test(lower) && /"version"\s*:\s*"\d+\.\d+\.\d+"/.test(content)) ||
      /\/api\/v\d+\//i.test(content)
    ) {
      hasSemverVersion = true;
    }
    if (/stripe/i.test(content) && /constructEvent|stripe-signature/i.test(content)) {
      hasStripeWebhooks = true;
    }
    if (/rate.?limit|express-rate-limit|Ratelimit|Retry-After|monthlyQuota/i.test(content)) {
      hasRateLimits = true;
    }
    if (
      /['"](?:ai|openai|@anthropic-ai\/sdk|@google\/generative-ai|@ai-sdk\/google|@ai-sdk\/anthropic|langchain)['"]/i.test(
        content
      ) ||
      /\b(?:generateText|streamText|generateObject)\s*\(/.test(content)
    ) {
      hasAiSdkUsage = true;
    }
    if (/fallback|modelPool|AI_MODEL_FAST|rotateKey/i.test(content)) {
      hasAiModelFallback = true;
    }
    if (/cache|ttl|globalCache/i.test(content)) {
      hasAiCache = true;
    }
    if (
      /stripe|razorpay|paypal|checkout|paymentIntent|createOrder|orders?\//i.test(
        content + lower
      )
    ) {
      hasPaymentIntegration = true;
    }
    if (/refund/i.test(content)) hasRefundHandling = true;
    if (/payment.?fail|declined|invoice\.payment_failed/i.test(content)) {
      hasFailedPaymentHandling = true;
    }
    if (/\btax\b|\bgst\b|\bvat\b|taxAmount/i.test(content)) {
      hasTaxCalculation = true;
    }
    if (/invoice|receipt/i.test(content + lower)) hasInvoiceGeneration = true;
    if (/subscription|prorate|recurring|planId/i.test(content)) {
      hasSubscriptionBilling = true;
    }
    if (/refreshToken|rotateToken|tokenRotation/i.test(content)) {
      hasTokenRotation = true;
    }
    if (/\btotp\b|twoFactor|two.?factor|speakeasy|otpCode|mfaEnabled/i.test(content)) {
      hasTwoFactorAuth = true;
    }
    if (/deleteAccount|deleteUser|DELETE.*\/(?:account|user|profile)/i.test(content)) {
      hasAccountDeletion = true;
    }
    if (/exportData|exportUser|csv|downloadReport/i.test(content + lower)) {
      hasDataExport = true;
    }
    if (/down\.sql|rollback|reverse/i.test(lower + content)) {
      hasMigrationRollback = true;
    }
    if (/revalidatePath|revalidateTag|invalidate|cache\.del/i.test(content)) {
      hasCacheInvalidation = true;
    }
    if (/idempoten|onConflictDoUpdate|onConflictDoNothing/i.test(content)) {
      hasIdempotency = true;
    }
    if (/featureFlag|isFeatureEnabled|LaunchDarkly|unleash/i.test(content)) {
      hasFeatureFlags = true;
    }
    if (/circuitBreaker|opossum|halfOpen/i.test(content)) {
      hasCircuitBreaker = true;
    }
    if (/streamText|EventSource|text\/event-stream/i.test(content)) {
      hasStreamingAi = true;
    }
    if (/embeddings|pgvector|pinecone|qdrant|vector/i.test(content)) {
      hasEmbeddings = true;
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

    // Rule 0b: Dockerfile & Compose IaC Security Rules (Trivy/IaC parity)
    if (/(?:^|\/)dockerfile(?:\.[a-z0-9_-]+)?$/i.test(lower)) {
      const latestMatch = /^FROM\s+([^\s:]+):latest\b/im.exec(content);
      if (latestMatch) {
        findings.push(
          makeSecurityFinding({
            category: 'architecture_ops',
            ruleId: 'dockerfile-latest-base-image',
            cweId: 'CWE-1104',
            checklistItemKeys: ['prod-073', 'arch-003', 'arch-021'],
            severity: 'low',
            urlOrFile: path,
            lineNumber: lineAt(content, latestMatch.index),
            title: `Dockerfile uses mutable ":latest" base image (${latestMatch[1]})`,
            description: 'Using :latest tags undermines reproducible builds and can unexpectedly pull breaking or vulnerable image layers.',
            evidenceMasked: latestMatch[0],
            recommendation: 'Pin an immutable version tag or SHA-256 digest (e.g. node:22.14-alpine).',
          })
        );
      }

      if (
        /\b(?:CMD|ENTRYPOINT|RUN|COPY|EXPOSE)\b/i.test(content) &&
        !/^\s*USER\s+(?!root\b)[a-z0-9_-]+/im.test(content)
      ) {
        findings.push(
          makeSecurityFinding({
            category: 'architecture_ops',
            ruleId: 'dockerfile-running-as-root',
            cweId: 'CWE-250',
            owaspRef: 'A05:2021-Security Misconfiguration',
            checklistItemKeys: ['prod-062', 'arch-003'],
            severity: 'medium',
            urlOrFile: path,
            lineNumber: 1,
            title: 'Dockerfile lacks non-root USER instruction',
            description: 'Running application processes as container root increases blast radius if RCE or path traversal occurs.',
            evidenceMasked: `${path} has no non-root USER directive`,
            recommendation: 'Create a dedicated non-root user and switch via USER node (or USER appuser) before CMD.',
          })
        );
      }

      const envSecretMatch =
        /^\s*(?:ENV|ARG)\s+[A-Z0-9_]*(?:SECRET|PASSWORD|PRIVATE_KEY|API_KEY|TOKEN)\s*=\s*["']?([^\s"'\n]{6,})/im.exec(
          content
        );
      if (envSecretMatch && !/\$\{|\$/.test(envSecretMatch[1]!)) {
        findings.push(
          makeSecurityFinding({
            category: 'secrets',
            ruleId: 'dockerfile-secret-arg-env',
            cweId: 'CWE-798',
            checklistItemKeys: ['prod-068', 'arch-015'],
            severity: 'critical',
            urlOrFile: path,
            lineNumber: lineAt(content, envSecretMatch.index),
            title: 'Dockerfile bakes plaintext secret literal in ENV/ARG',
            description: 'Secrets baked in Dockerfile ENV/ARG remain readable via docker history & image layers.',
            evidenceMasked: `layer_var=${maskSecretValue(envSecretMatch[1]!)}`,
            recommendation: 'Inject secrets strictly at runtime via environment files/secret mounts, never Dockerfile ENV/ARG.',
          })
        );
      }
    }

    if (/docker-compose[^/]*\.ya?ml$/i.test(lower)) {
      const dbPortMatch =
        /^\s*-\s*["']?(?:0\.0\.0\.0:)?(5432|6379|27017|3306):(?:5432|6379|27017|3306)["']?/im.exec(
          content
        );
      if (dbPortMatch) {
        findings.push(
          makeSecurityFinding({
            category: 'exposure_cors',
            ruleId: 'compose-exposed-db-port',
            cweId: 'CWE-284',
            checklistItemKeys: ['arch-014'],
            severity: 'high',
            urlOrFile: path,
            lineNumber: lineAt(content, dbPortMatch.index),
            title: `Docker Compose binds database/cache port (${dbPortMatch[1]}) publicly`,
            description: 'Publishing internal Postgres/Redis/Mongo ports without 127.0.0.1 exposes services on public interfaces.',
            evidenceMasked: dbPortMatch[0].trim(),
            recommendation: 'Remove external ports: mapping on internal DBs or bind strictly to 127.0.0.1:PORT.',
          })
        );
      }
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
    const frontendUi = isFrontendBrowserFile(lower, content);
    const sqliSinkMatch =
      /(?:sql\.raw|\.(?:query|execute|unsafe)\s*\()\s*`[^`]*\$\{[^}]+\}[^`]*`/.exec(
        content
      );
    const sqlGrammarMatch = !frontendUi
      ? /\b(?:SELECT\s+[\w*,\s()."'`]+\s+FROM\s+[a-z0-9_."`]+|INSERT\s+INTO\s+[a-z0-9_."`]+|UPDATE\s+[a-z0-9_."`]+\s+SET\s+[a-z0-9_."`]+=|DELETE\s+FROM\s+[a-z0-9_."`]+)[^;\n`]{0,120}\$\{[^}]+\}/i.exec(
          content
        )
      : null;
    const sqliMatch = sqliSinkMatch ?? sqlGrammarMatch;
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

    // 9. Weak Password Hashing (#54) — require password hashing on same expression (ignore sha256 of resetToken/OTP)
    const weakHashMatch =
      /createHash\s*\(\s*['"](?:md5|sha1|sha256)['"]\s*\)\s*\.update\s*\(\s*([^)]+)\)\s*\.digest/i.exec(
        content
      );
    const hashArg = weakHashMatch?.[1] ?? '';
    const isHashingPasswordInput =
      /\b(?:password|passwd|pwd)\b/i.test(hashArg) &&
      !/reset|token|nonce|otp/i.test(hashArg);
    if (weakHashMatch && isHashingPasswordInput) {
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

    // 14. External Fetch Timeout (#20) — server-side/worker files only
    const bareFetchMatch = /\bfetch\s*\([^)]+\)/.exec(content);
    if (
      bareFetchMatch &&
      !frontendUi &&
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

    // 17. Express / Fastify Backend Security Rules (Auth, Price Tamper #4, Qty -1 #5, Multer Upload #12)
    const isExpressRouteFile =
      !frontendUi &&
      /(?:^|\/)(?:routes?|controllers?|api)\/[^/]+\.[jt]s$/i.test(lower) &&
      /\b(?:router|app)\.(?:get|post|put|patch|delete)\s*\(/i.test(content);

    if (isExpressRouteFile) {
      const mutatingParamRoute =
        /\b(?:router|app)\.(?:put|patch|delete|get)\s*\(\s*['"][^'"]*:[a-zA-Z0-9_]+[^'"]*['"]\s*,([\s\S]{0,120})/i.exec(
          content
        );
      const isPublicReadRoute =
        mutatingParamRoute && /\b\.get\s*\(/i.test(mutatingParamRoute[0]) && /(?:product|categor|catalog|brand|part|health)/i.test(lower);
      if (
        mutatingParamRoute &&
        !isPublicReadRoute &&
        !/(?:auth|protect|verify|session|jwt|admin|require|guard|middleware)/i.test(
          mutatingParamRoute[1] + content.slice(0, 600)
        )
      ) {
        findings.push(
          makeSecurityFinding({
            category: 'auth_rbac',
            ruleId: 'express-route-missing-auth',
            cweId: 'CWE-639',
            owaspRef: 'A01:2021-Broken Access Control',
            checklistItemKeys: ['arch-013', 'prod-062'],
            severity: 'high',
            urlOrFile: path,
            lineNumber: lineAt(content, mutatingParamRoute.index),
            title: 'Parameterized Express route may lack auth/ownership middleware',
            description: 'Route accepts resource :id parameter without visible authentication or ownership middleware guard.',
            evidenceMasked: mutatingParamRoute[0].slice(0, 120),
            recommendation: 'Attach JWT/session auth middleware and verify req.user owns the requested record (or holds admin role).',
          })
        );
      }

      const priceTrustMatch =
        /(?:order|checkout|cart|payment)[\s\S]{0,200}\b(?:req\.body\.(?:price|total|amount|unitPrice|discount))\b/i.exec(
          content
        );
      if (priceTrustMatch && !/product\.price|findById|findOne|pricing/i.test(content)) {
        findings.push(
          makeSecurityFinding({
            category: 'injection_ssrf',
            ruleId: 'client-supplied-price-trust',
            cweId: 'CWE-472',
            owaspRef: 'A04:2021-Insecure Design',
            checklistItemKeys: ['arch-023'],
            severity: 'critical',
            urlOrFile: path,
            lineNumber: lineAt(content, priceTrustMatch.index),
            title: 'Order/checkout route trusts client-supplied price or total directly',
            description: 'Reading monetary prices from req.body lets attackers modify prices or totals in transit (Attack #4).',
            evidenceMasked: priceTrustMatch[0].slice(0, 120),
            recommendation: 'Recompute line-item prices, discounts, and order totals strictly from authoritative DB records on the server.',
          })
        );
      }

      const qtyMatch =
        /\b(?:req\.body\.(?:quantity|qty))\b/i.exec(content);
      if (
        qtyMatch &&
        !/(?:<=?\s*0|>\s*0|>=?\s*1|Math\.max\s*\(\s*1|positive\s*\(|min\s*\(\s*1)/i.test(
          content
        )
      ) {
        findings.push(
          makeSecurityFinding({
            category: 'injection_ssrf',
            ruleId: 'missing-positive-qty-validation',
            cweId: 'CWE-20',
            owaspRef: 'A04:2021-Insecure Design',
            checklistItemKeys: ['arch-023', 'prod-048'],
            severity: 'high',
            urlOrFile: path,
            lineNumber: lineAt(content, qtyMatch.index),
            title: 'Order/cart quantity lacks strict positive integer check (>= 1)',
            description: 'Unvalidated quantities let attackers submit -1 or fractional quantities to invert totals (Attack #5).',
            evidenceMasked: qtyMatch[0],
            recommendation: 'Enforce Number.isInteger(qty) && qty >= 1 on every cart and order endpoint.',
          })
        );
      }
    }

    if (!frontendUi && /\bmulter\s*\(/.test(content) && !/(?:limits\s*:|fileSize|fileFilter)/i.test(content)) {
      findings.push(
        makeSecurityFinding({
          category: 'injection_ssrf',
          ruleId: 'upload-missing-size-mime-check',
          cweId: 'CWE-434',
          owaspRef: 'A04:2021-Insecure Design',
          checklistItemKeys: ['prod-060', 'arch-024'],
          severity: 'high',
          urlOrFile: path,
          lineNumber: lineAt(content, content.indexOf('multer')),
          title: 'Multer file upload configured without fileSize limits or fileFilter MIME check',
          description: 'Unrestricted Multer uploads allow oversized DoS payloads or dangerous HTML/SVG/executable uploads (Attack #12).',
          evidenceMasked: `multer() in ${path} missing limits/fileFilter`,
          recommendation: 'Configure limits: { fileSize } and a strict fileFilter MIME allowlist.',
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

  // Optional Deleted Git History Secrets Scan (Gitleaks-parity commit diff sweep)
  if (options.gitHistoryLogs && options.gitHistoryLogs.length > 0) {
    for (const hist of options.gitHistoryLogs) {
      findings.push(...scanGitCommitHistoryText(hist.diffText, hist.repoTag));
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

  const calibratedFindings = [
    ...applyLearnedSuppressions(findings, options.suppressions).findings,
  ];
  findings.length = 0;
  findings.push(...calibratedFindings);

  const hasRule = (ruleId: string) => findings.some((f) => f.ruleId === ruleId);
  const aiStatus = (ready: boolean, labelReady: string, labelMissing: string): 'pass' | 'warn' | 'not_applicable' =>
    !hasAiSdkUsage ? 'not_applicable' : ready ? 'pass' : 'warn';

  // Compute Checklist Updates across auto_repo checks
  checklistUpdates.push(
    {
      checklistScope: 'production_103',
      itemKey: 'prod-001',
      status: hasDbIndexes ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasDbIndexes
        ? 'Database indexes detected in schema/migrations.'
        : 'No explicit CREATE INDEX / .index() definitions matched in scanned files.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-002',
      status: hasRule('potential-n-plus-one-query') ? 'fail' : 'pass',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasRule('potential-n-plus-one-query')
        ? 'Potential awaited DB query inside loop detected.'
        : 'Zero N+1 DB loop anti-patterns detected in scanned code.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-003',
      status: hasDbPooling ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasDbPooling
        ? 'Database connection pool / bounded client detected.'
        : 'No explicit DB pool configuration matched in scanned files.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-008',
      status: hasTransactions ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasTransactions
        ? 'Database transactions detected for multi-step writes.'
        : 'No explicit transaction wrapper matched in scanned files.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-010',
      status: hasRowLocking ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasRowLocking
        ? 'Atomic update / pessimistic or optimistic locking patterns detected.'
        : 'No FOR UPDATE / atomic $inc / lockVersion patterns matched.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-011',
      status: hasUniqueConstraint ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasUniqueConstraint
        ? 'Database UNIQUE constraint / unique index definitions found.'
        : 'No UNIQUE constraint definitions matched in schema.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-012',
      status: hasForeignKeys ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasForeignKeys
        ? 'Relational foreign-key / ObjectId references detected.'
        : 'No foreign key REFERENCES matched.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-013',
      status: hasSoftDeletes ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasSoftDeletes
        ? 'Soft-delete / archive column fields detected.'
        : 'No deletedAt / isArchived soft-delete field detected.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-014',
      status: hasPagination ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasPagination
        ? 'Query pagination (.limit / take / pageSize) detected.'
        : 'No explicit query limit/pagination matched.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-015',
      status: hasRule('sql-naive-timestamp') ? 'warn' : 'pass',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasRule('sql-naive-timestamp')
        ? 'Naive SQL TIMESTAMP column found without WITH TIME ZONE.'
        : 'No naive SQL TIMESTAMP definitions flagged.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-020',
      status: hasRule('fetch-missing-timeout') ? 'warn' : 'pass',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasRule('fetch-missing-timeout')
        ? 'Outbound server fetch() call missing AbortSignal.timeout().'
        : 'No untimeouted server-side fetch() calls detected.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-021',
      status: hasBackoffRetry ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasBackoffRetry
        ? 'Retry / exponential backoff helper detected.'
        : 'No explicit retry backoff helper matched in repo.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-023',
      status: hasQueues ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasQueues
        ? 'Background queue library (BullMQ / Queue) detected.'
        : 'No async job queue worker detected.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-024',
      status: hasQueues ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasQueues
        ? 'Dedicated background worker handlers detected.'
        : 'Verify slow exports/emails run asynchronously.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-025',
      status: hasDeadLetterQueue ? 'pass' : hasQueues ? 'warn' : 'not_applicable',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasDeadLetterQueue
        ? 'Failed-job retention / DLQ configuration detected.'
        : hasQueues
        ? 'Queue detected without explicit failed-job DLQ settings.'
        : 'No background queue system detected in scanned code.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-026',
      status: hasCronJobs ? 'pass' : 'not_applicable',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasCronJobs
        ? 'Scheduled cron job definitions detected.'
        : 'No cron scheduler definitions found in scanned files.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-027',
      status: hasWebhooks ? 'pass' : 'not_applicable',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasWebhooks
        ? 'Webhook receiver / handler endpoints detected.'
        : 'No webhook endpoints found in scanned repositories.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-029',
      status: hasDebounce ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasDebounce
        ? 'Input debounce / timer cleanup detected.'
        : 'Verify rapid search/filter inputs are debounced in UI.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-034',
      status: hasErrorTracking ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasErrorTracking
        ? 'Automated crash/error reporter (Sentry/Bugsnag) detected.'
        : 'No Sentry/Rollbar/Bugsnag error tracker found in code.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-035',
      status: hasRule('sensitive-data-in-logs')
        ? 'fail'
        : hasStructuredLogs
        ? 'pass'
        : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasRule('sensitive-data-in-logs')
        ? 'Sensitive credential/header logged in console output.'
        : hasStructuredLogs
        ? 'Structured logger detected with zero credential leaks.'
        : 'No structured JSON logger (pino/winston) detected; consider replacing raw console logs.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-046',
      status: hasFallbacks ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasFallbacks
        ? 'Cache/fallback degradation paths detected.'
        : 'Verify graceful cache fallbacks when external APIs fail.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-048',
      status: hasRule('api-missing-zod-validation')
        ? 'fail'
        : hasSchemaValidation
        ? 'pass'
        : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasRule('api-missing-zod-validation')
        ? 'One or more API routes parse req.json() without Zod schema validation.'
        : hasSchemaValidation
        ? 'Schema input validation (Zod/Joi/Yup) verified across codebase.'
        : 'Verify request payload validation middleware on all write routes.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-049',
      status: hasRule('sql-string-interpolation') ? 'fail' : 'pass',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasRule('sql-string-interpolation')
        ? 'Dynamic string interpolation found in raw SQL query.'
        : 'Zero raw SQL string interpolation detected in scanned repositories.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-053',
      status: hasRule('unvalidated-fetch-ssrf') ? 'fail' : 'pass',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasRule('unvalidated-fetch-ssrf')
        ? 'User-controlled URL passed to server fetch() without SSRF guard.'
        : 'No unvalidated request-input SSRF sinks detected.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-054',
      status: hasRule('weak-password-hash')
        ? 'fail'
        : hasStrongPasswordHash
        ? 'pass'
        : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasRule('weak-password-hash')
        ? 'Weak/fast password hashing detected.'
        : hasStrongPasswordHash
        ? 'Strong salted password hashing (bcrypt/argon2/scrypt) detected.'
        : 'No direct password hashing calls found (verify managed auth or bcrypt/argon2).',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-055',
      status: hasSessionExpiry ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasSessionExpiry
        ? 'Explicit JWT/session expiration (expiresIn/maxAge) configured.'
        : 'No explicit expiresIn/maxAge session lifetime matched.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-057',
      status: hasOAuthScopes ? 'pass' : 'not_applicable',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasOAuthScopes
        ? 'Explicit OAuth scopes configuration detected.'
        : 'No OAuth provider scopes matched in scanned code.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-059',
      status: hasRule('webhook-missing-signature-check')
        ? 'fail'
        : hasWebhookSignatureVerify
        ? 'pass'
        : hasWebhooks
        ? 'warn'
        : 'not_applicable',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasRule('webhook-missing-signature-check')
        ? 'Webhook POST endpoint lacks cryptographic signature check.'
        : hasWebhookSignatureVerify
        ? 'Cryptographic webhook signature verification detected.'
        : hasWebhooks
        ? 'Webhook references found; confirm HMAC verification.'
        : 'No incoming payment/third-party webhook endpoints found.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-060',
      status: hasRule('upload-missing-size-mime-check')
        ? 'fail'
        : hasUploadGuards
        ? 'pass'
        : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasRule('upload-missing-size-mime-check')
        ? 'Upload endpoint missing MIME/size guards.'
        : hasUploadGuards
        ? 'Upload file size and MIME guards detected.'
        : 'Confirm file size and MIME allowlist if file uploads are enabled.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-062',
      status:
        hasRule('api-route-missing-server-auth') ||
        hasRule('mass-assignment-role-signup')
          ? 'fail'
          : hasAuthOrRbac
          ? 'pass'
          : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasAuthOrRbac
        ? 'Server-side RBAC/auth middleware detected.'
        : 'Verify least-privilege role enforcement server-side.',
    },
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
      itemKey: 'prod-068',
      status: hasRule('committed-env-file')
        ? 'fail'
        : hasEnvExampleOrProdSplit
        ? 'pass'
        : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasRule('committed-env-file')
        ? 'Committed .env secrets file detected in repo!'
        : hasEnvExampleOrProdSplit
        ? 'Zero committed .env secrets; .env.example / NODE_ENV separation present.'
        : 'Zero committed .env secrets detected.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-070',
      status: hasSeedData ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasSeedData
        ? 'Seed script/data detected.'
        : 'No dedicated database seed script matched.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-071',
      status: hasSemverVersion ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasSemverVersion
        ? 'Semantic package/API version detected.'
        : 'Confirm explicit SemVer release numbering.',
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
      itemKey: 'prod-077',
      status: hasRule('webhook-missing-signature-check')
        ? 'fail'
        : hasStripeWebhooks
        ? 'pass'
        : 'not_applicable',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasStripeWebhooks
        ? 'Verified Stripe webhook handler detected.'
        : 'No Stripe webhook integration detected in scanned repositories.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-083',
      status: hasRateLimits || hasSpendCapOrLedger ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasRateLimits || hasSpendCapOrLedger
        ? 'Rate limit / quota enforcement logic detected.'
        : 'No API/usage quota rate limiter detected in scanned code.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-091',
      status: hasRule('ai-prompt-injection-system-concat')
        ? 'fail'
        : !hasAiSdkUsage
        ? 'not_applicable'
        : hasUntrustedAiDelimiter
        ? 'pass'
        : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: !hasAiSdkUsage
        ? 'No LLM/AI SDK imports detected in scanned codebase.'
        : hasUntrustedAiDelimiter
        ? 'Untrusted AI context delimiter helper detected.'
        : 'Verify AI prompts isolate untrusted text cleanly.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-092',
      status: aiStatus(hasSpendCapOrLedger, 'AI token cost tracking ledger found.', 'Add per-request input/output token tracking.'),
      autoSource: 'step4:code-scanner',
      evidenceSummary: !hasAiSdkUsage
        ? 'No LLM/AI SDK imports detected.'
        : hasSpendCapOrLedger
        ? 'Token/API ledger logging detected.'
        : 'No token cost tracking ledger detected.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-093',
      status: aiStatus(hasSpendCapOrLedger, 'AI budget cap & usage ledger guards detected.', 'Add hard monthly spend cap guard before LLM calls.'),
      autoSource: 'step4:code-scanner',
      evidenceSummary: !hasAiSdkUsage
        ? 'No LLM/AI SDK imports detected.'
        : hasSpendCapOrLedger
        ? 'AI budget cap & usage ledger guards detected.'
        : 'No API spend cap or ledger enforcement found in scanned files.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-095',
      status: aiStatus(hasAiModelFallback, 'Model fallback / multi-key rotation detected.', 'Configure fallback AI model on timeout/outage.'),
      autoSource: 'step4:code-scanner',
      evidenceSummary: !hasAiSdkUsage ? 'No LLM/AI SDK imports detected.' : 'Model fallback check completed.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-097',
      status: aiStatus(hasBackoffRetry || hasRateLimits, 'Retry/rate-limit handling detected.', 'Handle 429 rate-limit retries cleanly.'),
      autoSource: 'step4:code-scanner',
      evidenceSummary: !hasAiSdkUsage ? 'No LLM/AI SDK imports detected.' : 'AI 429 handling inspected.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-098',
      status: aiStatus(hasTests, 'Automated test suite present alongside AI SDK.', 'Add prompt regression eval fixtures.'),
      autoSource: 'step4:code-scanner',
      evidenceSummary: !hasAiSdkUsage ? 'No LLM/AI SDK imports detected.' : 'Eval suite presence checked.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-099',
      status: aiStatus(hasSchemaValidation, 'Structured Zod validation detected for outputs.', 'Validate LLM outputs against Zod schemas.'),
      autoSource: 'step4:code-scanner',
      evidenceSummary: !hasAiSdkUsage ? 'No LLM/AI SDK imports detected.' : 'Structured output schema check completed.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-101',
      status: !hasAiSdkUsage ? 'not_applicable' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: !hasAiSdkUsage ? 'No LLM/AI vector search detected.' : 'Verify tenant metadata filtering if vector DB is queried.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-102',
      status: aiStatus(hasAiCache, 'AI/API caching layer detected.', 'Cache repeated prompt responses.'),
      autoSource: 'step4:code-scanner',
      evidenceSummary: !hasAiSdkUsage ? 'No LLM/AI SDK imports detected.' : 'Prompt caching signals checked.',
    },
    {
      checklistScope: 'architecture_resilience',
      itemKey: 'arch-003',
      status: hasIacOrDocker ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasIacOrDocker
        ? 'Docker/container deployment manifests present.'
        : 'No Dockerfile/compose/Kubernetes manifest found.',
    },
    {
      checklistScope: 'architecture_resilience',
      itemKey: 'arch-005',
      status: hasQueues ? 'pass' : 'not_applicable',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasQueues
        ? 'Async worker queue pipeline detected.'
        : 'No distributed queue middleware detected.',
    },
    {
      checklistScope: 'architecture_resilience',
      itemKey: 'arch-006',
      status: hasDbPooling && hasDbIndexes ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: `Pooling=${hasDbPooling}, DBIndexes=${hasDbIndexes}.`,
    },
    {
      checklistScope: 'architecture_resilience',
      itemKey: 'arch-009',
      status: hasRowLocking && hasTransactions ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: `Transactions=${hasTransactions}, RowLocking=${hasRowLocking}.`,
    },
    {
      checklistScope: 'architecture_resilience',
      itemKey: 'arch-010',
      status: hasSchemaValidation ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasSchemaValidation
        ? 'Runtime schema validation (Zod/Joi) detected.'
        : 'No runtime validation schema package matched.',
    },
    {
      checklistScope: 'architecture_resilience',
      itemKey: 'arch-013',
      status:
        hasRule('sql-missing-rls') || hasRule('api-route-missing-server-auth')
          ? 'fail'
          : hasAuthOrRbac
          ? 'pass'
          : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasAuthOrRbac
        ? 'Server-side RBAC/session guards inspected across routes.'
        : 'Verify RBAC & tenant RLS guards on all routes.',
    },
    {
      checklistScope: 'architecture_resilience',
      itemKey: 'arch-017',
      status: hasSpendCapOrLedger || hasRateLimits ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasSpendCapOrLedger || hasRateLimits
        ? 'Quota/rate-limit safeguards matched.'
        : 'Verify container memory & API budget caps.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-005',
      status: hasMigrationRollback ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasMigrationRollback
        ? 'Rollback / down-migration references found.'
        : 'Add explicit rollback steps or snapshot restore playbook before destructive migrations.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-009',
      status: hasTransactions || hasRowLocking ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary:
        hasTransactions || hasRowLocking
          ? 'Transactional / atomic update safeguards matched in DB layer.'
          : 'Confirm atomic updates or locks on concurrent writes.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-017',
      status: hasCacheInvalidation ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasCacheInvalidation
        ? 'Explicit cache invalidation / revalidation calls detected.'
        : 'Verify cache eviction/revalidation after writes.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-022',
      status: hasIdempotency ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasIdempotency
        ? 'Idempotency key / upsert conflict handling matched.'
        : 'Add Idempotency-Key / unique request guards on order & payment endpoints.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-028',
      status: !hasWebhooks
        ? 'not_applicable'
        : hasIdempotency
        ? 'pass'
        : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: !hasWebhooks
        ? 'No incoming webhooks detected in repository.'
        : hasIdempotency
        ? 'Idempotent webhook event handling matched.'
        : 'Deduplicate repeated incoming webhook deliveries by event ID.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-043',
      status: hasFeatureFlags ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasFeatureFlags
        ? 'Feature flag checks matched in code.'
        : 'Consider env/feature toggles for gradual risky rollouts.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-045',
      status: hasCircuitBreaker ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasCircuitBreaker
        ? 'Circuit breaker pattern matched.'
        : 'Add circuit breaking / cooldown around unstable upstream APIs.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-056',
      status: hasTokenRotation ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasTokenRotation
        ? 'Refresh token rotation / revocation logic matched.'
        : 'Verify token rotation & immediate session revocation.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-058',
      status: hasTwoFactorAuth ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasTwoFactorAuth
        ? '2FA / OTP verification support matched.'
        : 'Add 2FA / TOTP MFA for privileged admin accounts.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-078',
      status: !hasPaymentIntegration
        ? 'not_applicable'
        : hasFailedPaymentHandling
        ? 'pass'
        : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: !hasPaymentIntegration
        ? 'No payment/checkout integration detected.'
        : hasFailedPaymentHandling
        ? 'Declined/failed payment error handling matched.'
        : 'Verify declined card & payment failure user feedback paths.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-079',
      status: !hasPaymentIntegration
        ? 'not_applicable'
        : hasRefundHandling
        ? 'pass'
        : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: !hasPaymentIntegration
        ? 'No payment integration detected.'
        : hasRefundHandling
        ? 'Refund workflow references matched in code.'
        : 'Verify refund & order cancellation state transitions.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-080',
      status: !hasSubscriptionBilling ? 'not_applicable' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: !hasSubscriptionBilling
        ? 'No recurring subscription billing detected (one-time/non-subscription site).'
        : 'Subscription billing found; confirm mid-cycle proration rules.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-081',
      status: !hasPaymentIntegration
        ? 'not_applicable'
        : hasTaxCalculation
        ? 'pass'
        : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: !hasPaymentIntegration
        ? 'No checkout integration detected.'
        : hasTaxCalculation
        ? 'Regional GST / VAT / sales tax calculation matched.'
        : 'Verify GST/VAT/tax calculation on checkout totals.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-082',
      status: !hasPaymentIntegration
        ? 'not_applicable'
        : hasInvoiceGeneration
        ? 'pass'
        : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: !hasPaymentIntegration
        ? 'No payment integration detected.'
        : hasInvoiceGeneration
        ? 'Order receipt / invoice generation logic matched.'
        : 'Verify downloadable tax invoices/receipts after order completion.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-084',
      status: hasAccountDeletion ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasAccountDeletion
        ? 'User account deletion endpoint/flow matched.'
        : 'Provide self-service account deletion or clear privacy erasure process.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-085',
      status: hasDataExport ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasDataExport
        ? 'Data export capability matched in code.'
        : 'Verify user/admin data export support if regulated data is stored.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-094',
      status: !hasAiSdkUsage ? 'not_applicable' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: !hasAiSdkUsage
        ? 'No LLM/AI SDK imports detected.'
        : 'Confirm prompt history truncation within model context limits.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-096',
      status: !hasAiSdkUsage
        ? 'not_applicable'
        : hasStreamingAi
        ? 'pass'
        : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: !hasAiSdkUsage
        ? 'No LLM/AI SDK imports detected.'
        : hasStreamingAi
        ? 'Streaming LLM/SSE response detected.'
        : 'Consider streaming long AI outputs to avoid UI spinners.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-100',
      status: !hasAiSdkUsage
        ? 'not_applicable'
        : hasEmbeddings
        ? 'pass'
        : 'not_applicable',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasEmbeddings
        ? 'Embedding / vector pipeline matched.'
        : 'No vector embeddings used in scanned repositories.',
    },
    {
      checklistScope: 'architecture_resilience',
      itemKey: 'arch-020',
      status: hasSemverVersion ? 'pass' : 'warn',
      autoSource: 'step4:code-scanner',
      evidenceSummary: hasSemverVersion
        ? 'SemVer version markers detected.'
        : 'Confirm SemVer release discipline.',
    },
    {
      checklistScope: 'architecture_resilience',
      itemKey: 'arch-021',
      status: osvResult.vulnerablePackagesCount === 0 ? 'pass' : 'fail',
      autoSource: 'step4:osv-dev',
      evidenceSummary: `OSV.dev scanned ${osvResult.checkedCount} dependency versions (${osvResult.vulnerablePackagesCount} vulnerable).`,
    }
  );
  checklistUpdates.push({
    checklistScope: 'production_103',
    itemKey: 'prod-072',
    status: hasChangelog ? 'pass' : 'warn',
    autoSource: 'step4:code-scanner',
    evidenceSummary: hasChangelog
      ? 'CHANGELOG.md detected in repository root.'
      : 'No CHANGELOG.md release notes file detected in repository root.',
  });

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

/**
 * Scans bounded `git log -p` commit diffs for secrets/keys that may have been
 * committed earlier and later deleted from HEAD (preventing silent Git history exposure).
 */
export function scanGitCommitHistoryText(
  diffText: string,
  repoLabel = 'git-history'
): SecurityFinding[] {
  if (!diffText || diffText.trim().length === 0) return [];
  const addedLines: string[] = [];
  let currentCommit = 'commit';
  for (const line of diffText.split(/\r?\n/)) {
    if (line.startsWith('commit ')) {
      currentCommit = line.slice(7, 15);
      continue;
    }
    if (line.startsWith('+') && !line.startsWith('+++')) {
      addedLines.push(line.slice(1));
    }
    if (addedLines.length >= 4000) break;
  }

  if (addedLines.length === 0) return [];
  const scan = scanCodeTextForLeaks({
    sourceUrl: `${repoLabel}@git-history(${currentCommit})`,
    code: addedLines.join('\n'),
    isFirstParty: false,
  });

  return scan.findings.map((f) => ({
    ...f,
    category: 'secrets',
    ruleId: 'git-history-deleted-secret',
    title: `Credential detected in Git commit history (${repoLabel})`,
    description:
      'Secret token or credential assignment appears in historical Git commits (even if removed from latest files).',
    recommendation:
      'Rotate the compromised credential immediately and rewrite Git history (git-filter-repo) if repository was shared.',
  }));
}
