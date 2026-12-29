import { validateAuditTargetDomain, validateHttpTargetUrl } from '../audit/validate-target.js';
import { detectTechFromResponse } from '../free/tech-detect.js';
import { applyLearnedSuppressions, type SecurityRuleSuppression } from './calibration.js';
import { buildRecommendedCspPolicy } from './csp-builder.js';
import { checkExposuresAndCors } from './exposure-cors.js';
import {
  gatherExternalSecurityIntel,
  type SecurityIntelCacheStore,
} from './external-intel.js';
import { analyzeHttpHeadersAndCookies } from './headers-cookies.js';
import { analyzeHtmlAndJsBundles } from './js-bundle-leaks.js';
import {
  checkHttpToHttpsRedirect,
  evaluateTlsAndDnsFindings,
  inspectDnsSecurityRecords,
  inspectTlsEndpoint,
} from './tls-dns.js';
import {
  scoreToGrade,
  type LiveSecurityScanResult,
  type SecurityChecklistUpdate,
} from './types.js';

export interface RunLiveSecurityScanOptions {
  cache?: SecurityIntelCacheStore;
  fetchFn?: typeof fetch;
  skipExternalIntel?: boolean;
  suppressions?: SecurityRuleSuppression[];
}

export async function runLiveSecurityScan(
  rawDomainOrUrl: string,
  options: RunLiveSecurityScanOptions = {}
): Promise<LiveSecurityScanResult> {
  const fetchImpl = options.fetchFn ?? fetch;
  const cleanInput = rawDomainOrUrl.trim();
  const initialCandidate = cleanInput.startsWith('http')
    ? await validateHttpTargetUrl(cleanInput)
    : `https://${await validateAuditTargetDomain(cleanInput)}`;

  let targetUrl = initialCandidate;
  let homepageRes: Response | null = null;
  let latencyMs = 0;

  if (process.env.MOCK_SECURITY_SCANNER === 'true') {
    const html =
      '<html lang="en"><head><title>Example Demo</title><meta name="description" content="Sample mock page for security testing"></head><body><a href="/privacy">Privacy Policy</a></body></html>';
    const headers = {
      'strict-transport-security': 'max-age=31536000; includeSubDomains',
      'content-security-policy': "default-src 'self'; frame-ancestors 'self'",
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'strict-origin-when-cross-origin',
      'cf-ray': 'mock-ray',
    };
    const [hdrRes, tls, dns, httpRedir, expRes, jsRes, intelRes] =
      await Promise.all([
        Promise.resolve(
          analyzeHttpHeadersAndCookies({ url: targetUrl, headers, isHttps: true })
        ),
        inspectTlsEndpoint(new URL(targetUrl).hostname),
        inspectDnsSecurityRecords(new URL(targetUrl).hostname),
        checkHttpToHttpsRedirect(new URL(targetUrl).hostname),
        checkExposuresAndCors({ baseUrl: targetUrl, homepageHtml: html }),
        analyzeHtmlAndJsBundles({ pageUrl: targetUrl, html }),
        gatherExternalSecurityIntel({ targetUrl, primaryIpv4: '93.184.216.34' }),
      ]);
    tls.httpRedirectsToHttps = httpRedir;
    const tlsDnsEval = evaluateTlsAndDnsFindings({ targetUrl, tls, dns });
    const findings = [
      ...hdrRes.findings,
      ...tlsDnsEval.findings,
      ...expRes.findings,
      ...jsRes.findings,
      ...intelRes.findings,
    ];
    const overallScore = Math.round(
      (hdrRes.score + tlsDnsEval.score + expRes.score + jsRes.score + intelRes.score) / 5
    );
    return {
      domain: new URL(targetUrl).hostname,
      targetUrl,
      overallScore,
      grade: scoreToGrade(overallScore),
      categoryScores: {
        headersCookies: hdrRes.score,
        tlsDns: tlsDnsEval.score,
        exposureCors: expRes.score,
        jsSecrets: jsRes.score,
        externalIntel: intelRes.score,
        operationalReadiness: expRes.healthEndpointOk ? 90 : 75,
      },
      findings,
      checklistUpdates: deduplicateChecklistUpdates([
        ...hdrRes.checklistUpdates,
        ...tlsDnsEval.checklistUpdates,
        ...expRes.checklistUpdates,
        ...jsRes.checklistUpdates,
      ]),
      summary: {
        httpStatus: 200,
        latencyMs: 85,
        technologies: detectTechFromResponse({ html, headers }),
        tls,
        dns,
        externalIntel: intelRes.summary,
        healthEndpointOk: expRes.healthEndpointOk,
        privacyPolicyFound: expRes.privacyPolicyFound,
        securityTxtFound: expRes.securityTxtFound,
        jsBytesAnalyzed: jsRes.jsBytesAnalyzed,
        sourceMapsExposed: jsRes.sourceMapsExposed,
        recommendedCsp: buildRecommendedCspPolicy({ targetUrl, html }),
      },
    };
  }

  const startedAt = Date.now();
  for (let hop = 0; hop < 4; hop++) {
    homepageRes = await fetchImpl(targetUrl, {
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
      headers: {
        'User-Agent': 'AssignXperts-SecurityAudit/1.0 (+https://assignx.in)',
        Accept: 'text/html,application/xhtml+xml',
      },
    });
    const loc = homepageRes.headers.get('location');
    if (homepageRes.status >= 300 && homepageRes.status < 400 && loc) {
      targetUrl = await validateHttpTargetUrl(new URL(loc, targetUrl).toString());
      continue;
    }
    break;
  }
  latencyMs = Date.now() - startedAt;

  if (!homepageRes) {
    throw new Error(`No response received from ${targetUrl}`);
  }

  const homepageHtml = (await homepageRes.text()).slice(0, 1_500_000);
  const headersMap: Record<string, string> = {};
  homepageRes.headers.forEach((value, key) => {
    headersMap[key] = value;
  });
  const setCookies =
    typeof (homepageRes.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie ===
    'function'
      ? (homepageRes.headers as unknown as { getSetCookie: () => string[] }).getSetCookie()
      : headersMap['set-cookie']
      ? [headersMap['set-cookie']]
      : [];

  const finalParsed = new URL(targetUrl);
  const isHttps = finalParsed.protocol === 'https:';

  const [headersEval, tls, dns, httpRedir, exposureEval, jsEval] =
    await Promise.all([
      Promise.resolve(
        analyzeHttpHeadersAndCookies({
          url: targetUrl,
          headers: headersMap,
          setCookies,
          isHttps,
        })
      ),
      isHttps
        ? inspectTlsEndpoint(finalParsed.hostname)
        : Promise.resolve({
            reachable: false,
            protocol: null,
            alpnProtocol: null,
            authorized: false,
            authorizationError: 'https_not_used',
            subjectCn: null,
            issuer: null,
            validFrom: null,
            validTo: null,
            daysUntilExpiry: null,
            httpRedirectsToHttps: false,
          }),
      inspectDnsSecurityRecords(finalParsed.hostname),
      checkHttpToHttpsRedirect(finalParsed.hostname),
      checkExposuresAndCors({
        baseUrl: targetUrl,
        homepageHtml,
        fetchFn: fetchImpl,
      }),
      analyzeHtmlAndJsBundles({
        pageUrl: targetUrl,
        html: homepageHtml,
        fetchFn: fetchImpl,
      }),
    ]);

  tls.httpRedirectsToHttps = httpRedir;
  const tlsDnsEval = evaluateTlsAndDnsFindings({ targetUrl, tls, dns });

  const intelEval = options.skipExternalIntel
    ? {
        score: 85,
        summary: {
          observatoryGrade: null,
          observatoryScore: null,
          crtshSubdomains: [],
          safeBrowsingFlagged: null,
          urlhausStatus: null,
          abuseIpScore: null,
        },
        findings: [],
      }
    : await gatherExternalSecurityIntel({
        targetUrl,
        primaryIpv4: dns.ipv4Addresses[0],
        cache: options.cache,
        fetchFn: fetchImpl,
      });

  const rawFindings = [
    ...headersEval.findings,
    ...tlsDnsEval.findings,
    ...exposureEval.findings,
    ...jsEval.findings,
    ...intelEval.findings,
  ];
  const { findings } = applyLearnedSuppressions(rawFindings, options.suppressions);

  const operationalReadiness = Math.round(
    ((exposureEval.healthEndpointOk ? 100 : 60) +
      (exposureEval.privacyPolicyFound ? 100 : 60) +
      (latencyMs <= 1200 ? 100 : latencyMs <= 2500 ? 80 : 60)) /
      3
  );

  // Weighted defensive security score (heavy weight on exposures/leaks & TLS & headers)
  const overallScore = Math.max(
    0,
    Math.min(
      100,
      Math.round(
        headersEval.score * 0.24 +
          tlsDnsEval.score * 0.22 +
          exposureEval.score * 0.26 +
          jsEval.score * 0.18 +
          intelEval.score * 0.1
      )
    )
  );

  const liveAutoChecks: SecurityChecklistUpdate[] = [
    {
      checklistScope: 'production_103',
      itemKey: 'prod-016',
      status:
        headersMap['cache-control'] ||
        headersMap['cf-cache-status'] ||
        headersMap['etag']
          ? 'pass'
          : 'warn',
      autoSource: 'step3:live-scanner',
      evidenceSummary: headersMap['cache-control']
        ? `cache-control=${headersMap['cache-control'].slice(0, 60)}`
        : 'No cache-control or ETag header observed on homepage.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-031',
      status:
        headersMap['cf-ray'] ||
        headersMap['x-vercel-id'] ||
        headersMap['x-amz-cf-id'] ||
        /cloudflare|vercel|fastly|akamai/i.test(headersMap['server'] ?? '')
          ? 'pass'
          : 'warn',
      autoSource: 'step3:live-scanner',
      evidenceSummary: headersMap['cf-ray']
        ? 'Cloudflare edge CDN active (cf-ray present).'
        : headersMap['server']
        ? `Origin server=${headersMap['server']}`
        : 'No CDN edge headers detected.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-032',
      status:
        /<picture|<source|loading=["']lazy["']|\.webp|srcset=/i.test(homepageHtml)
          ? 'pass'
          : /<img\b/i.test(homepageHtml)
          ? 'warn'
          : 'pass',
      autoSource: 'step3:live-scanner',
      evidenceSummary: /<picture|loading=["']lazy["']|\.webp|srcset=/i.test(homepageHtml)
        ? 'Responsive/WebP/lazy-loaded image markup detected.'
        : 'Images found without responsive srcset/lazy-loading attributes.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-033',
      status: jsEval.jsBytesAnalyzed <= 800_000 ? 'pass' : 'warn',
      autoSource: 'step3:live-scanner',
      evidenceSummary: `Inspected ${Math.round(jsEval.jsBytesAnalyzed / 1024)} KB of homepage script assets.`,
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-041',
      status: /href=["'][^"']*status[^"']*["']/i.test(homepageHtml)
        ? 'pass'
        : 'warn',
      autoSource: 'step3:live-scanner',
      evidenceSummary: /href=["'][^"']*status[^"']*["']/i.test(homepageHtml)
        ? 'Status page link detected in homepage markup.'
        : 'No public /status page link detected on homepage.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-074',
      status: dns.ipv4Addresses.length > 0 ? 'pass' : 'warn',
      autoSource: 'step3:tls-dns',
      evidenceSummary:
        dns.ipv4Addresses.length > 0
          ? `DNS resolved cleanly (${dns.ipv4Addresses.length} A record(s), CAA=${dns.caaPresent}, MX=${dns.mxRecords.length}).`
          : 'No IPv4 DNS records returned during inspection.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-087',
      status:
        /cookie.?consent|cookie.?banner|onetrust|cookiebot|accept.?cookies/i.test(
          homepageHtml
        )
          ? 'pass'
          : 'warn',
      autoSource: 'step3:live-scanner',
      evidenceSummary: /cookie.?consent|cookie.?banner|onetrust|cookiebot/i.test(
        homepageHtml
      )
        ? 'Cookie consent signals detected in HTML.'
        : 'No visible cookie consent banner text matched in SSR HTML (verify SPA hydration).',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-088',
      status:
        findings.some((f) => f.ruleId === 'missing-referrer-policy')
          ? 'warn'
          : 'pass',
      autoSource: 'step3:live-scanner',
      evidenceSummary: headersMap['referrer-policy']
        ? `Referrer-Policy=${headersMap['referrer-policy']}`
        : 'Referrer-Policy header absent on homepage response.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-089',
      status:
        /<html[^>]+lang=/i.test(homepageHtml) &&
        (!/<img\b/i.test(homepageHtml) || /\balt=/i.test(homepageHtml))
          ? 'pass'
          : 'warn',
      autoSource: 'step3:live-scanner',
      evidenceSummary: /<html[^>]+lang=/i.test(homepageHtml)
        ? 'HTML lang attribute present.'
        : 'Missing <html lang="..."> accessibility attribute in initial SSR document.',
    },
    {
      checklistScope: 'production_103',
      itemKey: 'prod-090',
      status:
        /<title>[^<]{3,}<\/title>/i.test(homepageHtml) &&
        /<meta[^>]+name=["']description["']/i.test(homepageHtml)
          ? 'pass'
          : 'warn',
      autoSource: 'step3:live-scanner',
      evidenceSummary: /<title>[^<]{3,}<\/title>/i.test(homepageHtml)
        ? 'Title and meta description signals checked in HTML.'
        : 'Verify client-rendered meta description & <title> tags.',
    },
    {
      checklistScope: 'architecture_resilience',
      itemKey: 'arch-002',
      status:
        headersMap['ratelimit-limit'] ||
        headersMap['x-ratelimit-limit'] ||
        headersMap['x-ratelimit-remaining']
          ? 'pass'
          : 'warn',
      autoSource: 'step3:live-scanner',
      evidenceSummary:
        headersMap['ratelimit-limit'] || headersMap['x-ratelimit-limit']
          ? 'Explicit RateLimit headers advertised.'
          : 'No RateLimit-* response headers exposed on homepage.',
    },
    {
      checklistScope: 'architecture_resilience',
      itemKey: 'arch-014',
      status:
        tls.authorized &&
        (headersMap['strict-transport-security'] || headersMap['cf-ray'])
          ? 'pass'
          : 'warn',
      autoSource: 'step3:live-scanner',
      evidenceSummary: `TLS=${tls.protocol ?? 'none'}, HSTS=${Boolean(headersMap['strict-transport-security'])}, Edge=${headersMap['cf-ray'] ? 'Cloudflare' : headersMap['server'] ?? 'origin'}.`,
    },
    {
      checklistScope: 'architecture_resilience',
      itemKey: 'arch-015',
      status: findings.some(
        (f) => f.category === 'secrets' || f.category === 'js_leaks'
      )
        ? 'fail'
        : 'pass',
      autoSource: 'step3:live-scanner',
      evidenceSummary:
        jsEval.sourceMapsExposed > 0
          ? `${jsEval.sourceMapsExposed} exposed source map(s) / leak findings detected.`
          : 'Zero client bundle secrets or exposed .env/.map paths on live scan.',
    },
    {
      checklistScope: 'architecture_resilience',
      itemKey: 'arch-019',
      status: tls.alpnProtocol === 'h2' || tls.alpnProtocol === 'h3' ? 'pass' : 'warn',
      autoSource: 'step3:live-scanner',
      evidenceSummary: `ALPN=${tls.alpnProtocol ?? 'http/1.1'}, TTFB=${latencyMs}ms.`,
    },
  ];

  const checklistUpdates = deduplicateChecklistUpdates([
    ...headersEval.checklistUpdates,
    ...tlsDnsEval.checklistUpdates,
    ...exposureEval.checklistUpdates,
    ...jsEval.checklistUpdates,
    ...liveAutoChecks,
  ]);

  return {
    domain: finalParsed.hostname,
    targetUrl,
    overallScore,
    grade: scoreToGrade(overallScore),
    categoryScores: {
      headersCookies: headersEval.score,
      tlsDns: tlsDnsEval.score,
      exposureCors: exposureEval.score,
      jsSecrets: jsEval.score,
      externalIntel: intelEval.score,
      operationalReadiness,
    },
    findings,
    checklistUpdates,
    summary: {
      httpStatus: homepageRes.status,
      latencyMs,
      technologies: detectTechFromResponse({ html: homepageHtml, headers: headersMap }),
      tls,
      dns,
      externalIntel: intelEval.summary,
      healthEndpointOk: exposureEval.healthEndpointOk,
      privacyPolicyFound: exposureEval.privacyPolicyFound,
      securityTxtFound: exposureEval.securityTxtFound,
      jsBytesAnalyzed: jsEval.jsBytesAnalyzed,
      sourceMapsExposed: jsEval.sourceMapsExposed,
      recommendedCsp: buildRecommendedCspPolicy({ targetUrl, html: homepageHtml }),
    },
  };
}

export function deduplicateChecklistUpdates(
  updates: SecurityChecklistUpdate[]
): SecurityChecklistUpdate[] {
  const rank = { fail: 4, warn: 3, pass: 2, not_applicable: 1 } as const;
  const map = new Map<string, SecurityChecklistUpdate>();
  for (const u of updates) {
    const k = `${u.checklistScope}:${u.itemKey}`;
    const prev = map.get(k);
    if (!prev || rank[u.status] >= rank[prev.status]) {
      map.set(k, u);
    }
  }
  return Array.from(map.values());
}
