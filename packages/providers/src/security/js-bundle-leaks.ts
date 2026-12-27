import { validateHttpTargetUrl } from '../audit/validate-target.js';
import {
  makeSecurityFinding,
  maskSecretValue,
  type SecurityChecklistUpdate,
  type SecurityFinding,
} from './types.js';

export interface JsBundleScanResult {
  score: number;
  findings: SecurityFinding[];
  checklistUpdates: SecurityChecklistUpdate[];
  jsBytesAnalyzed: number;
  sourceMapsExposed: number;
  leakedSecretsCount: number;
}

interface SecretSignature {
  id: string;
  label: string;
  severity: 'critical' | 'high' | 'medium';
  regex: RegExp;
}

const SECRET_SIGNATURES: readonly SecretSignature[] = [
  {
    id: 'leaked-stripe-secret',
    label: 'Stripe Live Secret/Restricted Key',
    severity: 'critical',
    regex: /\b(?:sk_live|rk_live)_[0-9a-zA-Z]{16,}\b/g,
  },
  {
    id: 'leaked-aws-access-key',
    label: 'AWS Access Key ID',
    severity: 'critical',
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  },
  {
    id: 'leaked-anthropic-key',
    label: 'Anthropic API Key',
    severity: 'critical',
    regex: /\bsk-ant-[a-zA-Z0-9_-]{20,}\b/g,
  },
  {
    id: 'leaked-openai-key',
    label: 'OpenAI API Key',
    severity: 'high',
    regex: /\bsk-(?:proj-)?[a-zA-Z0-9_-]{28,}\b/g,
  },
  {
    id: 'leaked-github-token',
    label: 'GitHub Personal/OAuth Token',
    severity: 'critical',
    regex: /\bgh[pousr]_[A-Za-z0-9_]{24,}\b/g,
  },
  {
    id: 'leaked-slack-token',
    label: 'Slack Token',
    severity: 'high',
    regex: /\bxox[baprs]-[0-9a-zA-Z-]{12,}\b/g,
  },
  {
    id: 'leaked-private-key',
    label: 'Private Cryptographic Key Block',
    severity: 'critical',
    regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/g,
  },
  {
    id: 'leaked-db-dsn',
    label: 'Database Connection String with Password',
    severity: 'critical',
    regex: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?):\/\/[^:\s"']+:[^@\s"']+@[a-zA-Z0-9.-]+/g,
  },
  {
    id: 'exposed-google-api-key',
    label: 'Google API Key in Frontend Bundle (verify referrer restrictions)',
    severity: 'medium',
    regex: /\bAIza[0-9A-Za-z_-]{35}\b/g,
  },
];

