import { InvalidAuditTargetError, validateHttpTargetUrl } from '../audit/validate-target.js';

/**
 * Technology detection for a site (CMS, ecommerce, analytics, tag managers, CDN, page
 * builders, SEO plugins, chat/CRM). Same approach as Wappalyzer / webappanalyzer —
 * HTML, script URLs, meta generator, headers and cookies matched against fingerprints —
 * but with our own curated rule set, so no third-party (GPL) fingerprint data is bundled.
 */
export interface DetectedTech {
  name: string;
  category: string;
  /** What matched, for transparency. */
  evidence: string;
}

interface Rule {
  name: string;
  category: string;
  html?: RegExp;
  header?: [string, RegExp];
  cookie?: RegExp;
  generator?: RegExp;
}

const RULES: Rule[] = [
  // CMS
  { name: 'WordPress', category: 'CMS', html: /\/wp-(content|includes)\//i, generator: /wordpress/i },
  { name: 'Shopify', category: 'Ecommerce', html: /cdn\.shopify\.com|Shopify\.theme/i, header: ['x-shopid', /./] },
  { name: 'WooCommerce', category: 'Ecommerce', html: /woocommerce|wc-ajax/i },
  { name: 'Wix', category: 'CMS', html: /static\.wixstatic\.com|wix-bolt/i, generator: /wix\.com/i },
  { name: 'Squarespace', category: 'CMS', html: /static1\.squarespace\.com|squarespace-cdn/i },
  { name: 'Webflow', category: 'CMS', html: /assets\.website-files\.com|data-wf-page/i, generator: /webflow/i },
  { name: 'Joomla', category: 'CMS', generator: /joomla/i },
  { name: 'Drupal', category: 'CMS', html: /\/sites\/default\/files\//i, generator: /drupal/i, header: ['x-generator', /drupal/i] },
  { name: 'BigCommerce', category: 'Ecommerce', html: /cdn\d*\.bigcommerce\.com/i },
  { name: 'Magento', category: 'Ecommerce', html: /\/static\/version\d+\/frontend\/|Mage\.Cookies/i },
  { name: 'Neto (Maropost)', category: 'Ecommerce', html: /neto\.com\.au|\/assets\/themes\/.*neto/i },
  { name: 'GoDaddy Website Builder', category: 'CMS', html: /img1\.wsimg\.com/i },
  { name: 'Duda', category: 'CMS', html: /irp\.cdn-website\.com|dmAlbum/i },
  // Frameworks
  { name: 'Next.js', category: 'Framework', html: /\/_next\/static\//i, header: ['x-powered-by', /next\.js/i] },
  { name: 'Nuxt', category: 'Framework', html: /\/_nuxt\//i },
  { name: 'Gatsby', category: 'Framework', html: /___gatsby/i },
  { name: 'React', category: 'Framework', html: /data-reactroot|react-dom(\.production)?\.min\.js/i },
  { name: 'PHP', category: 'Language', header: ['x-powered-by', /php/i] },
  { name: 'ASP.NET', category: 'Language', header: ['x-powered-by', /asp\.net/i] },
  // Page builders & SEO plugins
  { name: 'Elementor', category: 'Page builder', html: /elementor/i },
  { name: 'Divi', category: 'Page builder', html: /et_pb_|\/themes\/Divi\//i },
  { name: 'WPBakery', category: 'Page builder', html: /vc_row|js_composer/i },
  { name: 'Yoast SEO', category: 'SEO plugin', html: /yoast-schema-graph|Yoast SEO plugin/i },
  { name: 'Rank Math', category: 'SEO plugin', html: /rank-math|Rank Math WordPress SEO/i },
  { name: 'All in One SEO', category: 'SEO plugin', html: /aioseo/i },
  // Analytics & tags
  { name: 'Google Analytics 4', category: 'Analytics', html: /gtag\/js\?id=G-|googletagmanager\.com\/gtag/i },
  { name: 'Google Tag Manager', category: 'Tag manager', html: /googletagmanager\.com\/gtm\.js|GTM-[A-Z0-9]{4,}/i },
  { name: 'Google Ads', category: 'Advertising', html: /gtag\/js\?id=AW-|googleadservices\.com/i },
  { name: 'Meta Pixel', category: 'Advertising', html: /connect\.facebook\.net\/[^"']*\/fbevents\.js|fbq\(/i },
  { name: 'Microsoft Clarity', category: 'Analytics', html: /clarity\.ms\/tag/i },
  { name: 'Hotjar', category: 'Analytics', html: /static\.hotjar\.com/i },
  { name: 'LinkedIn Insight', category: 'Advertising', html: /snap\.licdn\.com/i },
  { name: 'TikTok Pixel', category: 'Advertising', html: /analytics\.tiktok\.com/i },
  // CRM, chat, reviews
  { name: 'HubSpot', category: 'CRM', html: /js\.hs-scripts\.com|hs-analytics/i },
  { name: 'Intercom', category: 'Chat', html: /widget\.intercom\.io/i },
  { name: 'Tawk.to', category: 'Chat', html: /embed\.tawk\.to/i },
  { name: 'LiveChat', category: 'Chat', html: /cdn\.livechatinc\.com/i },
  { name: 'Trustpilot', category: 'Reviews', html: /widget\.trustpilot\.com/i },
  { name: 'Google reCAPTCHA', category: 'Security', html: /recaptcha\/api\.js|www\.google\.com\/recaptcha/i },
  // Hosting / CDN
  { name: 'Cloudflare', category: 'CDN', header: ['server', /cloudflare/i], cookie: /__cf_bm|cf_clearance/i },
  { name: 'Vercel', category: 'Hosting', header: ['server', /vercel/i] },
  { name: 'Netlify', category: 'Hosting', header: ['server', /netlify/i] },
  { name: 'Amazon CloudFront', category: 'CDN', header: ['via', /cloudfront/i] },
  { name: 'Fastly', category: 'CDN', header: ['x-served-by', /cache-/i] },
  { name: 'Nginx', category: 'Web server', header: ['server', /nginx/i] },
  { name: 'Apache', category: 'Web server', header: ['server', /apache/i] },
  { name: 'LiteSpeed', category: 'Web server', header: ['server', /litespeed/i] },
  { name: 'WP Engine', category: 'Hosting', header: ['x-powered-by', /wp engine/i] },
];

export function detectTechFromResponse(input: {
  html: string;
  headers: Record<string, string>;
}): DetectedTech[] {
  const headers = Object.fromEntries(Object.entries(input.headers).map(([k, v]) => [k.toLowerCase(), v]));
  const generator = /<meta[^>]+name=["']generator["'][^>]+content=["']([^"']+)["']/i.exec(input.html)?.[1] ?? '';
  const cookies = headers['set-cookie'] ?? '';
  const found: DetectedTech[] = [];
  for (const r of RULES) {
    let evidence: string | null = null;
    if (r.generator && generator && r.generator.test(generator)) evidence = `meta generator "${generator}"`;
    else if (r.header && headers[r.header[0]] && r.header[1].test(headers[r.header[0]]!)) evidence = `${r.header[0]} header`;
    else if (r.cookie && r.cookie.test(cookies)) evidence = 'cookie';
    else if (r.html) {
      const m = r.html.exec(input.html);
      if (m) evidence = `page source: ${m[0].slice(0, 40)}`;
    }
    if (evidence) found.push({ name: r.name, category: r.category, evidence });
  }
  // WooCommerce / page builders imply WordPress even when its markers are hidden.
  if (found.some((f) => ['WooCommerce', 'Elementor', 'Divi', 'Yoast SEO', 'Rank Math'].includes(f.name)) && !found.some((f) => f.name === 'WordPress')) {
    found.unshift({ name: 'WordPress', category: 'CMS', evidence: 'implied by a WordPress plugin' });
  }
  return found;
}

/** Fetches the homepage (validating every redirect hop against internal addresses). */
export async function detectTechStack(rawUrl: string): Promise<{ url: string; technologies: DetectedTech[] }> {
  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    return {
      url: rawUrl,
      technologies: detectTechFromResponse({
        html: '<meta name="generator" content="WordPress 6.6"><script src="https://www.googletagmanager.com/gtag/js?id=G-XYZ"></script><div class="elementor">',
        headers: { server: 'cloudflare' },
      }),
    };
  }
  let url = await validateHttpTargetUrl(rawUrl.startsWith('http') ? rawUrl : `https://${rawUrl}`);
  let res: Response | null = null;
  for (let hop = 0; hop < 4; hop++) {
    res = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SEOPlatformBot/1.0)', Accept: 'text/html' },
    });
    const loc = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && loc) {
      url = await validateHttpTargetUrl(new URL(loc, url).toString());
      continue;
    }
    break;
  }
  if (!res || !res.ok) {
    throw new InvalidAuditTargetError(`the site answered HTTP ${res?.status ?? 'error'} (it may block automated visits)`);
  }
  const html = (await res.text()).slice(0, 1_500_000);
  const headers: Record<string, string> = {};
  res.headers.forEach((v, k) => {
    headers[k] = v;
  });
  return { url, technologies: detectTechFromResponse({ html, headers }) };
}
