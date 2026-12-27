'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import type { AppRole } from '@seo/db/schema';
import {
  canAccessSecuritySuite,
  getSuiteSwitchTarget,
  isSuiteSwitchShortcut,
  type PlatformSuite,
} from '@/lib/suite-switcher';

interface SuiteShortcutListenerProps {
  role: AppRole;
  suite: PlatformSuite;
  projectId?: string | null;
}

/**
 * Syncs data-suite on <html> (so portals/modals inherit Claude-orange tokens)
 * and enables Ctrl+Shift+S switching strictly for agency_super_admin sessions.
 */
export function SuiteShortcutListener({
  role,
  suite,
  projectId,
}: SuiteShortcutListenerProps) {
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    const root = document.documentElement;
    if (suite === 'security') {
      root.dataset.suite = 'security';
    } else {
      delete root.dataset.suite;
    }
    return () => {
      if (suite === 'security') {
        delete root.dataset.suite;
      }
    };
  }, [suite]);

  useEffect(() => {
    if (!canAccessSecuritySuite(role)) return;

    function handleKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (
        !isSuiteSwitchShortcut({
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          shiftKey: event.shiftKey,
          altKey: event.altKey,
          key: event.key,
          targetTagName: target?.tagName,
          targetIsContentEditable: Boolean(target?.isContentEditable),
        })
      ) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      const destination = getSuiteSwitchTarget(pathname, suite, projectId);
      router.push(destination);
    }

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => {
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
    };
  }, [pathname, projectId, role, router, suite]);

  return null;
}
