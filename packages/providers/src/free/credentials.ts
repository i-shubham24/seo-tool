import { createSign } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { decryptSecret, getAdminDb, type Database } from '@seo/db';
import {
  agencyIntegrations,
  projectIntegrations,
  projects,
} from '@seo/db/schema';
import { fetchWithRetry, ProviderHttpError } from '../http.js';

export class CredentialExpiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CredentialExpiredError';
  }
}

export const ServiceAccountJsonSchema = z.object({
  type: z.literal('service_account'),
  project_id: z.string().min(1).optional(),
  private_key_id: z.string().min(1).optional(),
  private_key: z
    .string()
    .min(32)
    .refine((v) => v.includes('PRIVATE KEY'), {
      message: 'Service account private_key must be a valid PEM private key',
    }),
  client_email: z.string().email(),
  token_uri: z.string().url().default('https://oauth2.googleapis.com/token'),
});

export type ServiceAccountJson = z.infer<typeof ServiceAccountJsonSchema>;

export const GoogleTokenResponseSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().int().positive().optional(),
  token_type: z.string().optional(),
});

export const GscSitesListResponseSchema = z.object({
  siteEntry: z
    .array(
      z.object({
        siteUrl: z.string().min(1),
        permissionLevel: z.string().default('siteFullUser'),
      })
    )
    .default([]),
});

export const Ga4AccountSummariesResponseSchema = z.object({
  accountSummaries: z
    .array(
      z.object({
        account: z.string().optional(),
        displayName: z.string().default('Account'),
        propertySummaries: z
          .array(
            z.object({
              property: z.string().min(1), // e.g., "properties/123456"
              displayName: z.string().default('Property'),
            })
          )
          .default([]),
      })
    )
    .default([]),
});

export const BingUserSitesResponseSchema = z.object({
  d: z
    .array(
      z.object({
        Url: z.string().min(1),
        IsVerified: z.boolean().optional(),
      })
    )
    .default([]),
});

export interface TokenCacheAdapter {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
}

const memoryTokenCache = new Map<
  string,
  { accessToken: string; expiresAtMs: number }
>();

export function clearGoogleTokenMemoryCache(): void {
  memoryTokenCache.clear();
}

function toBase64Url(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

/**
 * Signs a short-lived (1 hour) RS256 Google OAuth2 JWT assertion using Node's
 * built-in `node:crypto` module — zero external JWT/Google SDK dependencies.
 */
export function signGoogleServiceAccountJwt(
  serviceAccount: ServiceAccountJson,
  scopes: string[],
  nowSeconds = Math.floor(Date.now() / 1000)
): string {
  const header = {
    alg: 'RS256',
    typ: 'JWT',
    ...(serviceAccount.private_key_id
      ? { kid: serviceAccount.private_key_id }
      : {}),
  };

  const payload = {
    iss: serviceAccount.client_email,
    scope: scopes.join(' '),
    aud: serviceAccount.token_uri,
    iat: nowSeconds,
    exp: nowSeconds + 3600,
  };

  const signingInput = `${toBase64Url(JSON.stringify(header))}.${toBase64Url(
    JSON.stringify(payload)
  )}`;

  const signer = createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign(serviceAccount.private_key);
  return `${signingInput}.${toBase64Url(signature)}`;
}

function isTokenExpiredHttpError(err: unknown): boolean {
  if (!(err instanceof ProviderHttpError)) return false;
  if (err.status === 401) return true;
  if (err.status === 400 && /invalid_grant/i.test(err.bodyText)) return true;
  return false;
}

export async function refreshGoogleOAuthAccessToken(
  refreshToken: string
): Promise<string> {
  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    return 'mock-google-access-token';
  }
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error('GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are required');
  }

  try {
    const res = await fetchWithRetry('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      }),
    });

    const parsed = GoogleTokenResponseSchema.parse(await res.json());
    return parsed.access_token;
  } catch (err) {
    if (isTokenExpiredHttpError(err)) {
      throw new CredentialExpiredError(
        `Google OAuth refresh token expired or revoked: ${(err as Error).message}`
      );
    }
    throw err;
  }
}

