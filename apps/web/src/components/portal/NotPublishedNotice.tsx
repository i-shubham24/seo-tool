'use client';

import { Clock } from 'lucide-react';
import { AppShell } from '@/components/shell/AppShell';
import type { AppRole } from '@seo/db/schema';

/** Shown in the client portal until the agency publishes results for this project (spec 14). */
export function NotPublishedNotice({
  user,
  organization,
  projectId,
  projectName,
}: {
  user: { name: string; email: string; role: AppRole };
  organization: { id: string; name: string; whiteLabelLogoUrl: string | null; primaryColor: string | null };
  projectId: string;
  projectName: string;
}) {
  return (
    <AppShell
      mode="portal"
      brandName={organization.name}
      logoUrl={organization.whiteLabelLogoUrl}
      primaryColor={organization.primaryColor || '#E85D3F'}
      user={user}
      activeOrgId={organization.id}
      defaultProjectId={projectId}
    >
      <div className="max-w-xl mx-auto mt-16 text-center bg-white border border-[#E6E8EC] rounded-2xl p-8">
        <Clock className="w-8 h-8 mx-auto text-[#9CA3AF]" />
        <h1 className="mt-3 text-lg font-semibold text-[#111827]">Results for {projectName} are on the way</h1>
        <p className="mt-2 text-sm text-[#4B5563]">
          Your SEO team has not published results for this project yet. You will see the overview, site health and page
          checks here as soon as they do.
        </p>
      </div>
    </AppShell>
  );
}
