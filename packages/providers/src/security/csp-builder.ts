export interface RecommendedCspPolicy {
  policyHeader: string;
  detectedExternalOrigins: {
    scripts: string[];
    styles: string[];
    images: string[];
    frames: string[];
    connect: string[];
  };
  cloudflareRuleHint: string;
  nginxHeaderLine: string;
  nextHeadersSnippet: string;
  expressHelmetSnippet: string;
}

function collectAttrOrigins(
  html: string,
  tagPattern: RegExp,
  baseUrl: string
): string[] {
  const origins = new Set<string>();
  let baseOrigin = '';
  try {
    baseOrigin = new URL(baseUrl).origin;
  } catch {
    baseOrigin = '';
  }

  let match: RegExpExecArray | null;
  while ((match = tagPattern.exec(html)) !== null) {
    const raw = (match[1] ?? '').trim();
    if (!raw || raw.startsWith('data:') || raw.startsWith('blob:') || raw.startsWith('#')) {
      continue;
    }
    try {
      const resolved = new URL(raw, baseUrl);
      if (
        (resolved.protocol === 'https:' || resolved.protocol === 'http:') &&
        resolved.origin !== baseOrigin
      ) {
        origins.add(resolved.origin);
      }
    } catch {
      // skip invalid URI
    }
  }
  return Array.from(origins).slice(0, 20);
}

/**
 * Generates an actionable, tailored Content-Security-Policy from live page markup
 * (Cloudflare Transform Rule, Nginx, Next.js `headers()`, and Express `helmet()`).
 */
export function buildRecommendedCspPolicy(input: {
  targetUrl: string;
  html: string;
}): RecommendedCspPolicy {
  const { targetUrl, html } = input;

  const scripts = collectAttrOrigins(
    html,
    /<script[^>]+src=["']([^"']+)["']/gi,
    targetUrl
  );
  const styles = collectAttrOrigins(
    html,
    /<link[^>]+rel=["'][^"']*stylesheet[^"']*["'][^>]+href=["']([^"']+)["']/gi,
    targetUrl
  );
  const images = collectAttrOrigins(
    html,
    /<img[^>]+src=["']([^"']+)["']/gi,
    targetUrl
  );
  const frames = collectAttrOrigins(
    html,
    /<iframe[^>]+src=["']([^"']+)["']/gi,
    targetUrl
  );
  const fonts = collectAttrOrigins(
    html,
    /<link[^>]+href=["']([^"']*(?:fonts\.gstatic|fonts\.googleapis|use\.typekit)[^"']*)["']/gi,
    targetUrl
  );

  // Common safe telemetry/font pairings
  const connectSet = new Set<string>(["'self'"]);
  for (const s of scripts) {
    if (/googletagmanager|google-analytics/i.test(s)) {
      connectSet.add('https://www.google-analytics.com');
      connectSet.add('https://region1.google-analytics.com');
    }
  }

  const formatDirective = (name: string, sources: string[], extras: string[] = []) => {
    const uniq = Array.from(new Set(["'self'", ...extras, ...sources]));
    return `${name} ${uniq.join(' ')}`;
  };

  const directives = [
    "default-src 'self'",
    formatDirective('script-src', scripts),
    formatDirective('style-src', styles, ["'unsafe-inline'"]),
    formatDirective('img-src', images, ['data:', 'https:']),
    formatDirective('font-src', Array.from(new Set([...styles, ...fonts])), ['data:']),
    `connect-src ${Array.from(connectSet).join(' ')}`,
    frames.length > 0
      ? formatDirective('frame-src', frames)
      : "frame-ancestors 'self'",
    frames.length > 0 ? "frame-ancestors 'self'" : null,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].filter(Boolean);

  const policyHeader = directives.join('; ');
  const safeEscaped = policyHeader.replace(/"/g, '\\"');

  return {
    policyHeader,
    detectedExternalOrigins: {
      scripts,
      styles,
      images,
      frames,
      connect: Array.from(connectSet).filter((c) => c !== "'self'"),
    },
    cloudflareRuleHint: `Cloudflare Transform Rules -> Modify Response Header -> Set static header "Content-Security-Policy" = "${policyHeader}"`,
    nginxHeaderLine: `add_header Content-Security-Policy "${safeEscaped}" always;`,
    nextHeadersSnippet: `{ key: "Content-Security-Policy", value: "${safeEscaped}" }`,
    expressHelmetSnippet: `helmet.contentSecurityPolicy({ directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'"${scripts.map((s) => `, "${s}"`).join('')}], styleSrc: ["'self'", "'unsafe-inline'"${styles.map((s) => `, "${s}"`).join('')}], imgSrc: ["'self'", "data:", "https:"], objectSrc: ["'none'"] } })`,
  };
}
