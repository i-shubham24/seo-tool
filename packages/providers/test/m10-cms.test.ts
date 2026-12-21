import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// DNS-free: the SSRF guard has its own tests; here we only need it to pass URLs through
// (and to prove the publishers call it).
const validateMock = vi.fn(async (u: string) => u);
vi.mock('../src/audit/validate-target.js', () => ({
  validateHttpTargetUrl: (u: string) => validateMock(u),
}));

const {
  PublishPayloadSchema,
  parseShopifyPath,
  assertShopifyAdminUrl,
  publishToCms,
  verifyCmsConnection,
  CmsPublishError,
} = await import('../src/cms/index.js');

type FetchCall = { url: string; init: RequestInit };
let calls: FetchCall[] = [];

function mockFetch(responder: (url: string, init: RequestInit) => unknown) {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({ url, init });
      const body = responder(url, init);
      if (body instanceof Response) return body;
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    })
  );
}

beforeEach(() => {
  delete process.env.MOCK_CMS_PROVIDERS;
  validateMock.mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('M10 publish payload validation', () => {
  it('requires a URL and at least one field', () => {
    expect(PublishPayloadSchema.safeParse({ targetUrl: 'https://a.com/x' }).success).toBe(false);
    expect(PublishPayloadSchema.safeParse({ targetUrl: 'https://a.com/x', seoTitle: 'Hi' }).success).toBe(true);
  });

  it('rejects malformed JSON-LD', () => {
    const r = PublishPayloadSchema.safeParse({ targetUrl: 'https://a.com/x', jsonLd: '{not json' });
    expect(r.success).toBe(false);
    const ok = PublishPayloadSchema.safeParse({ targetUrl: 'https://a.com/x', jsonLd: '{"@type":"Product"}' });
    expect(ok.success).toBe(true);
  });
});

describe('M10 Shopify URL handling', () => {
  it('maps storefront paths to resources, with locale prefixes', () => {
    expect(parseShopifyPath('https://shop.com/products/brake-pad')).toEqual({ kind: 'product', handle: 'brake-pad' });
    expect(parseShopifyPath('https://shop.com/en-au/collections/trailers')).toEqual({ kind: 'collection', handle: 'trailers' });
    expect(parseShopifyPath('https://shop.com/collections/x/products/y')).toEqual({ kind: 'product', handle: 'y' });
    expect(parseShopifyPath('https://shop.com/blogs/news/winter-tips')).toEqual({ kind: 'article', handle: 'winter-tips' });
    expect(() => parseShopifyPath('https://shop.com/')).toThrow(CmsPublishError);
  });

  it('only accepts https *.myshopify.com admin URLs (SSRF guard)', () => {
    expect(assertShopifyAdminUrl('https://aurex.myshopify.com/')).toBe('https://aurex.myshopify.com');
    expect(() => assertShopifyAdminUrl('http://aurex.myshopify.com')).toThrow();
    expect(() => assertShopifyAdminUrl('https://169.254.169.254')).toThrow();
    expect(() => assertShopifyAdminUrl('https://evil.com/?x=.myshopify.com')).toThrow();
  });
});

const wpCreds = { username: 'editor', applicationPassword: 'abcd efgh ijkl mnop qrst uvwx' };
const wpConfig = {
  cmsType: 'wordpress' as const,
  siteUrl: 'https://www.example.com',
  seoPlugin: 'yoast' as const,
  credentials: wpCreds,
};

describe('M10 WordPress publisher', () => {
  it('refuses a target on a different host than the connected site', async () => {
    await expect(
      publishToCms(wpConfig, { targetUrl: 'https://other.com/page', seoTitle: 'T' }, { dryRun: true })
    ).rejects.toMatchObject({ code: 'host_mismatch' });
  });

  it('refuses SEO fields when no SEO plugin is configured', async () => {
    await expect(
      publishToCms({ ...wpConfig, seoPlugin: 'none' }, { targetUrl: 'https://example.com/a', seoTitle: 'T' }, { dryRun: true })
    ).rejects.toMatchObject({ code: 'unsupported_field' });
  });

  it('dry run resolves the page and returns before/after without writing', async () => {
    mockFetch((url) => {
      if (url.includes('/wp/v2/pages?slug=services')) {
        return [{ id: 7, link: 'https://www.example.com/services/', meta: { _yoast_wpseo_title: 'Old' } }];
      }
      return [];
    });
    const r = await publishToCms(
      wpConfig,
      { targetUrl: 'https://example.com/services', seoTitle: 'New title' },
      { dryRun: true }
    );
    expect(r.dryRun).toBe(true);
    expect(r.target).toMatchObject({ objectType: 'page', objectId: '7' });
    expect(r.changes).toEqual([{ field: 'seoTitle', before: 'Old', after: 'New title' }]);
    expect(calls.every((c) => (c.init.method ?? 'GET') === 'GET')).toBe(true);
    expect(validateMock).toHaveBeenCalled();
    const auth = new Headers(calls[0]!.init.headers).get('Authorization') ?? '';
    expect(auth.startsWith('Basic ')).toBe(true);
    // Application Password spaces are stripped before encoding
    expect(Buffer.from(auth.slice(6), 'base64').toString()).toBe('editor:abcdefghijklmnopqrstuvwx');
  });

  it('reports an error when WordPress silently ignores unregistered meta', async () => {
    mockFetch((url, init) => {
      if (url.includes('/wp/v2/pages?slug=')) return [{ id: 7, link: 'https://www.example.com/services/', meta: {} }];
      if (init.method === 'POST') return { id: 7, link: 'https://www.example.com/services/', meta: {} };
      return [];
    });
    await expect(
      publishToCms(wpConfig, { targetUrl: 'https://example.com/services', metaDescription: 'Desc' }, { dryRun: false })
    ).rejects.toMatchObject({ code: 'unsupported_field' });
  });

  it('publishes when the write is confirmed by the read-back', async () => {
    mockFetch((url, init) => {
      if (url.includes('/wp/v2/pages?slug=')) return [{ id: 7, link: 'https://www.example.com/services/', meta: {} }];
      if (init.method === 'POST') {
        const sent = JSON.parse(String(init.body)) as { meta: Record<string, string> };
        return { id: 7, link: 'https://www.example.com/services/', meta: sent.meta };
      }
      return [];
    });
    const r = await publishToCms(
      wpConfig,
      { targetUrl: 'https://example.com/services', seoTitle: 'T', metaDescription: 'D' },
      { dryRun: false }
    );
    expect(r.dryRun).toBe(false);
    const post = calls.find((c) => c.init.method === 'POST')!;
    expect(JSON.parse(String(post.init.body))).toEqual({
      meta: { _yoast_wpseo_title: 'T', _yoast_wpseo_metadesc: 'D' },
    });
  });

  it('maps a 401 to auth_failed', async () => {
    mockFetch(() => new Response('nope', { status: 401 }));
    await expect(verifyCmsConnection(wpConfig)).rejects.toMatchObject({ code: 'auth_failed' });
  });

  it('refuses the homepage (not a page object)', async () => {
    await expect(
      publishToCms(wpConfig, { targetUrl: 'https://example.com/', seoTitle: 'T' }, { dryRun: true })
    ).rejects.toMatchObject({ code: 'target_not_found' });
  });
});

describe('M10 Shopify publisher', () => {
  const shopConfig = {
    cmsType: 'shopify' as const,
    siteUrl: 'https://aurex.myshopify.com',
    seoPlugin: 'none' as const,
    credentials: { accessToken: 'shpat_abcdefghijklmnopqrstuvwxyz' },
  };

  it('updates product SEO natively and JSON-LD via metafield', async () => {
    mockFetch((_url, init) => {
      const { query } = JSON.parse(String(init.body)) as { query: string };
      if (query.includes('productByIdentifier')) {
        return { data: { node: { id: 'gid://shopify/Product/1', seo: { title: 'Old', description: null }, jsonLd: null } } };
      }
      return { data: { result: { userErrors: [] } } };
    });
    const r = await publishToCms(
      shopConfig,
      {
        targetUrl: 'https://aurextruckparts.com.au/products/brake-pad',
        seoTitle: 'New',
        jsonLd: '{"@type":"Product"}',
      },
      { dryRun: false }
    );
    expect(r.target.objectId).toBe('gid://shopify/Product/1');
    const bodies = calls.map((c) => JSON.parse(String(c.init.body)) as { query: string; variables: Record<string, unknown> });
    expect(bodies.some((b) => b.query.includes('productUpdate'))).toBe(true);
    const mf = bodies.find((b) => b.query.includes('metafieldsSet'))!;
    expect(mf.variables.m).toEqual([
      { ownerId: 'gid://shopify/Product/1', namespace: 'assignxperts', key: 'json_ld', type: 'json', value: '{"@type":"Product"}' },
    ]);
    expect(new Headers(calls[0]!.init.headers).get('X-Shopify-Access-Token')).toBe('shpat_abcdefghijklmnopqrstuvwxyz');
  });

  it('surfaces Shopify userErrors as a failure', async () => {
    mockFetch((_url, init) => {
      const { query } = JSON.parse(String(init.body)) as { query: string };
      if (query.includes('productByIdentifier')) {
        return { data: { node: { id: 'gid://shopify/Product/1', seo: { title: null, description: null } } } };
      }
      return { data: { result: { userErrors: [{ field: ['seo'], message: 'Title too long' }] } } };
    });
    await expect(
      publishToCms(shopConfig, { targetUrl: 'https://x.com/products/a', seoTitle: 'T' }, { dryRun: false })
    ).rejects.toThrow(/Title too long/);
  });
});
