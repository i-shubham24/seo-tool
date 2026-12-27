import type { AppRole } from '@seo/db/schema';

export type PlatformSuite = 'seo' | 'security';

export interface ShortcutKeyLike {
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  key: string;
  targetTagName?: string;
  targetIsContentEditable?: boolean;
}

const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

/**
 * Only agency_super_admin may switch into or access the Security Audit Suite.
 * Note: UI checks are strictly convenience; server-side requireSuperAdmin() enforces access.
 */
export function canAccessSecuritySuite(role: AppRole): boolean {
  return role === 'agency_super_admin';
}

/**
 * Matches Ctrl+Shift+S while ignoring editable form controls so users can type safely.
 * Intentionally requires ctrlKey (not metaKey) to avoid intercepting macOS Cmd+Shift+S Save As.
 */
export function isSuiteSwitchShortcut(event: ShortcutKeyLike): boolean {
  if (!event.ctrlKey || event.metaKey || !event.shiftKey || event.altKey) {
    return false;
  }
  if (event.key.toLowerCase() !== 's') {
    return false;
  }
  if (event.targetIsContentEditable) {
    return false;
  }
  if (event.targetTagName && EDITABLE_TAGS.has(event.targetTagName.toUpperCase())) {
    return false;
  }
  return true;
}

/**
 * Computes the navigation destination when toggling between SEO (/agency)
 * and Security (/security), preserving the active project ID when present.
 */
export function getSuiteSwitchTarget(
  pathname: string,
  currentSuite: PlatformSuite,
  selectedProjectId?: string | null
): string {
  const pathProjectMatch = pathname.match(/\/(?:agency|security)\/projects\/([^/?#]+)/);
  const resolvedProjectId = pathProjectMatch?.[1] ?? selectedProjectId ?? null;

  if (currentSuite === 'seo') {
    return resolvedProjectId
      ? `/security?project=${encodeURIComponent(resolvedProjectId)}`
      : '/security';
  }

  return resolvedProjectId
    ? `/agency/projects/${encodeURIComponent(resolvedProjectId)}`
    : '/agency';
}
