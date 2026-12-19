import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { withTenantContext } from '@seo/db';
import { vOrgMonthlyApiSpend } from '@seo/db/schema';
import { handleApiError, requireAgencyRole } from '@/lib/rbac';

export async function GET(req: Request) {
  try {
    const ctx = await requireAgencyRole(req);
    const [spend] = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      (tx) =>
        tx
          .select()
          .from(vOrgMonthlyApiSpend)
          .where(eq(vOrgMonthlyApiSpend.organizationId, ctx.orgId))
    );

    return NextResponse.json({
      budget: spend ?? {
        organizationId: ctx.orgId,
        organizationName: ctx.organization.name,
        budgetMicroUsd: ctx.organization.monthlyApiBudgetCents * 10000,
        spentMicroUsd: 0,
        remainingMicroUsd: ctx.organization.monthlyApiBudgetCents * 10000,
        cacheHitsCount: 0,
        paidCallsCount: 0,
        budgetUtilizationPct: '0.00',
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
