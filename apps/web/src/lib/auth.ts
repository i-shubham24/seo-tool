import { betterAuth } from 'better-auth';
import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { nextCookies } from 'better-auth/next-js';
import { organization } from 'better-auth/plugins';
import { getAppDb } from '@seo/db';
import * as schema from '@seo/db/schema';
import { ac, orgRoles } from './auth-permissions';

export const auth = betterAuth({
  database: drizzleAdapter(getAppDb(), {
    provider: 'pg',
    schema,
  }),
  secret:
    process.env.BETTER_AUTH_SECRET ??
    'dev-only-fallback-secret-change-in-env-min-32-chars',
  baseURL: process.env.BETTER_AUTH_URL ?? 'http://localhost:3000',
  // Accept sign-ins from the public tunnel URL and local development at the same time.
  trustedOrigins: [
    ...new Set(
      [process.env.BETTER_AUTH_URL, process.env.APP_URL, 'http://localhost:3000']
        .concat((process.env.BETTER_AUTH_TRUSTED_ORIGINS ?? '').split(','))
        .map((o) => o?.trim())
        .filter((o): o is string => Boolean(o))
    ),
  ],
  emailAndPassword: {
    enabled: true,
  },
  plugins: [
    organization({
      ac,
      roles: orgRoles,
      creatorRole: 'agency_super_admin',
      allowUserToCreateOrganization: false,
      schema: {
        organization: {
          additionalFields: {
            whiteLabelLogoUrl: {
              type: 'string',
              required: false,
            },
            primaryColor: {
              type: 'string',
              required: false,
              defaultValue: '#18181b',
            },
            monthlyApiBudgetCents: {
              type: 'number',
              required: false,
              defaultValue: 500,
            },
            isArchived: {
              type: 'boolean',
              required: false,
              defaultValue: false,
            },
          },
        },
      },
    }),
    nextCookies(),
  ],
});