const LOCAL_STORAGE_TOKEN_REGEX =
  /\b(?:localStorage|sessionStorage)\.setItem\(\s*['"]([^'"]*(?:token|jwt|auth|session|secret|bearer)[^'"]*)['"]/gi;

const DOM_XSS_SINK_REGEX = /\b(?:document\.write|eval)\s*\(/g;

const THIRD_PARTY_SKIP_HOSTS = new Set([
  'www.googletagmanager.com',
  'www.google-analytics.com',
  'connect.facebook.net',
  'static.hotjar.com',
  'clarity.ms',
  'www.clarity.ms',
]);

function compareSemverTuple(a: [number, number, number], b: [number, number, number]): number {
  for (let i = 0; i < 3; i++) {
    if (a[i]! !== b[i]!) return a[i]! - b[i]!;
  }
  return 0;
}

function detectOutdatedFrontendLibs(
  sourceUrl: string,
  content: string,
  findings: SecurityFinding[]
): number {
  let penalty = 0;
  const jqueryMatch =
    /jquery[.-](\d+)\.(\d+)\.(\d+)/i.exec(sourceUrl) ??
    /jQuery\s+v?(\d+)\.(\d+)\.(\d+)/i.exec(content.slice(0, 4096));
  if (jqueryMatch) {
    const ver: [number, number, number] = [
      Number(jqueryMatch[1]),
      Number(jqueryMatch[2]),
      Number(jqueryMatch[3]),
    ];
    if (compareSemverTuple(ver, [3, 5, 0]) < 0) {
      penalty += 10;
      findings.push(
        makeSecurityFinding({
          category: 'dependencies',
          ruleId: 'retirejs-outdated-jquery',
          cweId: 'CWE-79',
          owaspRef: 'A06:2021-Vulnerable and Outdated Components',
          checklistItemKeys: ['prod-061'],
          severity: 'medium',
          urlOrFile: sourceUrl,
          title: `Outdated jQuery (${ver.join('.')}) with known XSS CVEs`,
          description: 'jQuery versions below 3.5.0 contain known HTML prefFilter XSS vulnerabilities.',
          evidenceMasked: `detected jQuery ${ver.join('.')}`,
          recommendation: 'Upgrade jQuery to >= 3.7.1 (or remove unused jQuery dependency).',
        })
      );
    }
  }

  const lodashMatch =
    /lodash(?:\.min)?[.-]?v?(\d+)\.(\d+)\.(\d+)/i.exec(sourceUrl) ??
    /@license[\s\S]{0,120}?Lodash\s+(\d+)\.(\d+)\.(\d+)/i.exec(content.slice(0, 4096));
  if (lodashMatch) {
    const ver: [number, number, number] = [
      Number(lodashMatch[1]),
      Number(lodashMatch[2]),
      Number(lodashMatch[3]),
    ];
    if (compareSemverTuple(ver, [4, 17, 21]) < 0) {
      penalty += 10;
      findings.push(
        makeSecurityFinding({
          category: 'dependencies',
          ruleId: 'retirejs-outdated-lodash',
          cweId: 'CWE-1321',
          owaspRef: 'A06:2021-Vulnerable and Outdated Components',
          checklistItemKeys: ['prod-061'],
          severity: 'high',
          urlOrFile: sourceUrl,
          title: `Outdated Lodash (${ver.join('.')}) susceptible to prototype pollution`,
          description: 'Lodash < 4.17.21 has known prototype pollution and ReDoS vulnerabilities.',
          evidenceMasked: `detected Lodash ${ver.join('.')}`,
          recommendation: 'Upgrade Lodash to >= 4.17.21 or replace with native JS utilities.',
        })
      );
    }
  }
  return penalty;
}

export function scanCodeTextForLeaks(input: {
  sourceUrl: string;
  code: string;
  isFirstParty: boolean;
}): {
  findings: SecurityFinding[];
  leakedSecretsCount: number;
  hasLocalStorageToken: boolean;
  sourceMapRef: string | null;
} {
  const findings: SecurityFinding[] = [];
  let leakedSecretsCount = 0;

  for (const sig of SECRET_SIGNATURES) {
    sig.regex.lastIndex = 0;
    const match = sig.regex.exec(input.code);
    if (match) {
      leakedSecretsCount++;
      findings.push(
        makeSecurityFinding({
          category: 'js_leaks',
          ruleId: sig.id,
          cweId: 'CWE-798',
          owaspRef: 'A07:2021-Identification and Authentication Failures',
          checklistItemKeys: ['arch-015'],
          severity: sig.severity,
          urlOrFile: input.sourceUrl,
          disambiguator: sig.id,
          title: `${sig.label} exposed in client-accessible bundle`,
          description:
            'Credentials embedded in HTML or frontend JS can be read by any visitor.',
          evidenceMasked: `matched=${maskSecretValue(match[0])}`,
          recommendation:
            'Immediately rotate this credential, move API calls behind server-side routes/actions, and never expose private secrets in client bundles.',
        })
      );
    }
  }

  let hasLocalStorageToken = false;
  if (input.isFirstParty) {
    LOCAL_STORAGE_TOKEN_REGEX.lastIndex = 0;
    const lsMatch = LOCAL_STORAGE_TOKEN_REGEX.exec(input.code);
    if (lsMatch) {
      hasLocalStorageToken = true;
      findings.push(
        makeSecurityFinding({
          category: 'js_leaks',
          ruleId: 'auth-token-in-web-storage',
          cweId: 'CWE-922',
          owaspRef: 'A07:2021-Identification and Authentication Failures',
          checklistItemKeys: ['prod-051'],
          severity: 'medium',
          urlOrFile: input.sourceUrl,
          title: `Auth/session value ("${lsMatch[1]}") written to browser Web Storage`,
          description:
            'Tokens stored in localStorage/sessionStorage can be stolen directly if any XSS script executes on the origin.',
          evidenceMasked: lsMatch[0].slice(0, 80),
          recommendation:
            'Store session tokens strictly inside HttpOnly, Secure, SameSite cookies instead of localStorage.',
        })
      );
    }

    DOM_XSS_SINK_REGEX.lastIndex = 0;
    const sinkMatch = DOM_XSS_SINK_REGEX.exec(input.code);
    if (sinkMatch) {
      findings.push(
        makeSecurityFinding({
          category: 'js_leaks',
          ruleId: 'dom-xss-sink',
          cweId: 'CWE-79',
          owaspRef: 'A03:2021-Injection',
          checklistItemKeys: ['prod-050'],
          severity: 'low',
          urlOrFile: input.sourceUrl,
          title: `Potentially unsafe DOM sink (${sinkMatch[0].replace(/\($/, '')}) in client bundle`,
          description: 'Dynamic evaluation or document.write calls increase DOM-based XSS risk if fed user-controlled data.',
          evidenceMasked: `sink=${sinkMatch[0].slice(0, 40)}`,
          recommendation: 'Avoid eval() and document.write(); use safe textContent or sanitized React rendering.',
        })
      );
    }
  }

  detectOutdatedFrontendLibs(input.sourceUrl, input.code, findings);

  const mapMatch = /\/\/[#@]\s*sourceMappingURL=([^\s'"]+)/.exec(input.code);
  const sourceMapRef = mapMatch ? mapMatch[1]! : null;

  return {
    findings,
    leakedSecretsCount,
    hasLocalStorageToken,
    sourceMapRef,
  };
}

export async function analyzeHtmlAndJsBundles(input: {
  pageUrl: string;
  html: string;
  fetchFn?: typeof fetch;
}): Promise<JsBundleScanResult> {
  const fetchImpl = input.fetchFn ?? fetch;
  const parsedPage = new URL(input.pageUrl);
  const findings: SecurityFinding[] = [];
  const checklistUpdates: SecurityChecklistUpdate[] = [];
  let score = 100;
  let jsBytesAnalyzed = input.html.length;
  let sourceMapsExposed = 0;
  let leakedSecretsCount = 0;

  // 1. Scan inline HTML + inline <script> blocks first
  const inlineScan = scanCodeTextForLeaks({
    sourceUrl: input.pageUrl,
    code: input.html,
    isFirstParty: true,
  });
  findings.push(...inlineScan.findings);
  leakedSecretsCount += inlineScan.leakedSecretsCount;

  // 2. HTML Hygiene: Mixed content, target=_blank rel=noopener, SEO/A11y basics, Cookie Consent
  if (parsedPage.protocol === 'https:') {
    const mixedContent = /<(?:script|iframe|link)[^>]+(?:src|href)=["']http:\/\/[^"']+["']/i.exec(
      input.html
    );
    if (mixedContent) {
      score -= 10;
      findings.push(
        makeSecurityFinding({
          category: 'js_leaks',
          ruleId: 'mixed-content-resource',
          cweId: 'CWE-319',
          owaspRef: 'A02:2021-Cryptographic Failures',
          checklistItemKeys: ['prod-075'],
          severity: 'medium',
          urlOrFile: input.pageUrl,
          title: 'Active mixed-content http:// resource loaded on HTTPS page',
          description: 'Loading scripts or stylesheets over plain HTTP allows MITM tampering.',
          evidenceMasked: mixedContent[0].slice(0, 120),
          recommendation: 'Switch all embedded asset URLs to HTTPS.',
        })
      );
    }
  }

  // Missing rel="noopener" check on external links
  const blankLinkMatches = input.html.match(/<a\b[^>]*target=["']_blank["'][^>]*>/gi) ?? [];
  const unsafeBlankLinks = blankLinkMatches.filter(
    (tag) => !/rel=["'][^"']*(?:noopener|noreferrer)[^"']*["']/i.test(tag)
  );
  if (unsafeBlankLinks.length > 0) {
    score -= 2;
    findings.push(
      makeSecurityFinding({
        category: 'js_leaks',
        ruleId: 'missing-noopener',
        cweId: 'CWE-1022',
        owaspRef: 'A05:2021-Security Misconfiguration',
        checklistItemKeys: [],
        severity: 'info',
        urlOrFile: input.pageUrl,
        title: `${unsafeBlankLinks.length} target="_blank" link(s) missing rel="noopener noreferrer"`,
        description: 'Older browsers allow reverse-tabnabbing without rel="noopener".',
        evidenceMasked: `${unsafeBlankLinks.length} external link tag(s)`,
        recommendation: 'Add rel="noopener noreferrer" on target="_blank" links.',
      })
    );
  }

  // Privacy/A11y/SEO & Cookie Consent HTML signals (prod-087, prod-089, prod-090)
  const hasLangAttr = /<html[^>]+lang=["'][a-z]{2}/i.test(input.html);
  const hasTitle = /<title>[^<]{3,}<\/title>/i.test(input.html);
  const hasMetaDesc = /<meta[^>]+name=["']description["'][^>]+content=["'][^"']{10,}["']/i.test(input.html);
  const hasCookieBanner = /cookie-consent|onetrust|cookiebot|cookieyes|accept cookies|manage cookies/i.test(
    input.html
  );
  const hasAnalyticsScript = /googletagmanager\.com|gtag\(|clarity\.ms|fbq\(|umami/i.test(input.html);

  checklistUpdates.push({
    checklistScope: 'production_103',
    itemKey: 'prod-089',
    status: hasLangAttr ? 'pass' : 'warn',
    autoSource: 'step3:js-bundle-leaks',
    evidenceSummary: hasLangAttr
      ? 'Document includes <html lang> attribute.'
      : 'Missing <html lang> accessibility attribute.',
  });
  checklistUpdates.push({
    checklistScope: 'production_103',
    itemKey: 'prod-090',
    status: hasTitle && hasMetaDesc ? 'pass' : 'warn',
    autoSource: 'step3:js-bundle-leaks',
    evidenceSummary: `title=${hasTitle}, metaDescription=${hasMetaDesc}.`,
  });
  if (hasAnalyticsScript) {
    checklistUpdates.push({
      checklistScope: 'production_103',
      itemKey: 'prod-087',
      status: hasCookieBanner ? 'pass' : 'warn',
      autoSource: 'step3:js-bundle-leaks',
      evidenceSummary: hasCookieBanner
        ? 'Cookie consent banner signals found alongside analytics tags.'
        : 'Analytics tags detected without obvious cookie consent banner markers.',
    });
  }

  // 3. Extract external <script src="..."> URLs (capped at 12 bundles)
  const scriptTags = input.html.match(/<script\b[^>]*src=["']([^"']+)["'][^>]*>/gi) ?? [];
  const candidateUrls: Array<{ url: string; hasSri: boolean; isFirstParty: boolean }> = [];
  const seenUrls = new Set<string>();

  for (const tag of scriptTags) {
    const srcMatch = /src=["']([^"']+)["']/i.exec(tag);
    if (!srcMatch) continue;
    try {
      const resolved = new URL(srcMatch[1]!, input.pageUrl);
      if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') continue;
      if (THIRD_PARTY_SKIP_HOSTS.has(resolved.hostname.toLowerCase())) continue;
      const href = resolved.toString();
      if (seenUrls.has(href)) continue;
      seenUrls.add(href);
      const isFirstParty = resolved.hostname === parsedPage.hostname;
      const hasSri = /\bintegrity=["']sha(?:256|384|512)-/i.test(tag);
      candidateUrls.push({ url: href, hasSri, isFirstParty });
      if (candidateUrls.length >= 12) break;
    } catch {
      // ignore invalid script URL
    }
  }

  const missingSriThirdParty = candidateUrls.filter((s) => !s.isFirstParty && !s.hasSri);
  if (missingSriThirdParty.length > 0) {
    findings.push(
      makeSecurityFinding({
        category: 'js_leaks',
        ruleId: 'third-party-script-no-sri',
        cweId: 'CWE-353',
        owaspRef: 'A08:2021-Software and Data Integrity Failures',
        checklistItemKeys: [],
        severity: 'low',
        urlOrFile: missingSriThirdParty[0]!.url,
        title: `${missingSriThirdParty.length} third-party script(s) loaded without Subresource Integrity (SRI)`,
        description: 'Without an integrity="sha384-..." hash, a compromised CDN can serve arbitrary JS.',
        evidenceMasked: missingSriThirdParty.map((s) => s.url).slice(0, 3).join(', '),
        recommendation: 'Add integrity hashes + crossorigin="anonymous" to static third-party CDN scripts.',
      })
    );
  }

  // 4. Fetch and scan JS bundles (skip actual remote fetches in MOCK_SECURITY_SCANNER mode)
  if (process.env.MOCK_SECURITY_SCANNER !== 'true') {
    for (const script of candidateUrls) {
      try {
        const safeScriptUrl = await validateHttpTargetUrl(script.url);
        const res = await fetchImpl(safeScriptUrl, {
          signal: AbortSignal.timeout(6000),
          headers: { 'User-Agent': 'AssignXperts-SecurityAudit/1.0' },
        });
        if (!res.ok) continue;
        const jsText = (await res.text()).slice(0, 1_500_000);
        jsBytesAnalyzed += jsText.length;

        const bundleScan = scanCodeTextForLeaks({
          sourceUrl: safeScriptUrl,
          code: jsText,
          isFirstParty: script.isFirstParty,
        });
        findings.push(...bundleScan.findings);
        leakedSecretsCount += bundleScan.leakedSecretsCount;

        // Check if exposed source map is downloadable in production
        if (bundleScan.sourceMapRef && script.isFirstParty) {
          try {
            const mapUrl = await validateHttpTargetUrl(
              new URL(bundleScan.sourceMapRef, safeScriptUrl).toString()
            );
            const mapRes = await fetchImpl(mapUrl, {
              method: 'HEAD',
              signal: AbortSignal.timeout(4000),
            });
            if (mapRes.ok) {
              sourceMapsExposed++;
              score -= 8;
              findings.push(
                makeSecurityFinding({
                  category: 'js_leaks',
                  ruleId: 'exposed-source-map',
                  cweId: 'CWE-540',
                  owaspRef: 'A05:2021-Security Misconfiguration',
                  checklistItemKeys: ['arch-015'],
                  severity: 'medium',
                  urlOrFile: mapUrl,
                  title: 'Exposed JavaScript source map (.js.map) in production',
                  description:
                    'Publicly accessible source maps let anyone reconstruct original unminified TypeScript/React source code.',
                  evidenceMasked: `HEAD ${mapUrl} -> HTTP ${mapRes.status}`,
                  recommendation:
                    'Disable productionBrowserSourceMaps or block *.map requests at CDN/reverse proxy.',
                })
              );
            }
          } catch {
            // ignore invalid/blocked map URL
          }
        }
      } catch {
        // skip unreachable bundle
      }
    }
  }

  for (const f of findings) {
    if (f.severity === 'critical') score -= 35;
    else if (f.severity === 'high') score -= 18;
    else if (f.severity === 'medium') score -= 8;
  }

  checklistUpdates.push({
    checklistScope: 'production_103',
    itemKey: 'prod-033',
    status: jsBytesAnalyzed <= 1_500_000 ? 'pass' : 'warn',
    autoSource: 'step3:js-bundle-leaks',
    evidenceSummary: `Analyzed ${Math.round(jsBytesAnalyzed / 1024)} KB across HTML & ${candidateUrls.length} bundle(s).`,
  });

  if (leakedSecretsCount > 0 || sourceMapsExposed > 0) {
    checklistUpdates.push({
      checklistScope: 'architecture_resilience',
      itemKey: 'arch-015',
      status: 'fail',
      autoSource: 'step3:js-bundle-leaks',
      evidenceSummary: `leakedSecrets=${leakedSecretsCount}, exposedSourceMaps=${sourceMapsExposed}.`,
    });
  } else {
    checklistUpdates.push({
      checklistScope: 'architecture_resilience',
      itemKey: 'arch-015',
      status: 'pass',
      autoSource: 'step3:js-bundle-leaks',
      evidenceSummary: 'Zero API secrets or exposed source maps detected in scanned HTML/JS bundles.',
    });
  }

  return {
    score: Math.max(0, Math.min(100, score)),
    findings,
    checklistUpdates,
    jsBytesAnalyzed,
    sourceMapsExposed,
    leakedSecretsCount,
  };
}
