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
import { LANDING_ORIGIN } from '@/lib/workspace/hosts';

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

  const sp = await searchParams;
  const raw = sp?.forward ?? '/dashboard';
  const subpath = SAFE_FORWARD.test(raw) && !raw.includes('..') ? raw : '/dashboard';

  // Camino normal: hay organización activa y su workspace existe.
  if (orgId) {
    const { data } = await supabaseAdmin
      .from('workspaces')
      .select('slug')
      .eq('clerk_org_id', orgId)
      .is('deleted_at', null)
      .maybeSingle();

    if (data?.slug) redirect(`/${data.slug}${subpath}`);
  }

  // Sin organización activa. Pasa SIEMPRE tras iniciar sesión en un dominio
  // nuevo: la organización activa vive en una cookie del navegador, y una
  // sesión recién creada no la trae. Antes esto hacía `redirect('/')`, que en
  // el host de la app el middleware devuelve a `/dashboard` → **bucle**, y el
  // usuario no pasaba del sign-in (2026-08-04, migración a paladio.io).
  //
  // La salida ya existía: `/w/<slug>` valida la membresía, hace `setActive` en
  // el navegador —que es donde tiene que ocurrir— y reenvía a `/<slug>/dashboard`.
  const { data: membership } = await supabaseAdmin
    .from('workspaces')
    .select('slug, workspace_members!inner(user_id)')
    .eq('workspace_members.user_id', userId)
    .is('deleted_at', null)
    .limit(1)
    .maybeSingle();

  if (membership?.slug) redirect(`/w/${membership.slug}`);

  // De verdad no pertenece a ningún workspace. A la landing, y **absoluta**:
  // `/` aquí volvería a rebotar a `/dashboard`.
  redirect(process.env.NODE_ENV === 'production' ? LANDING_ORIGIN : '/');
}
