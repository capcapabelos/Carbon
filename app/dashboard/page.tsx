// app/dashboard/page.tsx
/**
 * Legacy `/dashboard` redirect stub.
 *
 * The app moved to path-prefix routing (`/<slug>/dashboard`). This stub
 * resolves the session's active org → slug and 307s forward so bookmarks,
 * email links, and Clerk `afterSignInUrl` keep working. Kept indefinitely —
 * 307 is cheap and slugs can change, so we deliberately don't cache with 301.
 */

import { auth } from '@clerk/nextjs/server';
import { redirect } from 'next/navigation';
import supabaseAdmin from '@/lib/db/client';

export const dynamic = 'force-dynamic';

interface PageProps {
  searchParams: Promise<{ forward?: string }>;
}

// Only allow forwarding to simple in-app paths. Blocks open-redirect tricks
// (protocol-relative URLs, traversal, etc.) since `forward` comes from the
// URL and middleware.
const SAFE_FORWARD = /^\/[A-Za-z0-9/_\-%.]*$/;

export default async function DashboardLegacyRedirect({ searchParams }: PageProps) {
  const { userId, orgId } = await auth();
  if (!userId) redirect('/sign-in?redirect_url=%2Fdashboard');
  // No active org — hand off to landing; user can sign back in or create one.
  if (!orgId) redirect('/');

  const { data } = await supabaseAdmin
    .from('workspaces')
    .select('slug')
    .eq('clerk_org_id', orgId)
    .is('deleted_at', null)
    .maybeSingle();

  if (!data?.slug) redirect('/');

  const sp = await searchParams;
  const raw = sp?.forward ?? '/dashboard';
  const subpath = SAFE_FORWARD.test(raw) && !raw.includes('..') ? raw : '/dashboard';
  redirect(`/${data.slug}${subpath}`);
}
