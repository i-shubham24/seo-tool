import { NextResponse } from 'next/server';
import { resolveGeminiApiKeys } from '@seo/ai';
import { handleApiError, requireSuperAdmin } from '@/lib/rbac';

export const dynamic = 'force-dynamic';

/**
 * GET /api/security/status
 * Strictly restricted to agency_super_admin (returns 401 unauthenticated, 403 otherwise).
 * Reports sanitized Gemini-only AI availability booleans without leaking any API keys.
 */
export async function GET(req: Request) {
  try {
    const ctx = await requireSuperAdmin(req);
    const poolKeys = resolveGeminiApiKeys(process.env, {
      suite: 'security',
      forceVendor: 'google',
    });
    const dedicatedCount = [
      ...(process.env.SECURITY_GEMINI_API_KEYS?.split(',') ?? []),
      process.env.SECURITY_GEMINI_API_KEY ?? '',
    ]
      .map((s) => s.trim())
      .filter(Boolean).length;

    return NextResponse.json({
      ok: true,
      suite: 'security',
      role: ctx.role,
      orgId: ctx.orgId,
      aiPolicy: 'gemini-only',
      anthropicBlocked: true,
      geminiConfigured: poolKeys.length > 0,
      geminiKeyCount: poolKeys.length,
      dedicatedSecurityKeyConfigured: dedicatedCount > 0,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
