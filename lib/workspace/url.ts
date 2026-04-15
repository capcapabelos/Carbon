// lib/workspace/url.ts
/**
 * Single source of truth for building per-workspace URLs.
 *
 * In production, every workspace lives at `<slug>.nodeworkspace.com`
 * (Slack-style branded subdomain). In dev / Vercel preview / localhost
 * we collapse to the current host so the team can iterate without
 * touching `/etc/hosts` or DNS.
 */

const APP_DOMAIN = 'nodeworkspace.com';

// Subdomains reserved for infrastructure / non-workspace surfaces.
// A request to one of these is NEVER treated as a workspace slug.
export const RESERVED_SUBDOMAINS: ReadonlySet<string> = new Set([
  'www',
  'app',
  'clerk',
  'accounts',
  'clkmail',
  'clk._domainkey',
  'clk2._domainkey',
]);

/**
 * Extract a workspace slug from a Host header.
 *
 *   www.nodeworkspace.com           → null  (app root, not a workspace)
 *   acme.nodeworkspace.com          → "acme"
 *   bigcorp.nodeworkspace.com       → "bigcorp"
 *   clerk.nodeworkspace.com         → null  (reserved)
 *   localhost:3000                  → null
 *   <preview>.vercel.app            → null
 */
export function extractWorkspaceSlug(host: string | null | undefined): string | null {
  if (!host) return null;
  const lowered = host.toLowerCase().split(':')[0]; // strip port

  // Only host names that actually live under nodeworkspace.com qualify.
  if (!lowered.endsWith(`.${APP_DOMAIN}`) || lowered === APP_DOMAIN) return null;

  const sub = lowered.slice(0, -1 * (`.${APP_DOMAIN}`.length));
  if (!sub) return null;
  if (RESERVED_SUBDOMAINS.has(sub)) return null;

  // Reject anything that doesn't look like a slug (Clerk slugs are
  // [a-z0-9-], lowercase). Defends against weird hosts that match the
  // suffix but aren't real slugs (e.g. `foo.bar.nodeworkspace.com`).
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(sub)) return null;

  return sub;
}

/**
 * Build the full URL for a workspace's surface.
 *
 *   getWorkspaceUrl('acme', '/dashboard')
 *     → https://acme.nodeworkspace.com/dashboard
 *
 * On localhost / preview, falls back to the current origin so the same
 * code works without subdomain DNS in dev.
 */
export function getWorkspaceUrl(slug: string, path: string = '/dashboard'): string {
  const safePath = path.startsWith('/') ? path : `/${path}`;

  // Server-side or non-browser context — always emit production URL.
  if (typeof window === 'undefined') {
    return `https://${slug}.${APP_DOMAIN}${safePath}`;
  }

  const { hostname, protocol, port } = window.location;

  // Dev / preview: stay on the current origin (we can't do real subdomain
  // routing without DNS). The active workspace is still scoped via Clerk's
  // session, so functionally identical.
  if (
    hostname === 'localhost'
    || hostname.endsWith('.localhost')
    || hostname.endsWith('.vercel.app')
    || !hostname.endsWith(APP_DOMAIN)
  ) {
    const portPart = port ? `:${port}` : '';
    return `${protocol}//${hostname}${portPart}${safePath}`;
  }

  // Production — branded subdomain.
  return `https://${slug}.${APP_DOMAIN}${safePath}`;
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
