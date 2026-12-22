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
    .default('#E85D3F'),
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
  organizationId: z.string().min(1),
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
