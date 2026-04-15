// app/w/[slug]/ClientActivator.tsx
/**
 * Thin client-side half of the `/w/<slug>` deep link. The server component
 * has already validated that the caller is a member of the target org;
 * this component's only job is to:
 *
 *   1. Flip Clerk's active-organization cookie to that org (must happen
 *      in the browser — `setActive` mutates client state).
 *   2. Redirect to `/dashboard`, where the rest of the app picks up the
 *      new active org from the Clerk session as usual.
 *
 * Visible for only a fraction of a second. No loading UI, no branding —
 * intentionally invisible so deep-link clicks feel instant.
 */

'use client';

import { useEffect } from 'react';
import { useOrganizationList } from '@clerk/nextjs';
import { useRouter } from 'next/navigation';

export default function ClientActivator({ clerkOrgId }: { clerkOrgId: string }) {
  const { isLoaded, setActive } = useOrganizationList();
  const router = useRouter();

  useEffect(() => {
    if (!isLoaded || !setActive) return;
    let cancelled = false;
    (async () => {
      try {
        await setActive({ organization: clerkOrgId });
      } finally {
        if (!cancelled) router.replace('/dashboard');
      }
    })();
    return () => { cancelled = true; };
  }, [isLoaded, setActive, clerkOrgId, router]);

  return null;
}
