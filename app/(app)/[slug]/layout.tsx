// app/(app)/[slug]/layout.tsx
/**
 * Workspace layout guard.
 *
 * Runs on every request to `/<slug>/...`. Authoritative tenant boundary:
 * nothing downstream renders until we've verified that
 *
 *   (a) the slug exists in `workspaces`,
 *   (b) the caller is a member of that workspace, and
 *   (c) the Clerk session's active `orgId` matches the slug's workspace.
 *
 * If (c) mismatches — common race: user changed orgs in another tab, or
 * clicked a deep link before the session cookie caught up — we redirect to
 * `/w/<slug>` which runs `setActive({ organization })` in the browser and
 * hard-navigates back. This is the one place that can emit a redirect loop
 * if something goes wrong, so the membership check is intentionally strict
 * (atomic JOIN, no fallbacks).
 *
 * Failure modes, in order of precedence:
 *   - no userId                    → /sign-in
 *   - slug not found / not member  → notFound() (no leak)
 *   - orgId mismatch               → /w/<slug> (setActive and re-enter)
 *
 * Combined with the API guard (`lib/workspace/guard.ts`) this gives us
 * belt-and-suspenders tenant isolation: the UI can't render the wrong
 * workspace, and the API can't be tricked via a forged header because the
 * header is cross-checked against `auth().orgId`.
 */

import { auth } from '@clerk/nextjs/server';
import { redirect, notFound } from 'next/navigation';
import supabaseAdmin from '@/lib/db/client';
import WorkspaceFetchProvider from './WorkspaceFetchProvider';

export const dynamic = 'force-dynamic';

interface LayoutProps {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}

export default async function WorkspaceLayout({ children, params }: LayoutProps) {
  const { slug } = await params;
  const { userId, orgId } = await auth();

  if (!userId) {
    redirect(`/sign-in?redirect_url=${encodeURIComponent(`/${slug}/dashboard`)}`);
  }

  // Atomic check: workspace with this slug AND caller is a member. The
  // inner join on `workspace_members` means "no rows" covers both "slug
  // doesn't exist" and "user isn't a member" — we don't distinguish in
  // the response to avoid leaking workspace existence.
  const { data, error } = await supabaseAdmin
    .from('workspaces')
    .select('clerk_org_id, workspace_members!inner(user_id)')
    .eq('slug', slug)
    .is('deleted_at', null)
    .eq('workspace_members.user_id', userId)
    .maybeSingle();

  if (error || !data?.clerk_org_id) {
    notFound();
  }

  // Session's active org doesn't match the URL's workspace → bounce through
  // the activator, which flips the cookie and hard-navigates back.
  if (data.clerk_org_id !== orgId) {
    redirect(`/w/${slug}`);
  }

  return <WorkspaceFetchProvider>{children}</WorkspaceFetchProvider>;
}
