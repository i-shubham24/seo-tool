import { sha256Hex } from '../normalize.js';
import {
  extractRootDomain,
  makeSecurityFinding,
  type ExternalSecurityIntelSummary,
  type SecurityFinding,
} from './types.js';

export type SecurityIntelCacheSource =
  | 'mdn_observatory'
  | 'crtsh'
  | 'osv_batch'
  | 'safe_browsing'
  | 'urlhaus'
  | 'abuseipdb'
  | 'ssllabs';

export interface SecurityIntelCacheStore {
  get(cacheHash: string): Promise<Record<string, unknown> | null>;
  set(input: {
    cacheHash: string;
    source: SecurityIntelCacheSource;
    subjectKey: string;
    payloadJson: Record<string, unknown>;
    ttlDays: number;
  }): Promise<void>;
}

async function withIntelCache<T extends Record<string, unknown>>(
  store: SecurityIntelCacheStore | undefined,
  source: SecurityIntelCacheSource,
  subjectKey: string,
  ttlDays: number,
  fetcher: () => Promise<T | null>
): Promise<T | null> {
  const cacheHash = sha256Hex([source, subjectKey.toLowerCase()]);
  if (store) {
    try {
      const cached = await store.get(cacheHash);
      if (cached) return cached as T;
    } catch {
      // treat cache read errors cleanly as cache miss
    }
  }
  const fresh = await fetcher();
  if (fresh && store) {
    try {
      await store.set({
        cacheHash,
        source,
        subjectKey,
        payloadJson: fresh,
        ttlDays,
      });
    } catch {
      // non-fatal cache write error
    }
  }
  return fresh;
}

export async function fetchMdnObservatorySummary(
  hostname: string,
  options: { cache?: SecurityIntelCacheStore; fetchFn?: typeof fetch } = {}
): Promise<{ grade: string | null; score: number | null }> {
  const fetchImpl = options.fetchFn ?? fetch;
  if (process.env.MOCK_SECURITY_SCANNER === 'true') {
    return { grade: 'B', score: 75 };
  }
  const data = await withIntelCache<{ grade: string | null; score: number | null }>(
    options.cache,
    'mdn_observatory',
    hostname,
    7,
    async () => {
      try {
        const res = await fetchImpl(
          `https://observatory-api.mdn.mozilla.net/api/v2/scan?host=${encodeURIComponent(hostname)}`,
          {
            method: 'POST',
            signal: AbortSignal.timeout(10_000),
            headers: { Accept: 'application/json' },
          }
        );
        if (!res.ok) return null;
        const json = (await res.json()) as { grade?: string; score?: number };
        return {
          grade: typeof json.grade === 'string' ? json.grade : null,
          score: typeof json.score === 'number' ? json.score : null,
        };
      } catch {
        return null;
      }
    }
  );
  return data ?? { grade: null, score: null };
}

export async function fetchCrtshSubdomains(
  hostname: string,
  options: { cache?: SecurityIntelCacheStore; fetchFn?: typeof fetch } = {}
): Promise<string[]> {
  const fetchImpl = options.fetchFn ?? fetch;
  const rootDomain = extractRootDomain(hostname);
  if (process.env.MOCK_SECURITY_SCANNER === 'true') {
    return [rootDomain, `www.${rootDomain}`];
  }
  const data = await withIntelCache<{ subdomains: string[] }>(
    options.cache,
    'crtsh',
    rootDomain,
    14,
    async () => {
      try {
        const res = await fetchImpl(
          `https://crt.sh/?q=%25.${encodeURIComponent(rootDomain)}&output=json`,
          {
            signal: AbortSignal.timeout(10_000),
            headers: { Accept: 'application/json' },
          }
        );
        if (!res.ok) return null;
        const rows = (await res.json()) as Array<{ name_value?: string }>;
        const set = new Set<string>();
        for (const r of rows) {
          for (const line of String(r.name_value ?? '').split('\n')) {
            const sub = line.trim().toLowerCase().replace(/^\*\./, '');
            if (sub && sub.endsWith(rootDomain)) set.add(sub);
            if (set.size >= 100) break;
          }
          if (set.size >= 100) break;
        }
        return { subdomains: Array.from(set).sort() };
      } catch {
        return null;
      }
    }
  );
  return data?.subdomains ?? [];
}

export async function fetchSafeBrowsingStatus(
  targetUrl: string,
  options: {
    cache?: SecurityIntelCacheStore;
    fetchFn?: typeof fetch;
    apiKey?: string;
  } = {}
): Promise<boolean | null> {
  const apiKey =
    options.apiKey ??
    process.env.GOOGLE_SAFE_BROWSING_API_KEY ??
    process.env.GOOGLE_PAGESPEED_API_KEY;
  if (!apiKey) return null;
  if (process.env.MOCK_SECURITY_SCANNER === 'true') return false;

  const fetchImpl = options.fetchFn ?? fetch;
  const data = await withIntelCache<{ flagged: boolean }>(
    options.cache,
    'safe_browsing',
    new URL(targetUrl).hostname,
    7,
    async () => {
      try {
        const res = await fetchImpl(
          `https://safebrowsing.googleapis.com/v4/threatMatches:find?key=${encodeURIComponent(apiKey)}`,
          {
            method: 'POST',
            signal: AbortSignal.timeout(8000),
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              client: { clientId: 'assignxperts-security', clientVersion: '1.0' },
              threatInfo: {
                threatTypes: ['MALWARE', 'SOCIAL_ENGINEERING', 'UNWANTED_SOFTWARE'],
                platformTypes: ['ANY_PLATFORM'],
                threatEntryTypes: ['URL'],
                threatEntries: [{ url: targetUrl }],
              },
            }),
          }
        );
        if (!res.ok) return null;
        const json = (await res.json()) as { matches?: unknown[] };
        return { flagged: Array.isArray(json.matches) && json.matches.length > 0 };
      } catch {
        return null;
      }
    }
  );
  return data ? data.flagged : null;
}

