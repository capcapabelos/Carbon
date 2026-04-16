// app/w/[slug]/ClientActivator.tsx
/**
 * Thin client-side half of the `/w/<slug>` deep link. The server component
 * has already validated that the caller is a member of the target org;
 * this component's only job is to:
 *
 *   1. Flip Clerk's active-organization cookie to that org (must happen
 *      in the browser — `setActive` mutates client state).
 *   2. Hard-navigate to `/<slug>/dashboard`. We use `window.location.assign`
 *      (not `router.replace`) so the destination request ships the fresh
 *      `__session` cookie Clerk just wrote — a client-side router push
 *      can race the cookie and cause the layout guard at
 *      `app/(app)/[slug]/layout.tsx` to see the old orgId and redirect
 *      back here, creating a loop.
 *
 * Visible for only a fraction of a second. No loading UI, no branding —
 * intentionally invisible so deep-link clicks feel instant.
 */

'use client';

import { useEffect } from 'react';
import { useOrganizationList } from '@clerk/nextjs';
import { buildWorkspacePath } from '@/lib/workspace/url';

export default function ClientActivator({
  clerkOrgId,
  slug,
}: {
  clerkOrgId: string;
  slug: string;
}) {
  const { isLoaded, setActive } = useOrganizationList();

  useEffect(() => {
    if (!isLoaded || !setActive) return;
    let cancelled = false;
    (async () => {
      try {
        await setActive({ organization: clerkOrgId });
      } finally {
        if (!cancelled) {
          window.location.assign(buildWorkspacePath(slug, '/dashboard'));
        }
      }
    })();
    return () => { cancelled = true; };
  }, [isLoaded, setActive, clerkOrgId, slug]);

  return null;
}
