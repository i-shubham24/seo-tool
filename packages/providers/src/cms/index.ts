import { publishToShopify, verifyShopifyConnection } from './shopify.js';
import { publishToWordPress, verifyWordPressConnection } from './wordpress.js';
import {
  ShopifyCredentialsSchema,
  WordPressCredentialsSchema,
  type CmsConnectionConfig,
  type CmsPublishResult,
  type CmsVerifyResult,
  type PublishPayload,
} from './types.js';

export * from './types.js';
export { parseShopifyPath, assertShopifyAdminUrl, SHOPIFY_API_VERSION } from './shopify.js';
export { WP_META_KEYS, WP_JSON_LD_META_KEY } from './wordpress.js';

export async function verifyCmsConnection(config: CmsConnectionConfig): Promise<CmsVerifyResult> {
  return config.cmsType === 'wordpress'
    ? verifyWordPressConnection(config.siteUrl, WordPressCredentialsSchema.parse(config.credentials))
    : verifyShopifyConnection(config.siteUrl, ShopifyCredentialsSchema.parse(config.credentials));
}

export async function publishToCms(
  config: CmsConnectionConfig,
  payload: PublishPayload,
  options: { dryRun: boolean }
): Promise<CmsPublishResult> {
  return config.cmsType === 'wordpress'
    ? publishToWordPress({
        siteUrl: config.siteUrl,
        seoPlugin: config.seoPlugin,
        credentials: WordPressCredentialsSchema.parse(config.credentials),
        payload,
        dryRun: options.dryRun,
      })
    : publishToShopify({
        siteUrl: config.siteUrl,
        credentials: ShopifyCredentialsSchema.parse(config.credentials),
        payload,
        dryRun: options.dryRun,
      });
}
