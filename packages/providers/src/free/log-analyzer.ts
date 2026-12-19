import { z } from 'zod';

export const ParsedBotLogSummarySchema = z.object({
  logFormat: z.enum(['combined', 'caddy_json']),
  totalLines: z.number().int().nonnegative(),
  botRequestsCount: z.number().int().nonnegative(),
  searchBotHits: z.record(z.number().int().nonnegative()),
  aiBotHits: z.record(z.number().int().nonnegative()),
  statusBreakdown: z.record(z.number().int().nonnegative()),
  wastedCrawlPct: z.number().min(0).max(100),
  topWastedPaths: z.array(
    z.object({
      path: z.string(),
      status: z.number().int(),
      hits: z.number().int().positive(),
    })
  ),
  topCrawledPaths: z.array(
    z.object({
      path: z.string(),
      hits: z.number().int().positive(),
      bots: z.array(z.string()),
    })
  ),
});
export type ParsedBotLogSummary = z.infer<typeof ParsedBotLogSummarySchema>;

const SEARCH_BOT_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  { name: 'Googlebot', regex: /googlebot|google-inspectiontool/i },
  { name: 'Bingbot', regex: /bingbot|msnbot/i },
  { name: 'Applebot', regex: /applebot/i },
  { name: 'DuckDuckBot', regex: /duckduckbot/i },
];

const AI_BOT_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  { name: 'GPTBot', regex: /gptbot/i },
  { name: 'OAI-SearchBot', regex: /oai-searchbot/i },
  { name: 'ChatGPT-User', regex: /chatgpt-user/i },
  { name: 'ClaudeBot', regex: /claudebot|claude-web|anthropic-ai/i },
  { name: 'PerplexityBot', regex: /perplexitybot|perplexity-user/i },
  { name: 'Google-Extended', regex: /google-extended/i },
];

