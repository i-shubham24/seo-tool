import { z } from 'zod';

export function normalizeDomain(input: string): string {
  const trimmed = input.trim().toLowerCase();
  const withoutProtocol = trimmed.replace(/^https?:\/\//, '');
  const hostOnly = (withoutProtocol.split('/')[0] ?? '').split(':')[0] ?? '';
  return hostOnly.replace(/^www\./, '');
}

export function normalizeKeyword(input: string): string {
  return input.trim().toLowerCase().replace(/\s+/g, ' ');
}

export const uuidParamSchema = z.string().uuid('Invalid project ID');

export const createOrganizationSchema = z.object({
  name: z.string().min(2).max(120),
  slug: z
    .string()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9-]+$/, 'Slug must be lowercase alphanumeric with hyphens'),
  whiteLabelLogoUrl: z.string().url().nullable().optional(),
  primaryColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Must be a 6-digit hex color')
    .default('#4361EE'),
  monthlyApiBudgetCents: z.number().int().min(0).max(1_000_000).default(500),
});

export const updateOrganizationSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(2).max(120).optional(),
  whiteLabelLogoUrl: z.string().url().nullable().optional(),
  primaryColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  monthlyApiBudgetCents: z.number().int().min(0).max(1_000_000).optional(),
  isArchived: z.boolean().optional(),
});

export const createProjectSchema = z.object({
  /** Existing client to add the website to. Omit and set `newClient` to create a client named after the project. */
  organizationId: z.string().min(1).optional(),
  newClient: z.boolean().optional(),
  name: z.string().min(2).max(120),
  domain: z.string().min(3).max(255),
  gscPropertyUri: z.string().max(255).nullable().optional(),
  ga4PropertyId: z.string().max(120).nullable().optional(),
  bingSiteUrl: z.string().max(255).nullable().optional(),
  targetCountry: z
    .string()
    .length(2)
    .transform((v) => v.toUpperCase())
    .default('US'),
  targetLanguage: z
    .string()
    .min(2)
    .max(10)
    .transform((v) => v.toLowerCase())
    .default('en'),
}).refine((v) => Boolean(v.organizationId) !== Boolean(v.newClient), {
  message: 'Choose an existing client or a new client',
  path: ['organizationId'],
});

export const addCompetitorSchema = z.object({
  competitorDomain: z.string().min(3).max(255),
});

export const deleteByIdSchema = z.object({
  id: z.string().uuid(),
});

export const addKeywordSchema = z.object({
  keyword: z.string().min(1).max(200),
  country: z
    .string()
    .length(2)
    .transform((v) => v.toUpperCase())
    .default('US'),
  language: z
    .string()
    .min(2)
    .max(10)
    .transform((v) => v.toLowerCase())
    .default('en'),
  device: z.enum(['desktop', 'mobile']).default('desktop'),
  trackFrequency: z.enum(['daily', 'weekly', 'biweekly', 'monthly']).default('weekly'),
  /** Optional city for local results, e.g. "Melbourne,Victoria,Australia". */
  locationName: z
    .string()
    .trim()
    .min(2)
    .max(120)
    .regex(/^[\p{L}\p{N} .,'-]+$/u, 'Use letters, commas and spaces, e.g. Melbourne,Victoria,Australia')
    .optional()
    .nullable(),
  maxDepth: z
    .union([z.literal(10), z.literal(20), z.literal(50), z.literal(100)])
    .default(20),
  isPriority: z.boolean().default(false),
});

// ---------------------------------------------------------------------------
// Access & logins (super admin) and own-password change
// ---------------------------------------------------------------------------

/** Matches Better Auth's default limits so a password set here always works at sign-in. */
export const passwordSchema = z
  .string()
  .min(8, 'Use at least 8 characters')
  .max(128, 'Use at most 128 characters');

export const CLIENT_LOGIN_ROLES = ['client_admin', 'client_viewer'] as const;

export const createClientLoginSchema = z
  .object({
    organizationId: z.string().min(1).max(64),
    name: z.string().trim().min(1, 'Enter a name').max(120),
    email: z.string().trim().toLowerCase().email('Enter a valid email').max(254),
    password: passwordSchema,
    role: z.enum(CLIENT_LOGIN_ROLES),
    projectIds: z.array(z.string().uuid()).max(200).default([]),
  })
  .refine((v) => v.role !== 'client_viewer' || v.projectIds.length > 0, {
    message: 'Pick at least one project for a viewer',
    path: ['projectIds'],
  });

export const updateClientLoginSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('reset_password'),
    organizationId: z.string().min(1).max(64),
    userId: z.string().min(1).max(64),
    password: passwordSchema,
  }),
  z.object({
    action: z.literal('set_projects'),
    organizationId: z.string().min(1).max(64),
    userId: z.string().min(1).max(64),
    projectIds: z.array(z.string().uuid()).min(1, 'Pick at least one project').max(200),
  }),
]);

export const removeClientLoginSchema = z.object({
  organizationId: z.string().min(1).max(64),
  userId: z.string().min(1).max(64),
});

export const changeOwnPasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Enter the current password').max(128),
  newPassword: passwordSchema,
  signOutOthers: z.boolean().default(false),
});

/** Removing a project: the user must type the project name to confirm. */
export const deleteProjectSchema = z.object({
  projectId: z.string().uuid(),
  confirmName: z.string().trim().min(1, 'Type the project name to confirm').max(200),
});
