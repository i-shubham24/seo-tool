import type { AppRole } from '@seo/db/schema';

/**
 * M10 CMS auto-publish authorization rules. Kept as pure functions so every branch is
 * unit-tested; API routes must call these on the server (never rely on UI hiding).
 */

/** Only agency_super_admin may save, rotate or delete CMS credentials. */
export function canManageCmsCredentials(role: AppRole): boolean {
  return role === 'agency_super_admin';
}

/** Agency staff may view connection metadata and prepare publish payloads. */
export function canUseCmsPublishing(role: AppRole): boolean {
  return role === 'agency_super_admin' || role === 'agency_analyst';
}

export type PublishGateResult =
  | { allowed: true; basis: 'client_approved' | 'super_admin_override' }
  | { allowed: false; status: 403 | 409; reason: string };

/**
 * A live publish is allowed only when:
 *  - the task was approved by a client_admin of the project's organization, or
 *  - an agency_super_admin explicitly confirms an override.
 * Approval recorded by agency staff on the client's behalf does not count.
 */
export function evaluatePublishGate(input: {
  role: AppRole;
  approvalStatus: string;
  approverRole: AppRole | null;
  confirmOverride: boolean;
}): PublishGateResult {
  if (!canUseCmsPublishing(input.role)) {
    return { allowed: false, status: 403, reason: 'Client roles cannot publish to a CMS.' };
  }
  const clientApproved = input.approvalStatus === 'approved' && input.approverRole === 'client_admin';
  if (clientApproved) return { allowed: true, basis: 'client_approved' };

  if (input.role === 'agency_super_admin') {
    if (input.confirmOverride) return { allowed: true, basis: 'super_admin_override' };
    return {
      allowed: false,
      status: 409,
      reason:
        'This change has not been approved by the client admin. Confirm the override to publish anyway.',
    };
  }
  return {
    allowed: false,
    status: 403,
    reason: 'Publishing requires approval from the client admin first.',
  };
}

/** Target URL must be on the project's own domain (www-insensitive, subdomains allowed). */
export function isUrlOnProjectDomain(targetUrl: string, projectDomain: string): boolean {
  try {
    const host = new URL(targetUrl).hostname.toLowerCase().replace(/^www\./, '');
    const domain = projectDomain.toLowerCase().replace(/^www\./, '');
    return host === domain || host.endsWith(`.${domain}`);
  } catch {
    return false;
  }
}