const COMBINED_LOG_REGEX =
  /^\S+\s+\S+\s+\S+\s+\[[^\]]+\]\s+"[A-Z]+\s+([^\s"]+)[^"]*"\s+(\d{3})\s+\S+(?:\s+"[^"]*"\s+"([^"]*)")?/;

function classifyUserAgent(
  ua: string
): { category: 'search' | 'ai'; botName: string } | null {
  for (const pat of AI_BOT_PATTERNS) {
    if (pat.regex.test(ua)) return { category: 'ai', botName: pat.name };
  }
  for (const pat of SEARCH_BOT_PATTERNS) {
    if (pat.regex.test(ua)) return { category: 'search', botName: pat.name };
  }
  return null;
}

function normalizeLogPath(rawTarget: string): string {
  const withoutOrigin = rawTarget.replace(/^https?:\/\/[^/]+/i, '');
  return withoutOrigin.slice(0, 220) || '/';
}

/**
 * Generates realistic multi-bot sample Nginx Combined log entries for local testing.
 */
export function buildSampleBotAccessLog(domain = 'acmedental.example.com'): string {
  const ts = '18/Dec/2026:10:00:00 +0000';
  const lines = [
    `0.0.0.0 - - [${ts}] "GET / HTTP/2.0" 200 18420 "https://${domain}/" "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"`,
    `0.0.0.0 - - [${ts}] "GET /services/dental-implants HTTP/2.0" 200 22100 "-" "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"`,
    `0.0.0.0 - - [${ts}] "GET /services/dental-implants HTTP/2.0" 200 22100 "-" "Mozilla/5.0 AppleWebKit/537.36 (compatible; OAI-SearchBot/1.0)"`,
    `0.0.0.0 - - [${ts}] "GET /llms.txt HTTP/2.0" 200 940 "-" "Mozilla/5.0 AppleWebKit/537.36 (compatible; ClaudeBot/1.0)"`,
    `0.0.0.0 - - [${ts}] "GET /guides/cost-and-insurance HTTP/2.0" 200 15300 "-" "Mozilla/5.0 AppleWebKit/537.36 (compatible; PerplexityBot/1.0)"`,
    `0.0.0.0 - - [${ts}] "GET /blog/old-2021-promo?utm_source=test HTTP/2.0" 404 512 "-" "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"`,
    `0.0.0.0 - - [${ts}] "GET /wp-json/oembed/legacy HTTP/2.0" 404 420 "-" "Mozilla/5.0 (compatible; Bingbot/2.0)"`,
    `0.0.0.0 - - [${ts}] "GET /services?sort=price&page=9 HTTP/2.0" 301 0 "-" "Mozilla/5.0 (compatible; GPTBot/1.2)"`,
    `0.0.0.0 - - [${ts}] "GET /guides/cost-and-insurance HTTP/2.0" 200 15300 "-" "Mozilla/5.0 (compatible; GPTBot/1.2)"`,
    `0.0.0.0 - - [${ts}] "GET / HTTP/2.0" 200 18420 "-" "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"`,
  ];
  return lines.join('\n');
}

/**
 * Privacy-first access log parser (Combined CLF or Caddy JSON).
 * Never retains visitor IPs or full raw User-Agent strings; returns aggregate bot & crawl-budget analytics.
 */
export function parseBotAccessLogs(rawLogContent: string): ParsedBotLogSummary {
  const capped = rawLogContent.slice(0, 512_000);
  const lines = capped
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 10_000);

  const searchBotHits: Record<string, number> = {};
  const aiBotHits: Record<string, number> = {};
  const statusBreakdown: Record<string, number> = {};
  const wastedMap = new Map<string, { path: string; status: number; hits: number }>();
  const pathMap = new Map<string, { path: string; hits: number; bots: Set<string> }>();

  let detectedFormat: 'combined' | 'caddy_json' = 'combined';
  let botRequestsCount = 0;
  let wastedBotHits = 0;

  for (const line of lines) {
    let reqPath = '';
    let status = 0;
    let ua = '';

    if (line.startsWith('{')) {
      try {
        const obj = JSON.parse(line) as {
          status?: number;
          request?: { uri?: string; headers?: Record<string, string[] | string> };
        };
        detectedFormat = 'caddy_json';
        reqPath = normalizeLogPath(String(obj.request?.uri ?? '/'));
        status = Number(obj.status ?? 0);
        const uaHeader = obj.request?.headers?.['User-Agent'] ?? obj.request?.headers?.['user-agent'];
        ua = Array.isArray(uaHeader) ? (uaHeader[0] ?? '') : String(uaHeader ?? '');
      } catch {
        continue;
      }
    } else {
      const m = line.match(COMBINED_LOG_REGEX);
      if (!m) continue;
      reqPath = normalizeLogPath(m[1] ?? '/');
      status = Number(m[2] ?? 0);
      ua = m[3] ?? '';
    }

    const bot = classifyUserAgent(ua);
    if (!bot) continue;

    botRequestsCount += 1;
    if (bot.category === 'search') {
      searchBotHits[bot.botName] = (searchBotHits[bot.botName] ?? 0) + 1;
    } else {
      aiBotHits[bot.botName] = (aiBotHits[bot.botName] ?? 0) + 1;
    }

    const statusKey = String(status);
    statusBreakdown[statusKey] = (statusBreakdown[statusKey] ?? 0) + 1;

    const isWasted = status >= 300 || reqPath.includes('?sort=') || reqPath.includes('page=');
    if (isWasted) {
      wastedBotHits += 1;
      const wasteKey = `${status}:${reqPath}`;
      const prevWaste = wastedMap.get(wasteKey);
      if (prevWaste) {
        prevWaste.hits += 1;
      } else {
        wastedMap.set(wasteKey, { path: reqPath, status, hits: 1 });
      }
    }

    const pathEntry = pathMap.get(reqPath) ?? {
      path: reqPath,
      hits: 0,
      bots: new Set<string>(),
    };
    pathEntry.hits += 1;
    pathEntry.bots.add(bot.botName);
    pathMap.set(reqPath, pathEntry);
  }

  const wastedCrawlPct =
    botRequestsCount > 0
      ? Number(((wastedBotHits / botRequestsCount) * 100).toFixed(2))
      : 0;

  return ParsedBotLogSummarySchema.parse({
    logFormat: detectedFormat,
    totalLines: lines.length,
    botRequestsCount,
    searchBotHits,
    aiBotHits,
    statusBreakdown,
    wastedCrawlPct,
    topWastedPaths: Array.from(wastedMap.values())
      .sort((a, b) => b.hits - a.hits)
      .slice(0, 10),
    topCrawledPaths: Array.from(pathMap.values())
      .sort((a, b) => b.hits - a.hits)
      .slice(0, 10)
      .map((item) => ({
        path: item.path,
        hits: item.hits,
        bots: Array.from(item.bots),
      })),
  });
}
