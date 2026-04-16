// lib/workspace/url.ts
/**
 * URL helpers for the app surface.
 *
 * We serve the entire app from `www.nodeworkspace.com`. Authenticated routes
 * live under `/<slug>/...` (path-prefix tenant scoping). The slug in the URL
 * mirrors `workspaces.slug` in Supabase and is the authoritative identifier
 * for the active workspace — the layout guard at `app/(app)/[slug]/layout.tsx`
 * verifies it against the Clerk session's `orgId` on every request.
 *
 * Two link shapes:
 *   - Internal nav (`buildWorkspacePath`)  → /<slug>/dashboard
 *   - Share links   (`getWorkspaceShareUrl`) → /w/<slug>   (forces setActive)
 */

const APP_DOMAIN = 'nodeworkspace.com';

/**
 * Build an internal navigation path for the current workspace.
 *
 *   buildWorkspacePath('acme')              → '/acme/dashboard'
 *   buildWorkspacePath('acme', '/canvas')   → '/acme/canvas'
 *   buildWorkspacePath('acme', 'settings')  → '/acme/settings'
 *
 * Use from call sites that already know the slug (server components have
 * `params.slug`, client components have `useWorkspaceSlug()`). For links
 * *between* workspaces (org switcher, share), use `getWorkspaceShareUrl`.
 */
export function buildWorkspacePath(slug: string, subpath: string = '/dashboard'): string {
  const normalized = subpath.startsWith('/') ? subpath : `/${subpath}`;
  return `/${slug}${normalized}`;
}

/**
 * @deprecated Use `buildWorkspacePath` for internal nav or
 * `getWorkspaceShareUrl` for share links. Kept as a thin alias so the
 * migration can proceed incrementally.
 */
export function getWorkspaceUrl(slug: string, path: string = '/dashboard'): string {
  return buildWorkspacePath(slug, path);
}

/** Absolute share URL — hostname + `/w/<slug>`. Use for email / chat / copy-link. */
export function getWorkspaceShareUrl(slug: string): string {
  if (typeof window === 'undefined') {
    return `https://www.${APP_DOMAIN}/w/${slug}`;
  }
  const { hostname, protocol, port } = window.location;
  if (
    hostname === 'localhost'
    || hostname.endsWith('.localhost')
    || hostname.endsWith('.vercel.app')
    || !hostname.endsWith(APP_DOMAIN)
  ) {
    const portPart = port ? `:${port}` : '';
    return `${protocol}//${hostname}${portPart}/w/${slug}`;
  }
  return `https://www.${APP_DOMAIN}/w/${slug}`;
}

/**
 * URL of the app root (sign-in / sign-up / org picker) — always the
 * primary `www.` subdomain in production, current origin in dev.
 */
export function getAppRootUrl(path: string = '/sign-in'): string {
  const safePath = path.startsWith('/') ? path : `/${path}`;
  if (typeof window === 'undefined') {
    return `https://www.${APP_DOMAIN}${safePath}`;
  }
  const { hostname, protocol, port } = window.location;
  if (
    hostname === 'localhost'
    || hostname.endsWith('.localhost')
    || hostname.endsWith('.vercel.app')
    || !hostname.endsWith(APP_DOMAIN)
  ) {
    const portPart = port ? `:${port}` : '';
    return `${protocol}//${hostname}${portPart}${safePath}`;
  }
  return `https://www.${APP_DOMAIN}${safePath}`;
}
