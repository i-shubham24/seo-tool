import { z } from 'zod';
import { fetchWithRetry, ProviderHttpError } from '../http.js';
import { validateHttpTargetUrl } from '../audit/validate-target.js';
import { mockResult } from './wordpress.js';
import {
  CmsPublishError,
  type CmsFieldChange,
  type CmsPublishResult,
  type CmsVerifyResult,
  type PublishPayload,
  type ShopifyCredentials,
} from './types.js';

/**
 * Shopify Admin GraphQL publisher (custom-app Admin API access token).
 *
 * Products and collections use their native `seo { title description }` input.
 * Pages and blog articles store SEO fields in the `global.title_tag` /
 * `global.description_tag` metafields. JSON-LD is written to the
 * `assignxperts.json_ld` metafield, which the theme renders (docs/CMS_PUBLISHING.md).
 */

export const SHOPIFY_API_VERSION = '2025-01';
const JSON_LD_NS = 'assignxperts';
const JSON_LD_KEY = 'json_ld';

type ResourceKind = 'product' | 'collection' | 'page' | 'article';

export function assertShopifyAdminUrl(siteUrl: string): string {
  let u: URL;
  try {
    u = new URL(siteUrl);
  } catch {
    throw new CmsPublishError('Shopify store URL is not a valid URL.', 'cms_error');
  }
  if (u.protocol !== 'https:' || !/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i.test(u.hostname)) {
    throw new CmsPublishError(
      'Use the store\'s admin domain, e.g. https://your-store.myshopify.com.',
      'cms_error'
    );
  }
  return `https://${u.hostname.toLowerCase()}`;
}

/** Maps a storefront URL path to a Shopify resource (optional locale prefix allowed). */
export function parseShopifyPath(targetUrl: string): { kind: ResourceKind; handle: string } {
  const parts = new URL(targetUrl).pathname.split('/').filter(Boolean).map(decodeURIComponent);
  const kinds: Record<string, ResourceKind> = {
    products: 'product',
    collections: 'collection',
    pages: 'page',
    blogs: 'article',
  };
  const start = parts[0] && kinds[parts[0]] ? 0 : parts[1] && kinds[parts[1]] ? 1 : -1;
  if (start === -1) {
    throw new CmsPublishError(
      'Only /products/, /collections/, /pages/ and /blogs/<blog>/<article> URLs can be published to Shopify.',
      'target_not_found'
    );
  }
  const kind = kinds[parts[start]!]!;
  // /collections/x/products/y → the product
  if (kind === 'collection' && parts[start + 2] === 'products' && parts[start + 3]) {
    return { kind: 'product', handle: parts[start + 3]! };
  }
  const handle = kind === 'article' ? parts[start + 2] : parts[start + 1];
  if (!handle) throw new CmsPublishError('Could not read a handle from the URL.', 'target_not_found');
  return { kind, handle };
}

async function gql<T>(
  adminBase: string,
  creds: ShopifyCredentials,
  query: string,
  variables: Record<string, unknown>,
  schema: z.ZodType<T>
): Promise<T> {
  let res: Response;
  try {
    res = await fetchWithRetry(
      `${adminBase}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`,
      {
        method: 'POST',
        headers: {
          'X-Shopify-Access-Token': creds.accessToken,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ query, variables }),
      },
      { timeoutMs: 15_000, maxRetries: 1, ssrfGuard: true }
    );
  } catch (err) {
    if (err instanceof ProviderHttpError && (err.status === 401 || err.status === 403)) {
      throw new CmsPublishError('Shopify rejected the Admin API access token.', 'auth_failed');
    }
    throw err;
  }
  const body = z
    .object({
      data: z.unknown().optional(),
      errors: z.array(z.object({ message: z.string() })).optional(),
    })
    .parse(await res.json());
  if (body.errors?.length) {
    throw new CmsPublishError(`Shopify: ${body.errors.map((e) => e.message).join('; ')}`, 'cms_error');
  }
  return schema.parse(body.data);
}

const SeoNode = z.object({
  id: z.string(),
  seo: z.object({ title: z.string().nullable(), description: z.string().nullable() }).optional(),
  titleTag: z.object({ value: z.string() }).nullable().optional(),
  descriptionTag: z.object({ value: z.string() }).nullable().optional(),
  jsonLd: z.object({ value: z.string() }).nullable().optional(),
});
type SeoNodeT = z.infer<typeof SeoNode>;

const FIELDS_META = `
  titleTag: metafield(namespace: "global", key: "title_tag") { value }
  descriptionTag: metafield(namespace: "global", key: "description_tag") { value }
  jsonLd: metafield(namespace: "${JSON_LD_NS}", key: "${JSON_LD_KEY}") { value }`;

