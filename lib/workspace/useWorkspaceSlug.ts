'use client';

import { useParams } from 'next/navigation';

/**
 * Read the active workspace slug from the URL. Must be used inside a route
 * under `/[slug]/...` — throws otherwise so missing slug bugs fail loud
 * instead of silently fetching the wrong tenant.
 *
 * The slug in the URL is the authoritative identifier for the active
 * workspace on the client. The layout guard at `app/(app)/[slug]/layout.tsx`
 * verifies it matches the Clerk session's orgId before rendering, so any
 * component downstream can trust this value.
 */
export function useWorkspaceSlug(): string {
  const params = useParams<{ slug?: string }>();
  const slug = params?.slug;
  if (!slug || typeof slug !== 'string') {
    throw new Error(
      'useWorkspaceSlug() was called outside a /[slug] route. ' +
      'Use it only inside app/(app)/[slug]/**',
    );
  }
  return slug;
}

/**
 * Variant that returns `null` instead of throwing when called outside a
 * slug route. Use when the caller may render in both workspace and
 * non-workspace contexts (e.g. a shared header).
 */
export function useWorkspaceSlugOptional(): string | null {
  const params = useParams<{ slug?: string }>();
  const slug = params?.slug;
  return typeof slug === 'string' && slug.length > 0 ? slug : null;
}
