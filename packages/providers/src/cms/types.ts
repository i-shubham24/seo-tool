import { z } from 'zod';

export const CMS_TYPES = ['wordpress', 'shopify'] as const;
export type CmsType = (typeof CMS_TYPES)[number];

export const SEO_PLUGINS = ['none', 'yoast', 'rankmath'] as const;
export type SeoPlugin = (typeof SEO_PLUGINS)[number];

/** Fields a sprint task may propose. Every field is optional, but at least one is required. */
export const PublishPayloadSchema = z
  .object({
    targetUrl: z.string().url().max(2048),
    seoTitle: z.string().trim().min(1).max(120).optional(),
    metaDescription: z.string().trim().min(1).max(320).optional(),
    jsonLd: z
      .string()
      .trim()
      .max(20_000)
      .optional()
      .refine(
        (v) => {
          if (v === undefined) return true;
          try {
            const parsed: unknown = JSON.parse(v);
            return typeof parsed === 'object' && parsed !== null;
          } catch {
            return false;
          }
        },
        { message: 'JSON-LD must be a valid JSON object or array' }
      ),
  })
  .refine((p) => p.seoTitle || p.metaDescription || p.jsonLd, {
    message: 'Provide at least one of seoTitle, metaDescription or jsonLd',
  });
export type PublishPayload = z.infer<typeof PublishPayloadSchema>;

export const WordPressCredentialsSchema = z.object({
  username: z.string().trim().min(1).max(200),
  // WordPress Application Passwords are 24 chars, shown with spaces every 4.
  applicationPassword: z.string().trim().min(16).max(200),
});
export type WordPressCredentials = z.infer<typeof WordPressCredentialsSchema>;

export const ShopifyCredentialsSchema = z.object({
  accessToken: z.string().trim().min(20).max(200),
});
export type ShopifyCredentials = z.infer<typeof ShopifyCredentialsSchema>;

export interface CmsConnectionConfig {
  cmsType: CmsType;
  siteUrl: string;
  seoPlugin: SeoPlugin;
  credentials: WordPressCredentials | ShopifyCredentials;
}

export interface CmsFieldChange {
  field: 'seoTitle' | 'metaDescription' | 'jsonLd';
  before: string | null;
  after: string;
}

export interface CmsResolvedTarget {
  objectType: string;
  objectId: string;
  editUrl?: string;
}

export interface CmsPublishResult {
  target: CmsResolvedTarget;
  changes: CmsFieldChange[];
  dryRun: boolean;
}

export interface CmsVerifyResult {
  accountLabel: string;
}

export class CmsPublishError extends Error {
  constructor(
    message: string,
    public readonly code:
      | 'target_not_found'
      | 'unsupported_field'
      | 'auth_failed'
      | 'host_mismatch'
      | 'cms_error'
  ) {
    super(message);
    this.name = 'CmsPublishError';
  }
}
