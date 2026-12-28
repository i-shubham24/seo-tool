import {
  makeSecurityFinding,
  type SecurityChecklistUpdate,
  type SecurityFinding,
} from './types.js';

export interface HeadersAnalysisResult {
  score: number;
  findings: SecurityFinding[];
  checklistUpdates: SecurityChecklistUpdate[];
  cdnDetected: boolean;
  wafDetected: boolean;
  rateLimitHeadersPresent: boolean;
}

const SESSION_COOKIE_PATTERN = /(session|sess|auth|token|jwt|sid|phpsessid|__secure-|__host-)/i;

export function analyzeHttpHeadersAndCookies(input: {
  url: string;
  headers: Record<string, string>;
  setCookies?: string[];
  isHttps: boolean;
}): HeadersAnalysisResult {
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.headers)) {
    headers[k.toLowerCase()] = v;
  }

  const setCookies =
    input.setCookies && input.setCookies.length > 0
      ? input.setCookies
      : headers['set-cookie']
      ? [headers['set-cookie']]
      : [];

  const findings: SecurityFinding[] = [];
  const checklistUpdates: SecurityChecklistUpdate[] = [];
  let score = 100;

  // 1. Content-Security-Policy (XSS / Attack #11 / prod-050)
  const csp = headers['content-security-policy'];
  if (!csp) {
    score -= 18;
    findings.push(
      makeSecurityFinding({
        category: 'headers_cookies',
        ruleId: 'missing-csp',
        cweId: 'CWE-693',
        owaspRef: 'A05:2021-Security Misconfiguration',
        checklistItemKeys: ['prod-050'],
        severity: 'high',
        urlOrFile: input.url,
        title: 'Missing Content-Security-Policy (CSP) header',
        description:
          'No Content-Security-Policy header is present, leaving browsers without defense-in-depth restrictions against injected XSS scripts.',
        evidenceMasked: 'content-security-policy: <absent>',
        recommendation:
          'Configure a strict Content-Security-Policy using nonces/hashes for scripts, default-src \'self\', and frame-ancestors \'self\'.',
      })
    );
    checklistUpdates.push({
      checklistScope: 'production_103',
      itemKey: 'prod-050',
      status: 'warn',
      autoSource: 'step3:headers-cookies',
      evidenceSummary: 'Missing Content-Security-Policy header on homepage.',
    });
  } else {
    const hasUnsafeEval = /'unsafe-eval'/i.test(csp);
    const hasWildcardScript = /script-src[^;]*\s\*(?:\s|;|$)/i.test(csp);
    if (hasUnsafeEval || hasWildcardScript) {
      score -= 10;
      findings.push(
        makeSecurityFinding({
          category: 'headers_cookies',
          ruleId: 'weak-csp',
          cweId: 'CWE-693',
          owaspRef: 'A05:2021-Security Misconfiguration',
          checklistItemKeys: ['prod-050'],
          severity: 'medium',
          urlOrFile: input.url,
          title: 'Weak Content-Security-Policy directives detected',
          description:
            'CSP permits unsafe-eval or wildcard script sources, weakening XSS mitigation.',
          evidenceMasked: `content-security-policy: ${csp.slice(0, 140)}`,
          recommendation:
            'Remove unsafe-eval and wildcard script-src entries in favor of explicit origins or script nonces.',
        })
      );
    } else {
      checklistUpdates.push({
        checklistScope: 'production_103',
        itemKey: 'prod-050',
        status: 'pass',
        autoSource: 'step3:headers-cookies',
        evidenceSummary: 'Strict Content-Security-Policy header present.',
      });
    }
  }

  // 2. Strict-Transport-Security (HSTS)
  const hsts = headers['strict-transport-security'];
  if (input.isHttps && !hsts) {
    score -= 12;
    findings.push(
      makeSecurityFinding({
        category: 'headers_cookies',
        ruleId: 'missing-hsts',
        cweId: 'CWE-319',
        owaspRef: 'A02:2021-Cryptographic Failures',
        checklistItemKeys: ['prod-075', 'arch-014'],
        severity: 'medium',
        urlOrFile: input.url,
        title: 'Missing Strict-Transport-Security (HSTS) header',
        description:
          'Browsers are not instructed to enforce HTTPS strictly, enabling SSL-stripping downgrade attacks on initial HTTP visits.',
        evidenceMasked: 'strict-transport-security: <absent>',
        recommendation:
          'Add Strict-Transport-Security: max-age=31536000; includeSubDomains on HTTPS responses.',
      })
    );
  } else if (hsts) {
    const maxAgeMatch = /max-age=(\d+)/i.exec(hsts);
    const maxAge = maxAgeMatch ? Number(maxAgeMatch[1]) : 0;
    if (maxAge < 15_552_000) {
      score -= 5;
      findings.push(
        makeSecurityFinding({
          category: 'headers_cookies',
          ruleId: 'short-hsts-max-age',
          cweId: 'CWE-319',
          owaspRef: 'A02:2021-Cryptographic Failures',
          checklistItemKeys: ['prod-075', 'arch-014'],
          severity: 'low',
          urlOrFile: input.url,
          title: 'HSTS max-age is shorter than recommended 180 days',
          description: `Configured HSTS max-age is ${maxAge} seconds.`,
          evidenceMasked: `strict-transport-security: ${hsts.slice(0, 120)}`,
          recommendation: 'Increase max-age to at least 31536000 (1 year).',
        })
      );
    }
  }

  // 3. X-Content-Type-Options
  if (headers['x-content-type-options']?.toLowerCase() !== 'nosniff') {
    score -= 6;
    findings.push(
      makeSecurityFinding({
        category: 'headers_cookies',
        ruleId: 'missing-x-content-type-options',
        cweId: 'CWE-16',
        owaspRef: 'A05:2021-Security Misconfiguration',
        checklistItemKeys: ['prod-050'],
        severity: 'low',
        urlOrFile: input.url,
        title: 'Missing X-Content-Type-Options: nosniff header',
        description:
          'Without nosniff, older browsers may MIME-sniff non-script files as executable JavaScript.',
        evidenceMasked: `x-content-type-options: ${headers['x-content-type-options'] ?? '<absent>'}`,
        recommendation: 'Set X-Content-Type-Options: nosniff on all responses.',
      })
    );
  }

  // 4. Clickjacking protection (X-Frame-Options or CSP frame-ancestors)
  const hasFrameAncestors = Boolean(csp && /frame-ancestors/i.test(csp));
  const xfo = headers['x-frame-options'];
  if (!hasFrameAncestors && !xfo) {
    score -= 8;
    findings.push(
      makeSecurityFinding({
        category: 'headers_cookies',
        ruleId: 'missing-clickjacking-protection',
        cweId: 'CWE-1021',
        owaspRef: 'A04:2021-Insecure Design',
        checklistItemKeys: ['prod-050'],
        severity: 'medium',
        urlOrFile: input.url,
        title: 'Missing clickjacking protection (X-Frame-Options / frame-ancestors)',
        description:
          'Neither X-Frame-Options nor CSP frame-ancestors is set, allowing external sites to embed this application in an invisible iframe.',
        evidenceMasked: 'x-frame-options: <absent>, csp frame-ancestors: <absent>',
        recommendation: "Set X-Frame-Options: DENY (or SAMEORIGIN) and CSP frame-ancestors 'self'.",
      })
    );
  }

  // 5. Referrer-Policy & Permissions-Policy
  if (!headers['referrer-policy']) {
    score -= 4;
    findings.push(
      makeSecurityFinding({
        category: 'headers_cookies',
        ruleId: 'missing-referrer-policy',
        cweId: 'CWE-200',
        owaspRef: 'A01:2021-Broken Access Control',
        checklistItemKeys: ['prod-088'],
        severity: 'low',
        urlOrFile: input.url,
        title: 'Missing Referrer-Policy header',
        description:
          'External outbound links may receive full path/query URLs in the HTTP Referer header.',
        evidenceMasked: 'referrer-policy: <absent>',
        recommendation: 'Set Referrer-Policy: strict-origin-when-cross-origin.',
      })
    );
  }

  if (!headers['permissions-policy']) {
    score -= 3;
    findings.push(
      makeSecurityFinding({
        category: 'headers_cookies',
        ruleId: 'missing-permissions-policy',
        cweId: 'CWE-16',
        owaspRef: 'A05:2021-Security Misconfiguration',
        checklistItemKeys: [],
        severity: 'info',
        urlOrFile: input.url,
        title: 'Missing Permissions-Policy header',
        description: 'Browser features (camera, microphone, geolocation) are not explicitly restricted.',
        evidenceMasked: 'permissions-policy: <absent>',
        recommendation: 'Add Permissions-Policy: camera=(), microphone=(), geolocation=().',
      })
    );
  }

  // 6. Server / X-Powered-By version fingerprinting
  const xPoweredBy = headers['x-powered-by'];
  const server = headers['server'];
  if (xPoweredBy || (server && /\d+\.\d+/.test(server))) {
    score -= 4;
    findings.push(
      makeSecurityFinding({
        category: 'headers_cookies',
        ruleId: 'server-version-disclosure',
        cweId: 'CWE-200',
        owaspRef: 'A05:2021-Security Misconfiguration',
        checklistItemKeys: [],
        severity: 'low',
        urlOrFile: input.url,
        title: 'Server framework/version header exposed',
        description:
          'Response headers disclose server software/framework versions, making targeted CVE reconnaissance easier.',
        evidenceMasked: [
          server ? `server: ${server}` : '',
          xPoweredBy ? `x-powered-by: ${xPoweredBy}` : '',
        ]
          .filter(Boolean)
          .join('; '),
        recommendation: 'Disable X-Powered-By (poweredByHeader: false) and mask exact server version banners.',
      })
    );
  }

  // 7. Cookie flags audit (HttpOnly, Secure, SameSite) — prod-051
  let unsafeCookiesFound = 0;
  for (const rawCookie of setCookies) {
    const cookieName = rawCookie.split('=')[0]?.trim() || 'cookie';
    const isSensitive = SESSION_COOKIE_PATTERN.test(cookieName);
    const hasHttpOnly = /;\s*httponly/i.test(rawCookie);
    const hasSecure = /;\s*secure/i.test(rawCookie);
    const hasSameSite = /;\s*samesite=(lax|strict|none)/i.test(rawCookie);

    if (isSensitive && (!hasHttpOnly || (input.isHttps && !hasSecure) || !hasSameSite)) {
      unsafeCookiesFound++;
      score -= 10;
      const missingFlags = [
        !hasHttpOnly ? 'HttpOnly' : '',
        input.isHttps && !hasSecure ? 'Secure' : '',
        !hasSameSite ? 'SameSite' : '',
      ].filter(Boolean);
      findings.push(
        makeSecurityFinding({
          category: 'headers_cookies',
          ruleId: 'insecure-session-cookie',
          cweId: 'CWE-614',
          owaspRef: 'A07:2021-Identification and Authentication Failures',
          checklistItemKeys: ['prod-051'],
          severity: hasHttpOnly ? 'medium' : 'high',
          urlOrFile: input.url,
          disambiguator: cookieName,
          title: `Cookie "${cookieName}" missing ${missingFlags.join(', ')} security attribute(s)`,
          description:
            'Authentication/session cookies without HttpOnly, Secure, and SameSite flags are vulnerable to XSS exfiltration, network interception, or CSRF.',
          evidenceMasked: `Set-Cookie: ${cookieName}=<redacted>; missing [${missingFlags.join(', ')}]`,
          recommendation:
            'Set HttpOnly; Secure; SameSite=Lax (or Strict) on all session and auth cookies.',
        })
      );
    }
  }

  if (unsafeCookiesFound > 0) {
    checklistUpdates.push({
      checklistScope: 'production_103',
      itemKey: 'prod-051',
      status: 'fail',
      autoSource: 'step3:headers-cookies',
      evidenceSummary: `${unsafeCookiesFound} cookie(s) missing HttpOnly/Secure/SameSite flags.`,
    });
  } else {
    checklistUpdates.push({
      checklistScope: 'production_103',
      itemKey: 'prod-051',
      status: 'pass',
      autoSource: 'step3:headers-cookies',
      evidenceSummary:
        setCookies.length > 0
          ? 'Session cookies include HttpOnly, Secure, and SameSite attributes.'
          : 'Homepage sets zero session cookies (no ambient cookie CSRF surface).',
    });
  }

  // 8. CDN, WAF, Caching & Rate-Limit headers
  const cdnDetected = Boolean(
    headers['cf-ray'] ||
      headers['x-vercel-id'] ||
      headers['x-served-by'] ||
      headers['x-amz-cf-id'] ||
      /cloudflare|vercel|netlify|cloudfront|fastly/i.test(server ?? '')
  );
  const wafDetected = Boolean(
    headers['cf-ray'] ||
      headers['x-sucuri-id'] ||
      headers['x-akamai-transformed'] ||
      headers['x-waf-status']
  );
  const rateLimitHeadersPresent = Boolean(
    headers['ratelimit-limit'] ||
      headers['x-ratelimit-limit'] ||
      headers['retry-after']
  );
  const cacheControl = headers['cache-control'] ?? '';

  checklistUpdates.push({
    checklistScope: 'production_103',
    itemKey: 'prod-031',
    status: cdnDetected ? 'pass' : 'warn',
    autoSource: 'step3:headers-cookies',
    evidenceSummary: cdnDetected
      ? `CDN edge headers detected (${server || 'edge proxy'}).`
      : 'No common CDN edge header detected on origin response.',
  });

  if (cacheControl || headers['etag'] || headers['cf-cache-status']) {
    checklistUpdates.push({
      checklistScope: 'production_103',
      itemKey: 'prod-016',
      status: 'pass',
      autoSource: 'step3:headers-cookies',
      evidenceSummary: `HTTP caching headers present (${cacheControl || headers['cf-cache-status'] || 'etag'}).`,
    });
  }

  checklistUpdates.push({
    checklistScope: 'architecture_resilience',
    itemKey: 'arch-001',
    status: cdnDetected ? 'pass' : 'warn',
    autoSource: 'step3:headers-cookies',
    evidenceSummary: cdnDetected
      ? 'Reverse proxy / CDN edge layer active in front of origin.'
      : 'Origin appears exposed directly without recognizable CDN/reverse-proxy headers.',
  });

  return {
    score: Math.max(0, Math.min(100, score)),
    findings,
    checklistUpdates,
    cdnDetected,
    wafDetected,
    rateLimitHeadersPresent,
  };
}
