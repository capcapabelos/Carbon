// lib/workspace/url.ts
/**
 * URL helpers for the app surface.
 *
 * We serve the entire app from `app.paladio.io` (`APP_ORIGIN`, censused in
 * `lib/workspace/hosts.ts` — one list, shared with the middleware). Authenticated routes
 * live under `/<slug>/...` (path-prefix tenant scoping). The slug in the URL
 * mirrors `workspaces.slug` in Supabase and is the authoritative identifier
 * for the active workspace — the layout guard at `app/(app)/[slug]/layout.tsx`
 * verifies it against the Clerk session's `orgId` on every request.
 *
 * Two link shapes:
 *   - Internal nav (`buildWorkspacePath`)  → /<slug>/dashboard
 *   - Share links   (`getWorkspaceShareUrl`) → /w/<slug>   (forces setActive)
 */

import { APP_ORIGIN } from './hosts';

/** El host canónico de la app, derivado del origen — nunca escrito dos veces. */
const APP_HOST = new URL(APP_ORIGIN).hostname;

/**
 * Absoluta y canónica en producción; el propio origen en local y en previews,
 * donde la app se sirve desde un host que no es el canónico.
 */
function absoluteAppUrl(path: string): string {
  if (typeof window === 'undefined') return `${APP_ORIGIN}${path}`;
  const { hostname, protocol, port } = window.location;
  if (hostname === APP_HOST) return `${APP_ORIGIN}${path}`;
  const portPart = port ? `:${port}` : '';
  return `${protocol}//${hostname}${portPart}${path}`;
}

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
  return absoluteAppUrl(`/w/${slug}`);
}

/**
 * URL of the app root (sign-in / sign-up / org picker) — always the canonical
 * app origin in production, current origin in dev.
 */
export function getAppRootUrl(path: string = '/sign-in'): string {
  return absoluteAppUrl(path.startsWith('/') ? path : `/${path}`);
}