export async function exchangeServiceAccountAccessToken(
  serviceAccount: ServiceAccountJson,
  scopes: string[],
  externalCache?: TokenCacheAdapter
): Promise<string> {
  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    return 'mock-service-account-access-token';
  }

  const cacheKey = `google_sa:${serviceAccount.client_email}:${scopes.join(',')}`;
  const nowMs = Date.now();
  const refreshBufferMs = 5 * 60 * 1000;

  const memHit = memoryTokenCache.get(cacheKey);
  if (memHit && memHit.expiresAtMs - refreshBufferMs > nowMs) {
    return memHit.accessToken;
  }

  if (externalCache) {
    const extHit = await externalCache.get(cacheKey);
    if (extHit) return extHit;
  }

  const assertion = signGoogleServiceAccountJwt(serviceAccount, scopes);

  try {
    const res = await fetchWithRetry(serviceAccount.token_uri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
    });

    const parsed = GoogleTokenResponseSchema.parse(await res.json());
    const expiresInSec = parsed.expires_in ?? 3600;
    const expiresAtMs = nowMs + expiresInSec * 1000;

    memoryTokenCache.set(cacheKey, {
      accessToken: parsed.access_token,
      expiresAtMs,
    });

    if (externalCache) {
      const ttl = Math.max(60, expiresInSec - 300);
      await externalCache.set(cacheKey, parsed.access_token, ttl);
    }

    return parsed.access_token;
  } catch (err) {
    if (isTokenExpiredHttpError(err)) {
      throw new CredentialExpiredError(
        `Google Service Account token exchange failed: ${(err as Error).message}`
      );
    }
    throw err;
  }
}

export type ProjectCredentialProvider =
  | 'google_gsc'
  | 'google_ga4'
  | 'bing_webmaster';

export type ResolvedProjectCredential =
  | {
      source: 'project' | 'agency';
      provider: ProjectCredentialProvider;
      authType: 'oauth' | 'service_account';
      accessToken: string;
      refreshToken?: string;
      integrationId?: string;
      agencyIntegrationId?: string;
    }
  | {
      source: 'project' | 'agency';
      provider: 'bing_webmaster';
      authType: 'api_key';
      apiKey: string;
      bingAuthMode: 'apikey';
      integrationId?: string;
      agencyIntegrationId?: string;
    };

export interface ResolveCredentialDeps {
  db?: Database;
  tokenCache?: TokenCacheAdapter;
  preloadedProject?: {
    id: string;
    googleAgencyIntegrationId?: string | null;
    bingAgencyIntegrationId?: string | null;
  };
  preloadedProjectIntegrations?: Array<{
    id: string;
    provider: string;
    encryptedRefreshToken: string;
    encryptionIv: string;
    encryptionAuthTag: string;
  }>;
}

/**
 * Resolves runtime credentials for a project:
 *   1. Checks per-project `project_integrations` override first (backwards compatibility).
 *   2. Falls back to linked `agency_integrations` (`google_agency_integration_id` / `bing_agency_integration_id`).
 *   3. Marks `status = 'expired'` automatically if Google returns `invalid_grant` / `401`.
 */
