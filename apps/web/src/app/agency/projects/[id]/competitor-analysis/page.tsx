import { notFound } from 'next/navigation';
import { AuthError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';
import { loadCompetitorIntel } from '@/lib/competitor-intel';
import { CompetitorIntelClient } from '@/components/competitor-intel/CompetitorIntelClient';

export const dynamic = 'force-dynamic';

export default async function AgencyCompetitorAnalysisPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const parsed = uuidParamSchema.safeParse(id);
  if (!parsed.success) notFound();

  const ctx = await requireAgencyRole();
  let view;
  try {
    view = await loadCompetitorIntel(ctx, parsed.data);
  } catch (err) {
    if (err instanceof AuthError && err.status === 404) notFound();
    throw err;
  }

  return (
    <CompetitorIntelClient
      user={{ name: ctx.user.name, email: ctx.user.email, role: ctx.role }}
      organization={ctx.organization}
      initialView={view}
    />
  );
}
