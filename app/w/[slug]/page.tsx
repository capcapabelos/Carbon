// app/w/[slug]/page.tsx
/**
 * Workspace deep link — `/w/<slug>`.
 *
 * Acts as a "jump to workspace" entry point for share links, notifications,
 * and invites. Validates that the caller is a member of the target workspace
 * (otherwise falls back to their current dashboard), then hands off to a
 * client component that switches Clerk's active organization cookie and
 * redirects to `/dashboard`.
 *
 * Why two components:
 *   - Server half: authoritative membership check via Supabase admin (our
 *     source of truth for `workspaces.slug` ↔ `clerk_org_id`). Avoids the
 *     paginated `useOrganizationList` dance on the client.
 *   - Client half: `setActive({ organization })` mutates a browser cookie
 *     and is client-only. It must run in the user's browser to stick.
 *
 * Middleware already protects `/w/(.*)` because it's not in `isPublicRoute`,
 * so an unauthenticated hit bounces through Clerk's sign-in flow first and
 * lands back here.
 */

import { auth } from '@clerk/nextjs/server';
import { redirect } from 'next/navigation';
import supabaseAdmin from '@/lib/db/client';
import ClientActivator from './ClientActivator';

export const dynamic = 'force-dynamic';

interface PageProps {
  params: Promise<{ slug: string }>;
}

export default async function WorkspaceDeepLinkPage({ params }: PageProps) {
  const { slug } = await params;
  const { userId } = await auth();

  // Middleware should have kicked unauth users to sign-in already; this is
  // defence-in-depth in case the matcher config drifts.
  if (!userId) {
    redirect(`/sign-in?redirect_url=${encodeURIComponent(`/w/${slug}`)}`);
  }

  // Resolve slug → Clerk org id, AND verify the caller is a member. A
  // single JOIN keeps the check atomic: a workspace with no matching
  // membership row for this user returns no rows.
  const { data, error } = await supabaseAdmin
    .from('workspaces')
    .select('clerk_org_id, workspace_members!inner(user_id)')
    .eq('slug', slug)
    .is('deleted_at', null)
    .eq('workspace_members.user_id', userId)
    .maybeSingle();

  if (error || !data?.clerk_org_id) {
    // Not a member (or slug doesn't exist). Don't leak which — just send
    // them to their current dashboard (the legacy stub resolves their own
    // active-org slug).
    redirect('/dashboard');
  }

  return <ClientActivator clerkOrgId={data.clerk_org_id} slug={slug} />;
}