export async function resolveProjectCredential(
  projectId: string,
  provider: ProjectCredentialProvider,
  deps: ResolveCredentialDeps = {}
): Promise<ResolvedProjectCredential | null> {
  const db = deps.db ?? getAdminDb();

  // Step 1: Per-project override check
  const projectInt = deps.preloadedProjectIntegrations
    ? deps.preloadedProjectIntegrations.find((i) => i.provider === provider)
    : (
        await db
          .select()
          .from(projectIntegrations)
          .where(
            and(
              eq(projectIntegrations.projectId, projectId),
              eq(projectIntegrations.provider, provider)
            )
          )
          .limit(1)
      )[0];

  if (projectInt) {
    const secret = decryptSecret({
      encryptedRefreshToken: projectInt.encryptedRefreshToken,
      encryptionIv: projectInt.encryptionIv,
      encryptionAuthTag: projectInt.encryptionAuthTag,
    });

    if (provider === 'bing_webmaster') {
      return {
        source: 'project',
        provider: 'bing_webmaster',
        authType: 'api_key',
        apiKey: secret,
        bingAuthMode: 'apikey',
        integrationId: projectInt.id,
      };
    }

    try {
      const accessToken = await refreshGoogleOAuthAccessToken(secret);
      return {
        source: 'project',
        provider,
        authType: 'oauth',
        accessToken,
        refreshToken: secret,
        integrationId: projectInt.id,
      };
    } catch (err) {
      if (err instanceof CredentialExpiredError) {
        await db
          .update(projectIntegrations)
          .set({
            status: 'expired',
            lastError: err.message.slice(0, 500),
            updatedAt: new Date(),
          })
          .where(eq(projectIntegrations.id, projectInt.id));
      }
      throw err;
    }
  }

  // Step 2: Shared agency_integrations fallback via FK on projects
  const project =
    deps.preloadedProject ??
    (
      await db
        .select({
          id: projects.id,
          googleAgencyIntegrationId: projects.googleAgencyIntegrationId,
          bingAgencyIntegrationId: projects.bingAgencyIntegrationId,
        })
        .from(projects)
        .where(eq(projects.id, projectId))
        .limit(1)
    )[0];

  if (!project) return null;

  const agencyIntegrationId =
    provider === 'bing_webmaster'
      ? project.bingAgencyIntegrationId
      : project.googleAgencyIntegrationId;

  if (!agencyIntegrationId) return null;

  const [agencyRow] = await db
    .select()
    .from(agencyIntegrations)
    .where(eq(agencyIntegrations.id, agencyIntegrationId))
    .limit(1);

  if (!agencyRow) return null;

  const decryptedSecret = decryptSecret({
    encryptedRefreshToken: agencyRow.encryptedSecret,
    encryptionIv: agencyRow.encryptionIv,
    encryptionAuthTag: agencyRow.encryptionAuthTag,
  });

  if (provider === 'bing_webmaster') {
    return {
      source: 'agency',
      provider: 'bing_webmaster',
      authType: 'api_key',
      apiKey: decryptedSecret,
      bingAuthMode: 'apikey',
      agencyIntegrationId: agencyRow.id,
    };
  }

  try {
    if (agencyRow.authType === 'service_account') {
      const sa = ServiceAccountJsonSchema.parse(JSON.parse(decryptedSecret));
      const accessToken = await exchangeServiceAccountAccessToken(
        sa,
        [
          'https://www.googleapis.com/auth/webmasters.readonly',
          'https://www.googleapis.com/auth/analytics.readonly',
        ],
        deps.tokenCache
      );
      return {
        source: 'agency',
        provider,
        authType: 'service_account',
        accessToken,
        agencyIntegrationId: agencyRow.id,
      };
    }

    const accessToken = await refreshGoogleOAuthAccessToken(decryptedSecret);
    return {
      source: 'agency',
      provider,
      authType: 'oauth',
      accessToken,
      refreshToken: decryptedSecret,
      agencyIntegrationId: agencyRow.id,
    };
  } catch (err) {
    if (err instanceof CredentialExpiredError) {
      await db
        .update(agencyIntegrations)
        .set({
          status: 'expired',
          updatedAt: new Date(),
        })
        .where(eq(agencyIntegrations.id, agencyRow.id));
    }
    throw err;
  }
}

export interface ListedGoogleProperties {
  ga4Available: boolean;
  ga4Error?: string;
  gscSites: Array<{ siteUrl: string; permissionLevel: string }>;
  ga4Properties: Array<{
    propertyId: string;
    displayName: string;
    accountName: string;
  }>;
}

/**
 * Lists accessible Search Console sites and GA4 properties for a shared or
 * per-project Google credential. Gracefully tolerates Analytics Admin API 403.
 */