export async function fetchAbuseIpDbScore(
  ipAddress: string | undefined,
  options: {
    cache?: SecurityIntelCacheStore;
    fetchFn?: typeof fetch;
    apiKey?: string;
  } = {}
): Promise<number | null> {
  const apiKey = options.apiKey ?? process.env.ABUSEIPDB_API_KEY;
  if (!apiKey || !ipAddress) return null;
  if (process.env.MOCK_SECURITY_SCANNER === 'true') return 0;

  const fetchImpl = options.fetchFn ?? fetch;
  const data = await withIntelCache<{ score: number }>(
    options.cache,
    'abuseipdb',
    ipAddress,
    7,
    async () => {
      try {
        const res = await fetchImpl(
          `https://api.abuseipdb.com/api/v2/check?ipAddress=${encodeURIComponent(ipAddress)}&maxAgeInDays=90`,
          {
            signal: AbortSignal.timeout(8000),
            headers: { Key: apiKey, Accept: 'application/json' },
          }
        );
        if (!res.ok) return null;
        const json = (await res.json()) as {
          data?: { abuseConfidenceScore?: number };
        };
        const score = json.data?.abuseConfidenceScore;
        return typeof score === 'number' ? { score } : null;
      } catch {
        return null;
      }
    }
  );
  return data ? data.score : null;
}

export async function gatherExternalSecurityIntel(input: {
  targetUrl: string;
  primaryIpv4?: string;
  cache?: SecurityIntelCacheStore;
  fetchFn?: typeof fetch;
}): Promise<{
  score: number;
  summary: ExternalSecurityIntelSummary;
  findings: SecurityFinding[];
}> {
  const hostname = new URL(input.targetUrl).hostname;
  const [obs, subdomains, safeBrowsingFlagged, abuseIpScore] = await Promise.all([
    fetchMdnObservatorySummary(hostname, {
      cache: input.cache,
      fetchFn: input.fetchFn,
    }),
    fetchCrtshSubdomains(hostname, {
      cache: input.cache,
      fetchFn: input.fetchFn,
    }),
    fetchSafeBrowsingStatus(input.targetUrl, {
      cache: input.cache,
      fetchFn: input.fetchFn,
    }),
    fetchAbuseIpDbScore(input.primaryIpv4, {
      cache: input.cache,
      fetchFn: input.fetchFn,
    }),
  ]);

  const findings: SecurityFinding[] = [];
  let score = 95;

  if (obs.score !== null) {
    score = Math.max(0, Math.min(100, obs.score));
  }

  if (safeBrowsingFlagged === true) {
    score = Math.min(score, 20);
    findings.push(
      makeSecurityFinding({
        category: 'headers_cookies',
        ruleId: 'safe-browsing-threat-match',
        cweId: 'CWE-506',
        owaspRef: 'A05:2021-Security Misconfiguration',
        checklistItemKeys: [],
        severity: 'critical',
        urlOrFile: input.targetUrl,
        title: 'Domain flagged by Google Safe Browsing',
        description:
          'Google Safe Browsing lists this domain for malware, phishing, or unwanted software.',
        evidenceMasked: 'safebrowsing.threatMatches: positive match',
        recommendation:
          'Clean compromised files immediately and submit a review request in Google Search Console.',
      })
    );
  }

  if (abuseIpScore !== null && abuseIpScore >= 25) {
    score -= 15;
    findings.push(
      makeSecurityFinding({
        category: 'tls_dns',
        ruleId: 'host-ip-abuse-reputation',
        cweId: 'CWE-284',
        owaspRef: 'A05:2021-Security Misconfiguration',
        checklistItemKeys: [],
        severity: abuseIpScore >= 75 ? 'high' : 'medium',
        urlOrFile: `ip://${input.primaryIpv4}`,
        title: `Origin IP carries ${abuseIpScore}% AbuseIPDB confidence score`,
        description:
          'Shared or compromised server IP has recent external abuse reports.',
        evidenceMasked: `ip=${input.primaryIpv4}, abuseConfidenceScore=${abuseIpScore}%`,
        recommendation:
          'Ensure server is behind Cloudflare/CDN proxy or migrate off noisy shared IP space.',
      })
    );
  }

  return {
    score: Math.max(0, Math.min(100, score)),
    summary: {
      observatoryGrade: obs.grade,
      observatoryScore: obs.score,
      crtshSubdomains: subdomains,
      safeBrowsingFlagged,
      urlhausStatus: null,
      abuseIpScore,
    },
    findings,
  };
}
