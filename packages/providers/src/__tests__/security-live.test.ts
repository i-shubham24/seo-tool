import { describe, expect, it, vi } from 'vitest';
import {
  analyzeHtmlAndJsBundles,
  analyzeHttpHeadersAndCookies,
  checkExposuresAndCors,
  evaluateTlsAndDnsFindings,
  gatherExternalSecurityIntel,
  maskSecretValue,
  runLiveSecurityScan,
  scanCodeTextForLeaks,
  type SecurityIntelCacheStore,
} from '../security/index.js';

describe('Step 3 — Live Passive Security Scanner Engine', () => {
  it('masks every secret before persisting evidence', () => {
    const rawStripe = ['sk', 'live', '51AbCdEfGhIjKlMnOpQrStUvWxYz123456'].join('_');
    const masked = maskSecretValue(rawStripe);
    expect(masked).not.toContain(rawStripe);
    expect(masked).not.toContain('AbCdEfGhIjKlMnOp');
    expect(masked).toContain('***');
    expect(masked).toContain('sha=');
  });

  it('flags missing CSP/HSTS, unsafe cookies without HttpOnly/Secure/SameSite, and server banners', () => {
    const res = analyzeHttpHeadersAndCookies({
      url: 'https://example.com/',
      headers: {
        server: 'nginx/1.18.0',
        'x-powered-by': 'Express',
      },
      setCookies: ['auth_session=abc123; Path=/'],
      isHttps: true,
    });

    const ruleIds = res.findings.map((f) => f.ruleId);
    expect(ruleIds).toContain('missing-csp');
    expect(ruleIds).toContain('missing-hsts');
    expect(ruleIds).toContain('missing-clickjacking-protection');
    expect(ruleIds).toContain('server-version-disclosure');
    expect(ruleIds).toContain('insecure-session-cookie');
    expect(res.score).toBeLessThan(65);
  });

  it('passes strong headers and HttpOnly/Secure/SameSite session cookies cleanly', () => {
    const res = analyzeHttpHeadersAndCookies({
      url: 'https://example.com/',
      headers: {
        'content-security-policy': "default-src 'self'; frame-ancestors 'self'",
        'strict-transport-security': 'max-age=31536000; includeSubDomains',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'strict-origin-when-cross-origin',
        'permissions-policy': 'camera=()',
        'cf-ray': '812345-SYD',
      },
      setCookies: ['session_id=xyz; Path=/; HttpOnly; Secure; SameSite=Lax'],
      isHttps: true,
    });

    expect(res.findings).toHaveLength(0);
    expect(res.cdnDetected).toBe(true);
    expect(res.score).toBe(100);
  });

  it('evaluates expiring TLS certificates, permissive +all SPF, and missing DMARC', () => {
    const evalRes = evaluateTlsAndDnsFindings({
      targetUrl: 'https://example.com/',
      tls: {
        reachable: true,
        protocol: 'TLSv1.1',
        alpnProtocol: 'http/1.1',
        authorized: true,
        authorizationError: null,
        subjectCn: 'example.com',
        issuer: 'Demo CA',
        validFrom: '2026-01-01T00:00:00Z',
        validTo: '2026-01-10T00:00:00Z',
        daysUntilExpiry: 5,
        httpRedirectsToHttps: false,
      },
      dns: {
        rootDomain: 'example.com',
        spfRecord: 'v=spf1 +all',
        spfPolicy: 'permissive_all',
        dmarcRecord: null,
        dmarcPolicy: 'missing',
        dkimSelectorsFound: [],
        caaPresent: false,
        mxRecords: ['mail.example.com'],
        ipv4Addresses: ['93.184.216.34'],
      },
    });

    const ids = evalRes.findings.map((f) => f.ruleId);
    expect(ids).toContain('tls-deprecated-protocol');
    expect(ids).toContain('tls-cert-expiring');
    expect(ids).toContain('http-no-https-redirect');
    expect(ids).toContain('spf-permissive-all');
    expect(ids).toContain('weak-or-missing-dmarc');
  });

  it('detects leaked browser API keys (masked), localStorage auth tokens, DOM sinks, and outdated jQuery', () => {
    const fakeStripe = ['sk', 'live', 'TEST9876543210ABCDEF123456'].join('_');
    const fakeCode = `
      const STRIPE_SECRET = "${fakeStripe}";
      localStorage.setItem("auth_token", STRIPE_SECRET);
      document.write("<div>" + location.search + "</div>");
    `;
    const scan = scanCodeTextForLeaks({
      sourceUrl: 'https://example.com/static/jquery-1.12.4.min.js',
      code: fakeCode,
      isFirstParty: true,
    });

    const ids = scan.findings.map((f) => f.ruleId);
    expect(ids).toContain('leaked-stripe-secret');
    expect(ids).toContain('auth-token-in-web-storage');
    expect(ids).toContain('dom-xss-sink');
    expect(ids).toContain('retirejs-outdated-jquery');

    const stripeFinding = scan.findings.find((f) => f.ruleId === 'leaked-stripe-secret');
    expect(stripeFinding?.evidenceMasked).not.toContain(fakeStripe);
  });

  it('detects exposed .env files, stack traces, and permissive CORS via mock HTTP probes', async () => {
    const prevMock = process.env.MOCK_AUDIT_PROVIDER;
    process.env.MOCK_AUDIT_PROVIDER = 'true';
    try {
      const fakeFetch = vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        const headersObj = (init?.headers ?? {}) as Record<string, string>;
        if (url.endsWith('/.env')) {
          return new Response('DATABASE_URL=postgres://user:pass@db:5432/prod', { status: 200 });
        }
        if (url.endsWith('/__ax_security_probe_404_check__')) {
          return new Response('PrismaClientKnownRequestError at node_modules/prisma', { status: 500 });
        }
        if (headersObj.Origin === 'https://evil-cors-probe.invalid') {
          return new Response('ok', {
            status: 200,
            headers: {
              'access-control-allow-origin': 'https://evil-cors-probe.invalid',
              'access-control-allow-credentials': 'true',
            },
          });
        }
        return new Response('not found', { status: 404 });
      }) as unknown as typeof fetch;

      const res = await checkExposuresAndCors({
        baseUrl: 'https://example.com/',
        homepageHtml: '<html></html>',
        fetchFn: fakeFetch,
      });

      const ids = res.findings.map((f) => f.ruleId);
      expect(ids).toContain('exposed-dotenv');
      expect(ids).toContain('verbose-error-stack-trace');
      expect(ids).toContain('cors-arbitrary-origin-credentials');
      expect(res.findings.every((f) => !f.evidenceMasked.includes('user:pass'))).toBe(true);
    } finally {
      process.env.MOCK_AUDIT_PROVIDER = prevMock;
    }
  });

  it('caches external security intel (MDN Observatory & crt.sh) cleanly on cache store', async () => {
    const storeMap = new Map<string, Record<string, unknown>>();
    const cache: SecurityIntelCacheStore = {
      async get(hash) {
        return storeMap.get(hash) ?? null;
      },
      async set({ cacheHash, payloadJson }) {
        storeMap.set(cacheHash, payloadJson);
      },
    };

    const fakeFetch = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.includes('observatory-api.mdn.mozilla.net')) {
        return new Response(JSON.stringify({ grade: 'A', score: 90 }), { status: 200 });
      }
      if (url.includes('crt.sh')) {
        return new Response(
          JSON.stringify([{ name_value: 'example.com\nwww.example.com' }]),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    }) as unknown as typeof fetch;

    const first = await gatherExternalSecurityIntel({
      targetUrl: 'https://example.com/',
      cache,
      fetchFn: fakeFetch,
    });
    expect(first.summary.observatoryGrade).toBe('A');
    expect(first.summary.crtshSubdomains).toContain('www.example.com');
    expect(fakeFetch).toHaveBeenCalledTimes(2);

    const second = await gatherExternalSecurityIntel({
      targetUrl: 'https://example.com/',
      cache,
      fetchFn: fakeFetch,
    });
    expect(second.summary.observatoryGrade).toBe('A');
    // Cached hit avoids repeat HTTP calls
    expect(fakeFetch).toHaveBeenCalledTimes(2);
  });

  it('supports offline MOCK_SECURITY_SCANNER mode for end-to-end live scan tests', async () => {
    const prevSecMock = process.env.MOCK_SECURITY_SCANNER;
    const prevAuditMock = process.env.MOCK_AUDIT_PROVIDER;
    process.env.MOCK_SECURITY_SCANNER = 'true';
    process.env.MOCK_AUDIT_PROVIDER = 'true';
    try {
      const result = await runLiveSecurityScan('example.com');
      expect(result.domain).toBe('example.com');
      expect(result.overallScore).toBeGreaterThanOrEqual(80);
      expect(result.grade).toMatch(/^[A-F]\+?$/);
      expect(result.checklistUpdates.length).toBeGreaterThan(3);

      const jsResult = await analyzeHtmlAndJsBundles({
        pageUrl: 'https://example.com/',
        html: '<html lang="en"><head><title>Test</title><meta name="description" content="Description here"></head><body></body></html>',
      });
      expect(jsResult.score).toBe(100);
    } finally {
      process.env.MOCK_SECURITY_SCANNER = prevSecMock;
      process.env.MOCK_AUDIT_PROVIDER = prevAuditMock;
    }
  });
});