export async function listGoogleProperties(credential: {
  authType: 'oauth' | 'service_account';
  secret: string;
}): Promise<ListedGoogleProperties> {
  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    return {
      ga4Available: true,
      gscSites: [
        { siteUrl: 'sc-domain:acmedental.example.com', permissionLevel: 'siteOwner' },
        { siteUrl: 'https://beta.example.com/', permissionLevel: 'siteFullUser' },
      ],
      ga4Properties: [
        {
          propertyId: 'properties/1010101',
          displayName: 'Acme Dental — GA4',
          accountName: 'Agency Master Account',
        },
        {
          propertyId: 'properties/2020202',
          displayName: 'Beta Client — GA4',
          accountName: 'Agency Master Account',
        },
      ],
    };
  }

  let accessToken: string;
  if (credential.authType === 'service_account') {
    const sa = ServiceAccountJsonSchema.parse(JSON.parse(credential.secret));
    accessToken = await exchangeServiceAccountAccessToken(sa, [
      'https://www.googleapis.com/auth/webmasters.readonly',
      'https://www.googleapis.com/auth/analytics.readonly',
    ]);
  } else {
    accessToken = await refreshGoogleOAuthAccessToken(credential.secret);
  }

  const gscRes = await fetchWithRetry(
    'https://www.googleapis.com/webmasters/v3/sites',
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  const gscParsed = GscSitesListResponseSchema.parse(await gscRes.json());

  let ga4Available = true;
  let ga4Error: string | undefined;
  const ga4Properties: ListedGoogleProperties['ga4Properties'] = [];

  try {
    const ga4Res = await fetchWithRetry(
      'https://analyticsadmin.googleapis.com/v1beta/accountSummaries',
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    const ga4Parsed = Ga4AccountSummariesResponseSchema.parse(
      await ga4Res.json()
    );
    for (const acc of ga4Parsed.accountSummaries) {
      for (const prop of acc.propertySummaries) {
        ga4Properties.push({
          propertyId: prop.property,
          displayName: prop.displayName,
          accountName: acc.displayName,
        });
      }
    }
  } catch (err) {
    ga4Available = false;
    ga4Error =
      err instanceof ProviderHttpError && err.status === 403
        ? 'Google Analytics Admin API returned 403 (disabled or lacks permission). Enter GA4 Property ID manually (e.g. properties/123456).'
        : err instanceof Error
          ? err.message
          : 'Unable to list GA4 properties; enter GA4 Property ID manually.';
  }

  return {
    ga4Available,
    ...(ga4Error ? { ga4Error } : {}),
    gscSites: gscParsed.siteEntry,
    ga4Properties,
  };
}

export interface ListedBingSites {
  bingAvailable: boolean;
  sites: Array<{ url: string; isVerified: boolean }>;
  error?: string;
}

/**
 * Lists verified sites from Bing Webmaster Tools using an agency API key.
 */
export async function listBingSites(apiKey: string): Promise<ListedBingSites> {
  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    return {
      bingAvailable: true,
      sites: [
        { url: 'https://acmedental.example.com/', isVerified: true },
        { url: 'https://beta.example.com/', isVerified: true },
      ],
    };
  }

  try {
    const res = await fetchWithRetry(
      `https://ssl.bing.com/webmaster/api.svc/json/GetUserSites?apikey=${encodeURIComponent(
        apiKey
      )}`,
      { method: 'GET', headers: { Accept: 'application/json' } }
    );
    const parsed = BingUserSitesResponseSchema.parse(await res.json());
    return {
      bingAvailable: true,
      sites: parsed.d.map((s) => ({
        url: s.Url,
        isVerified: s.IsVerified ?? true,
      })),
    };
  } catch (err) {
    return {
      bingAvailable: false,
      sites: [],
      error:
        err instanceof Error
          ? err.message
          : 'Unable to list Bing sites; enter site URL manually.',
    };
  }
}
