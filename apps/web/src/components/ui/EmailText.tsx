'use client';

import { useSyncExternalStore } from 'react';

const subscribe = () => () => {};

/**
 * Shows an email address only after the page has loaded in the browser. Cloudflare's Email
 * Obfuscation rewrites addresses in server HTML into "[email protected]" links, which makes
 * React throw a hydration error (#418). Rendering the address client-side leaves nothing for
 * Cloudflare to rewrite.
 */
export function EmailText({ email, className }: { email: string; className?: string }) {
  const inBrowser = useSyncExternalStore(subscribe, () => true, () => false);
  return (
    <span className={className} suppressHydrationWarning>
      {inBrowser ? email : '\u00a0'}
    </span>
  );
}