async function resolve(
  adminBase: string,
  creds: ShopifyCredentials,
  kind: ResourceKind,
  handle: string
): Promise<SeoNodeT> {
  if (kind === 'product' || kind === 'collection') {
    const field = kind === 'product' ? 'productByIdentifier' : 'collectionByIdentifier';
    const data = await gql(
      adminBase,
      creds,
      `query($h: String!) { node: ${field}(identifier: { handle: $h }) { id seo { title description } ${FIELDS_META} } }`,
      { h: handle },
      z.object({ node: SeoNode.nullable() })
    );
    if (!data.node) throw new CmsPublishError(`No Shopify ${kind} with handle "${handle}".`, 'target_not_found');
    return data.node;
  }
  const conn = kind === 'page' ? 'pages' : 'articles';
  const data = await gql(
    adminBase,
    creds,
    `query($q: String!) { list: ${conn}(first: 1, query: $q) { nodes { id ${FIELDS_META} } } }`,
    { q: `handle:${handle}` },
    z.object({ list: z.object({ nodes: z.array(SeoNode) }) })
  );
  const node = data.list.nodes[0];
  if (!node) throw new CmsPublishError(`No Shopify ${kind} with handle "${handle}".`, 'target_not_found');
  return node;
}

const UserErrors = z.array(z.object({ field: z.array(z.string()).nullable().optional(), message: z.string() }));

function throwUserErrors(errors: z.infer<typeof UserErrors>) {
  if (errors.length > 0) {
    throw new CmsPublishError(`Shopify: ${errors.map((e) => e.message).join('; ')}`, 'cms_error');
  }
}

export async function verifyShopifyConnection(
  siteUrl: string,
  creds: ShopifyCredentials
): Promise<CmsVerifyResult> {
  const adminBase = assertShopifyAdminUrl(siteUrl);
  if (process.env.MOCK_CMS_PROVIDERS === 'true') return { accountLabel: 'Mock store' };
  await validateHttpTargetUrl(adminBase);
  const data = await gql(
    adminBase,
    creds,
    '{ shop { name } }',
    {},
    z.object({ shop: z.object({ name: z.string() }) })
  );
  return { accountLabel: data.shop.name };
}

export async function publishToShopify(params: {
  siteUrl: string;
  credentials: ShopifyCredentials;
  payload: PublishPayload;
  dryRun: boolean;
}): Promise<CmsPublishResult> {
  const { payload, credentials, dryRun } = params;
  const adminBase = assertShopifyAdminUrl(params.siteUrl);
  const { kind, handle } = parseShopifyPath(payload.targetUrl);

  if (process.env.MOCK_CMS_PROVIDERS === 'true') return mockResult(kind, payload, dryRun);
  await validateHttpTargetUrl(adminBase);

  const node = await resolve(adminBase, credentials, kind, handle);
  const nativeSeo = kind === 'product' || kind === 'collection';
  const beforeTitle = (nativeSeo ? node.seo?.title : null) ?? node.titleTag?.value ?? null;
  const beforeDesc = (nativeSeo ? node.seo?.description : null) ?? node.descriptionTag?.value ?? null;

  const changes: CmsFieldChange[] = [];
  if (payload.seoTitle) changes.push({ field: 'seoTitle', before: beforeTitle, after: payload.seoTitle });
  if (payload.metaDescription)
    changes.push({ field: 'metaDescription', before: beforeDesc, after: payload.metaDescription });
  if (payload.jsonLd) changes.push({ field: 'jsonLd', before: node.jsonLd?.value ?? null, after: payload.jsonLd });

  const target = { objectType: kind, objectId: node.id };
  if (dryRun) return { target, changes, dryRun: true };

  if (nativeSeo && (payload.seoTitle || payload.metaDescription)) {
    const mutation = kind === 'product' ? 'productUpdate' : 'collectionUpdate';
    const data = await gql(
      adminBase,
      credentials,
      `mutation($input: ${kind === 'product' ? 'ProductInput' : 'CollectionInput'}!) {
        result: ${mutation}(input: $input) { userErrors { field message } }
      }`,
      {
        input: {
          id: node.id,
          seo: {
            ...(payload.seoTitle ? { title: payload.seoTitle } : {}),
            ...(payload.metaDescription ? { description: payload.metaDescription } : {}),
          },
        },
      },
      z.object({ result: z.object({ userErrors: UserErrors }) })
    );
    throwUserErrors(data.result.userErrors);
  }

  const metafields: Array<Record<string, string>> = [];
  if (!nativeSeo && payload.seoTitle) {
    metafields.push({ ownerId: node.id, namespace: 'global', key: 'title_tag', type: 'single_line_text_field', value: payload.seoTitle });
  }
  if (!nativeSeo && payload.metaDescription) {
    metafields.push({ ownerId: node.id, namespace: 'global', key: 'description_tag', type: 'single_line_text_field', value: payload.metaDescription });
  }
  if (payload.jsonLd) {
    metafields.push({ ownerId: node.id, namespace: JSON_LD_NS, key: JSON_LD_KEY, type: 'json', value: payload.jsonLd });
  }
  if (metafields.length > 0) {
    const data = await gql(
      adminBase,
      credentials,
      `mutation($m: [MetafieldsSetInput!]!) { result: metafieldsSet(metafields: $m) { userErrors { field message } } }`,
      { m: metafields },
      z.object({ result: z.object({ userErrors: UserErrors }) })
    );
    throwUserErrors(data.result.userErrors);
  }

  return { target, changes, dryRun: false };
}
