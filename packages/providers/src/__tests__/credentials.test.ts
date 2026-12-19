import { createVerify, generateKeyPairSync } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decryptSecret, encryptSecret } from '@seo/db/crypto';
import type { Database } from '@seo/db';
import {
  clearGoogleTokenMemoryCache,
  CredentialExpiredError,
  exchangeServiceAccountAccessToken,
  listBingSites,
  listGoogleProperties,
  resolveProjectCredential,
  ServiceAccountJsonSchema,
  signGoogleServiceAccountJwt,
} from '../free/credentials.js';

const MASTER_KEY =
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

describe('Shared Agency Integration Credentials & Property Listers', () => {
  beforeEach(() => {
    process.env.ENCRYPTION_MASTER_KEY = MASTER_KEY;
    delete process.env.MOCK_FREE_PROVIDERS;
    clearGoogleTokenMemoryCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.MOCK_FREE_PROVIDERS;
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
  });

  it('validates Service Account JSON with Zod and encrypts/decrypts round-trip via AES-256-GCM', () => {
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const parsed = ServiceAccountJsonSchema.parse({
      type: 'service_account',
      project_id: 'seo-agency-prod',
      private_key_id: 'key-1',
      private_key: privateKey,
      client_email: 'seo-bot@seo-agency-prod.iam.gserviceaccount.com',
      token_uri: 'https://oauth2.googleapis.com/token',
    });

    const encrypted = encryptSecret(JSON.stringify(parsed));
    const decrypted = JSON.parse(decryptSecret(encrypted));
    expect(decrypted.client_email).toBe(parsed.client_email);

    expect(() =>
      ServiceAccountJsonSchema.parse({
        type: 'authorized_user',
        client_email: 'bad',
        private_key: 'not-a-pem',
      })
    ).toThrow();
  });

  it('signs a valid RS256 Google Service Account JWT and caches exchanged access token', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const sa = ServiceAccountJsonSchema.parse({
      type: 'service_account',
      private_key_id: 'kid-abc',
      private_key: privateKey,
      client_email: 'agency-sa@demo.iam.gserviceaccount.com',
      token_uri: 'https://oauth2.googleapis.com/token',
    });

    const jwt = signGoogleServiceAccountJwt(
      sa,
      ['https://www.googleapis.com/auth/webmasters.readonly'],
      1765980000
    );
    const parts = jwt.split('.');
    expect(parts).toHaveLength(3);

    const header = JSON.parse(Buffer.from(parts[0]!, 'base64url').toString('utf8'));
    const payload = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8'));
    expect(header).toEqual({ alg: 'RS256', typ: 'JWT', kid: 'kid-abc' });
    expect(payload.iss).toBe(sa.client_email);
    expect(payload.exp - payload.iat).toBe(3600);

    const verifier = createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    expect(verifier.verify(publicKey, Buffer.from(parts[2]!, 'base64url'))).toBe(true);

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ access_token: 'sa-access-token-1', expires_in: 3600 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const first = await exchangeServiceAccountAccessToken(sa, [
      'https://www.googleapis.com/auth/webmasters.readonly',
    ]);
    const second = await exchangeServiceAccountAccessToken(sa, [
      'https://www.googleapis.com/auth/webmasters.readonly',
    ]);

    expect(first).toBe('sa-access-token-1');
    expect(second).toBe('sa-access-token-1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('prefers per-project project_integrations override before falling back to shared agency_integrations', async () => {
    process.env.MOCK_FREE_PROVIDERS = 'true';
    const overrideEnc = encryptSecret('1//project-override-refresh');
    const sharedSaEnc = encryptSecret(
      JSON.stringify({
        type: 'service_account',
        private_key: '-----BEGIN PRIVATE KEY-----\nabcdef1234567890abcdef1234567890\n-----END PRIVATE KEY-----',
        client_email: 'shared@agency.iam.gserviceaccount.com',
        token_uri: 'https://oauth2.googleapis.com/token',
      })
    );
    const sharedBingEnc = encryptSecret('bing-agency-secret-key');

    const projectId = '11111111-1111-4111-8111-111111111111';
    const sharedGoogleId = '99999999-9999-4999-8999-999999999991';
    const sharedBingId = '99999999-9999-4999-8999-999999999992';

    const fakeDb = {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [],
          }),
        }),
      }),
    } as unknown as Database;

    // 1. Project WITH per-project GSC override uses 'project' source
    const overrideRes = await resolveProjectCredential(projectId, 'google_gsc', {
      db: fakeDb,
      preloadedProject: {
        id: projectId,
        googleAgencyIntegrationId: sharedGoogleId,
        bingAgencyIntegrationId: sharedBingId,
      },
      preloadedProjectIntegrations: [
        {
          id: 'proj-int-1',
          provider: 'google_gsc',
          ...overrideEnc,
        },
      ],
    });
    expect(overrideRes?.source).toBe('project');
    expect(overrideRes?.integrationId).toBe('proj-int-1');

    // 2. Project WITHOUT override falls back to shared agency Service Account & Bing key
    const sharedDb = {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [
              {
                id: sharedGoogleId,
                provider: 'google',
                authType: 'service_account',
                encryptedSecret: sharedSaEnc.encryptedRefreshToken,
                encryptionIv: sharedSaEnc.encryptionIv,
                encryptionAuthTag: sharedSaEnc.encryptionAuthTag,
              },
            ],
          }),
        }),
      }),
    } as unknown as Database;

    const sharedGa4 = await resolveProjectCredential(projectId, 'google_ga4', {
      db: sharedDb,
      preloadedProject: {
        id: projectId,
        googleAgencyIntegrationId: sharedGoogleId,
        bingAgencyIntegrationId: sharedBingId,
      },
      preloadedProjectIntegrations: [],
    });
    expect(sharedGa4?.source).toBe('agency');
    expect(sharedGa4?.authType).toBe('service_account');
    expect(sharedGa4?.agencyIntegrationId).toBe(sharedGoogleId);

    const sharedBingDb = {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [
              {
                id: sharedBingId,
                provider: 'bing',
                authType: 'api_key',
                encryptedSecret: sharedBingEnc.encryptedRefreshToken,
                encryptionIv: sharedBingEnc.encryptionIv,
                encryptionAuthTag: sharedBingEnc.encryptionAuthTag,
              },
            ],
          }),
        }),
      }),
    } as unknown as Database;

    const bingRes = await resolveProjectCredential(projectId, 'bing_webmaster', {
      db: sharedBingDb,
      preloadedProject: {
        id: projectId,
        googleAgencyIntegrationId: sharedGoogleId,
        bingAgencyIntegrationId: sharedBingId,
      },
      preloadedProjectIntegrations: [],
    });
    expect(bingRes?.source).toBe('agency');
    expect(bingRes?.authType).toBe('api_key');
    if (bingRes?.authType === 'api_key') {
      expect(bingRes.apiKey).toBe('bing-agency-secret-key');
    }
  });

  it('marks agency_integrations.status = expired when Google returns invalid_grant', async () => {
    process.env.GOOGLE_CLIENT_ID = 'gid';
    process.env.GOOGLE_CLIENT_SECRET = 'gsec';

    const encOAuth = encryptSecret('1//revoked-token');
    const sharedGoogleId = '99999999-9999-4999-8999-999999999991';
    const updates: Array<Record<string, unknown>> = [];

    const db = {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [
              {
                id: sharedGoogleId,
                provider: 'google',
                authType: 'oauth',
                encryptedSecret: encOAuth.encryptedRefreshToken,
                encryptionIv: encOAuth.encryptionIv,
                encryptionAuthTag: encOAuth.encryptionAuthTag,
              },
            ],
          }),
        }),
      }),
      update: () => ({
        set: (vals: Record<string, unknown>) => {
          updates.push(vals);
          return {
            where: async () => [],
          };
        },
      }),
    } as unknown as Database;

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })
    );

    await expect(
      resolveProjectCredential('11111111-1111-4111-8111-111111111111', 'google_gsc', {
        db,
        preloadedProject: {
          id: '11111111-1111-4111-8111-111111111111',
          googleAgencyIntegrationId: sharedGoogleId,
          bingAgencyIntegrationId: null,
        },
        preloadedProjectIntegrations: [],
      })
    ).rejects.toThrow(CredentialExpiredError);

    expect(updates[0]?.status).toBe('expired');
  });

  it('lists GSC sites gracefully even when Google Analytics Admin API returns 403', async () => {
    process.env.GOOGLE_CLIENT_ID = 'gid';
    process.env.GOOGLE_CLIENT_SECRET = 'gsec';

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ access_token: 'tok-123' }), { status: 200 });
      }
      if (url.includes('webmasters/v3/sites')) {
        return new Response(
          JSON.stringify({
            siteEntry: [{ siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner' }],
          }),
          { status: 200 }
        );
      }
      if (url.includes('analyticsadmin.googleapis.com')) {
        return new Response('Analytics Admin API has not been used in project', { status: 403 });
      }
      if (url.includes('GetUserSites')) {
        return new Response('Unauthorized', { status: 401 });
      }
      return new Response('Not found', { status: 404 });
    });

    const props = await listGoogleProperties({
      authType: 'oauth',
      secret: '1//valid-refresh-token',
    });

    expect(props.gscSites).toHaveLength(1);
    expect(props.gscSites[0]?.siteUrl).toBe('sc-domain:example.com');
    expect(props.ga4Available).toBe(false);
    expect(props.ga4Properties).toEqual([]);
    expect(props.ga4Error).toContain('403');

    const bingRes = await listBingSites('bad-bing-key');
    expect(bingRes.bingAvailable).toBe(false);
    expect(bingRes.sites).toEqual([]);
  });
});
