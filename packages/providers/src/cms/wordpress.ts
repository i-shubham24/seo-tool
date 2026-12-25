import { z } from 'zod';
import { fetchWithRetry, ProviderHttpError } from '../http.js';
import { validateHttpTargetUrl } from '../audit/validate-target.js';
import {
  CmsPublishError,
  type CmsFieldChange,
  type CmsPublishResult,
  type CmsVerifyResult,
  type PublishPayload,
  type SeoPlugin,
  type WordPressCredentials,
} from './types.js';

/**
 * WordPress REST API publisher (Application Passwords, Basic auth over HTTPS).
 *
 * SEO title / meta description are stored by SEO plugins as post meta. Those keys are
 * only writable over REST when registered with `show_in_rest` (see docs/CMS_PUBLISHING.md),
 * so every write is read back and verified — a silently ignored meta write is reported
 * as an error instead of a false success.
 */

export const WP_META_KEYS: Record<Exclude<SeoPlugin, 'none'>, { title: string; description: string }> = {
  yoast: { title: '_yoast_wpseo_title', description: '_yoast_wpseo_metadesc' },
  rankmath: { title: 'rank_math_title', description: 'rank_math_description' },
};
export const WP_JSON_LD_META_KEY = 'assignxperts_json_ld';

const WpObjectSchema = z.object({
  id: z.number().int(),
  link: z.string(),
  meta: z.record(z.unknown()).or(z.array(z.unknown())).optional(),
});
type WpObject = z.infer<typeof WpObjectSchema>;

function authHeader(creds: WordPressCredentials): string {
  const token = Buffer.from(
    `${creds.username}:${creds.applicationPassword.replace(/\s+/g, '')}`
  ).toString('base64');
  return `Basic ${token}`;
}

function normalizePath(p: string): string {
  const trimmed = p.replace(/\/+$/, '');
  return trimmed === '' ? '/' : trimmed;
}

function metaValue(obj: WpObject, key: string): string | null {
  if (!obj.meta || Array.isArray(obj.meta)) return null;
  const v = obj.meta[key];
  if (v === undefined || v === null || v === '') return null;
  return typeof v === 'string' ? v : JSON.stringify(v);
}

async function wpFetch(url: string, creds: WordPressCredentials, init: RequestInit = {}) {
  try {
    return await fetchWithRetry(
      url,
      {
        ...init,
        headers: {
          Authorization: authHeader(creds),
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'User-Agent': 'AssignXpertsCmsPublisher/1.0',
          ...(init.headers ?? {}),
        },
      },
      { timeoutMs: 15_000, maxRetries: 1, ssrfGuard: true }
    );
  } catch (err) {
    if (err instanceof ProviderHttpError && (err.status === 401 || err.status === 403)) {
      throw new CmsPublishError(
        'WordPress rejected the credentials. Check the username and Application Password.',
        'auth_failed'
      );
    }
    throw err;
  }
}

export async function verifyWordPressConnection(
  siteUrl: string,
  creds: WordPressCredentials
): Promise<CmsVerifyResult> {
  if (process.env.MOCK_CMS_PROVIDERS === 'true') {
    return { accountLabel: `${creds.username} (mock)` };
  }
  const base = await validateHttpTargetUrl(siteUrl);
  const res = await wpFetch(`${base.replace(/\/$/, '')}/wp-json/wp/v2/users/me?context=edit`, creds);
  const me = z.object({ name: z.string(), slug: z.string().optional() }).parse(await res.json());
  return { accountLabel: me.name };
}

async function findObject(
  base: string,
  targetUrl: string,
  creds: WordPressCredentials
): Promise<{ obj: WpObject; type: 'pages' | 'posts' }> {
  const target = new URL(targetUrl);
  const path = normalizePath(target.pathname);
  if (path === '/') {
    throw new CmsPublishError(
      'The homepage is controlled by theme/plugin settings, not a page object. Publish homepage SEO changes in WordPress directly.',
      'target_not_found'
    );
  }
  const slug = decodeURIComponent(path.split('/').filter(Boolean).pop() ?? '');
  for (const type of ['pages', 'posts'] as const) {
    const res = await wpFetch(
      `${base}/wp-json/wp/v2/${type}?slug=${encodeURIComponent(slug)}&context=edit&status=publish&_fields=id,link,meta`,
      creds
    );
    const list = z.array(WpObjectSchema).parse(await res.json());
    const match = list.find((o) => {
      try {
        return normalizePath(new URL(o.link).pathname) === path;
      } catch {
        return false;
      }
    });
    if (match) return { obj: match, type };
  }
  throw new CmsPublishError(`No published WordPress page or post found at ${path}.`, 'target_not_found');
}

