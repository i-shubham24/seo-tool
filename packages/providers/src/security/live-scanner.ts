import { validateAuditTargetDomain, validateHttpTargetUrl } from '../audit/validate-target.js';
import { detectTechFromResponse } from '../free/tech-detect.js';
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

  const findings = [
    ...headersEval.findings,
    ...tlsDnsEval.findings,
    ...exposureEval.findings,
    ...jsEval.findings,
    ...intelEval.findings,
  ];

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

  const checklistUpdates = deduplicateChecklistUpdates([
    ...headersEval.checklistUpdates,
    ...tlsDnsEval.checklistUpdates,
    ...exposureEval.checklistUpdates,
    ...jsEval.checklistUpdates,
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
    },
  };
}

export function deduplicateChecklistUpdates(
  updates: SecurityChecklistUpdate[]
): SecurityChecklistUpdate[] {
  const rank = { fail: 3, warn: 2, pass: 1 } as const;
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
