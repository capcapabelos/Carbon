// lib/workspace/url.ts
/**
 * URL helpers for the app surface.
 *
 * We serve the entire app from a single hostname (`www.nodeworkspace.com`).
 * The active workspace is resolved from the Clerk session — it is NOT
 * encoded in the host or in the URL path today. Per-workspace deep links
 * (`/w/<slug>/...`) may be added as a future rewrite layer; when that
 * happens, update `getWorkspaceUrl` to prepend `/w/<slug>` and keep the
 * rest of the call sites unchanged.
 */

const APP_DOMAIN = 'nodeworkspace.com';

/**
 * Build a shareable deep link for a workspace.
 *
 *   getWorkspaceUrl('acme')              → '/w/acme'
 *   getWorkspaceUrl('acme', '/settings') → '/w/acme'   (path hint currently
 *                                                       ignored — the deep
 *                                                       link always lands on
 *                                                       /dashboard after
 *                                                       switching org)
 *
 * The returned path hits `app/w/[slug]/page.tsx`, which validates membership,
 * switches the active Clerk org, and redirects to `/dashboard`. Everyday
 * navigation stays on `/dashboard/*` — `/w/<slug>` is reserved for links
 * shared between users (invitations, notifications, "copy workspace link").
 *
 * The `path` argument is accepted for forward compatibility. If we ever add
 * per-section deep links (`/w/acme/graphs`, etc.) this is the call site that
 * will start honouring it.
 */
export function getWorkspaceUrl(slug: string, _path: string = '/dashboard'): string {
  return `/w/${slug}`;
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