export async function publishToWordPress(params: {
  siteUrl: string;
  seoPlugin: SeoPlugin;
  credentials: WordPressCredentials;
  payload: PublishPayload;
  dryRun: boolean;
}): Promise<CmsPublishResult> {
  const { payload, seoPlugin, credentials, dryRun } = params;

  if ((payload.seoTitle || payload.metaDescription) && seoPlugin === 'none') {
    throw new CmsPublishError(
      'SEO title and meta description need Yoast or Rank Math. Set the SEO plugin on this connection.',
      'unsupported_field'
    );
  }

  const base = (await validateHttpTargetUrl(params.siteUrl)).replace(/\/$/, '');
  const siteHost = new URL(base).hostname.replace(/^www\./, '');
  const targetHost = new URL(payload.targetUrl).hostname.replace(/^www\./, '');
  if (siteHost !== targetHost) {
    throw new CmsPublishError(
      `Target URL host (${targetHost}) does not match the connected WordPress site (${siteHost}).`,
      'host_mismatch'
    );
  }

  if (process.env.MOCK_CMS_PROVIDERS === 'true') {
    return mockResult('page', payload, dryRun);
  }

  const { obj, type } = await findObject(base, payload.targetUrl, credentials);
  const keys = seoPlugin === 'none' ? null : WP_META_KEYS[seoPlugin];
  const meta: Record<string, string> = {};
  const changes: CmsFieldChange[] = [];

  if (payload.seoTitle && keys) {
    meta[keys.title] = payload.seoTitle;
    changes.push({ field: 'seoTitle', before: metaValue(obj, keys.title), after: payload.seoTitle });
  }
  if (payload.metaDescription && keys) {
    meta[keys.description] = payload.metaDescription;
    changes.push({
      field: 'metaDescription',
      before: metaValue(obj, keys.description),
      after: payload.metaDescription,
    });
  }
  if (payload.jsonLd) {
    meta[WP_JSON_LD_META_KEY] = payload.jsonLd;
    changes.push({ field: 'jsonLd', before: metaValue(obj, WP_JSON_LD_META_KEY), after: payload.jsonLd });
  }

  const target = {
    objectType: type === 'pages' ? 'page' : 'post',
    objectId: String(obj.id),
    editUrl: `${base}/wp-admin/post.php?post=${obj.id}&action=edit`,
  };
  if (dryRun) return { target, changes, dryRun: true };

  const res = await wpFetch(`${base}/wp-json/wp/v2/${type}/${obj.id}?context=edit&_fields=id,link,meta`, credentials, {
    method: 'POST',
    body: JSON.stringify({ meta }),
  });
  const updated = WpObjectSchema.parse(await res.json());

  const notSaved = Object.entries(meta)
    .filter(([k, v]) => metaValue(updated, k) !== v)
    .map(([k]) => k);
  if (notSaved.length > 0) {
    throw new CmsPublishError(
      `WordPress accepted the request but did not save: ${notSaved.join(', ')}. Register these meta keys with show_in_rest (see docs/CMS_PUBLISHING.md).`,
      'unsupported_field'
    );
  }

  return { target, changes, dryRun: false };
}

export function mockResult(objectType: string, payload: PublishPayload, dryRun: boolean): CmsPublishResult {
  const changes: CmsFieldChange[] = [];
  if (payload.seoTitle) changes.push({ field: 'seoTitle', before: 'Old title (mock)', after: payload.seoTitle });
  if (payload.metaDescription)
    changes.push({ field: 'metaDescription', before: null, after: payload.metaDescription });
  if (payload.jsonLd) changes.push({ field: 'jsonLd', before: null, after: payload.jsonLd });
  return { target: { objectType, objectId: 'mock-1' }, changes, dryRun };
}
