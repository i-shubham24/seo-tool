export interface SeoGuardIssue {
  ruleId:
    | 'seo-guard-robots-disallow-all'
    | 'seo-guard-accidental-noindex'
    | 'seo-guard-empty-canonical'
    | 'seo-guard-meta-refresh-redirect'
    | 'seo-guard-localhost-canonical';
  severity: 'critical' | 'warning';
  filePath: string;
  message: string;
  recommendation: string;
}

export interface SeoGuardFileInput {
  path: string;
  content: string;
}

/**
 * Deterministic SEO safety gate (inspired by marketingskills seo_guard.py)
 * that prevents accidental de-indexing (`noindex`), root `Disallow: /`,
 * localhost canonicals, or broken canonical wipes before publishing or merging PRs.
 */
export function checkSeoSafetyGuards(files: SeoGuardFileInput[]): {
  passed: boolean;
  issues: SeoGuardIssue[];
} {
  const issues: SeoGuardIssue[] = [];

  for (const file of files) {
    const lower = file.path.toLowerCase();
    const content = file.content;

    // 1. robots.txt blocking the entire site in production
    if (/(?:^|\/)robots\.txt$/i.test(lower) || /robots\.[jt]sx?$/i.test(lower)) {
      if (
        /User-agent:\s*\*[\s\S]{0,60}Disallow:\s*\/\s*(?:\r?\n|$)/i.test(content) ||
        /disallow\s*:\s*['"]\/['"]/i.test(content)
      ) {
        issues.push({
          ruleId: 'seo-guard-robots-disallow-all',
          severity: 'critical',
          filePath: file.path,
          message: 'Detected root-wide Disallow: / rule that de-indexes the entire site from Google & AI crawlers.',
          recommendation: 'Restrict Disallow only to private/admin paths (/admin, /api, /checkout) instead of "/".',
        });
      }
    }

    // 2. Accidental production noindex meta / X-Robots-Tag / Next metadata robots: { index: false }
    if (
      /<meta[^>]+name=["']robots["'][^>]+content=["'][^"']*noindex/i.test(content) ||
      /X-Robots-Tag\s*[:=]\s*['"]?noindex/i.test(content) ||
      (/\bindex\s*:\s*false\b/.test(content) && !/dev|staging|preview|admin|login/i.test(lower))
    ) {
      issues.push({
        ruleId: 'seo-guard-accidental-noindex',
        severity: 'critical',
        filePath: file.path,
        message: 'Detected explicit noindex directive on a public template/route.',
        recommendation: 'Remove noindex from public indexable pages; apply only to /admin, /login, or staging.',
      });
    }

    // 3. Empty canonical link or localhost canonical URL
    if (/<link[^>]+rel=["']canonical["'][^>]+href=["']\s*["']/i.test(content)) {
      issues.push({
        ruleId: 'seo-guard-empty-canonical',
        severity: 'warning',
        filePath: file.path,
        message: 'Empty rel="canonical" href attribute detected.',
        recommendation: 'Bind canonical href dynamically to the verified production HTTPS URL.',
      });
    }
    if (/<link[^>]+rel=["']canonical["'][^>]+href=["']https?:\/\/(?:localhost|127\.0\.0\.1)/i.test(content)) {
      issues.push({
        ruleId: 'seo-guard-localhost-canonical',
        severity: 'critical',
        filePath: file.path,
        message: 'Canonical URL points to localhost / 127.0.0.1 instead of production domain.',
        recommendation: 'Use NEXT_PUBLIC_SITE_URL or verified production origin in canonical tags.',
      });
    }

    // 4. Meta http-equiv="refresh" instant redirect trap
    if (/<meta[^>]+http-equiv=["']refresh["']/i.test(content)) {
      issues.push({
        ruleId: 'seo-guard-meta-refresh-redirect',
        severity: 'warning',
        filePath: file.path,
        message: 'HTML meta http-equiv="refresh" redirect hurts crawl equity and UX.',
        recommendation: 'Use a server-side HTTP 301/308 redirect instead of meta refresh.',
      });
    }
  }

  return {
    passed: issues.every((i) => i.severity !== 'critical'),
    issues,
  };
}
