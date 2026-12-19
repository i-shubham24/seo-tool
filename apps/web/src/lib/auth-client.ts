'use client';

import { createAuthClient } from 'better-auth/react';
import { organizationClient } from 'better-auth/client/plugins';
import { ac, orgRoles } from './auth-permissions';

export const authClient = createAuthClient({
  baseURL: process.env.NEXT_PUBLIC_APP_URL ?? '',
  plugins: [
    organizationClient({
      ac,
      roles: orgRoles,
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
            },
            monthlyApiBudgetCents: {
              type: 'number',
              required: false,
            },
            isArchived: {
              type: 'boolean',
              required: false,
            },
          },
        },
      },
    }),
  ],
});
