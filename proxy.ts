// proxy.ts
/**
 * Clerk v6 auth middleware (Next.js calls it `proxy.ts` in recent versions).
 *
 * Two responsibilities:
 *
 *   1. AUTH GUARD — anything not listed in `isPublicRoute` requires a signed-in
 *      Clerk user. Public routes include the landing, legal pages, sign-in /
 *      sign-up (so invite tickets can land there), and the Clerk → Supabase
 *      webhook (whose signature is verified inside the route itself).
 *
 *   2. HOST-AWARE ROUTING — the same deploy serves BOTH the marketing landing
 *      (node-web.com) and the app (nodeworkspace.com + subdomains). We pick a
 *      content surface based on the incoming Host header:
 *
 *        · node-web.com          → marketing only. Any app path (/dashboard,
 *                                   /sign-in, /api/*) is redirected to the
 *                                   app domain so we don't accidentally serve
 *                                   the same content at two URLs (bad SEO,
 *                                   confusing UX).
 *        · nodeworkspace.com     → app. `/` redirects to `/dashboard` so
 *                                   visitors don't see the marketing landing
 *                                   on the app origin.
 *        · *.nodeworkspace.com   → app (future: per-workspace subdomain
 *                                   resolution will be layered on top).
 *        · localhost / *.vercel  → dev/preview — no host rewrite, everything
 *                                   served from one origin.
 *
 * Invitations:
 *   Clerk deep-links invited users to `/sign-up?__clerk_ticket=...`. The
 *   `<SignUp />` widget on that page reads the ticket automatically, pre-fills
 *   the email, and — once the user submits — adds them to the org with the
 *   role from the invite. Our webhook then creates the matching
 *   `workspace_members` row.
 */

import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';
import { extractWorkspaceSlug } from '@/lib/workspace/url';

// ── Routes public to anyone (no Clerk session required) ──────────────
const isPublicRoute = createRouteMatcher([
  '/',
  '/landing(.*)',
  '/sign-in(.*)',
  '/sign-up(.*)',
  '/legal(.*)',
  '/api/clerk-webhook', // Svix signature-verified inside the route
]);

// ── Host classification ──────────────────────────────────────────────

type HostRole = 'landing' | 'app' | 'dev';

/**
 * Decide which surface a request belongs to based on its Host header.
 * Subdomains of nodeworkspace.com (acme.nodeworkspace.com, etc.) count
 * as `app` — per-workspace resolution is a separate concern that happens
 * inside the app, not here.
 */
function classifyHost(host: string | null): HostRole {
  if (!host) return 'app'; // be forgiving; default to app (current behaviour)
  const h = host.toLowerCase();

  // Landing surface
  if (h === 'node-web.com' || h === 'www.node-web.com') return 'landing';

  // App surface: root + www + any subdomain of nodeworkspace.com
  if (h === 'nodeworkspace.com'
      || h === 'www.nodeworkspace.com'
      || h.endsWith('.nodeworkspace.com')) {
    return 'app';
  }

  // Local dev + Vercel preview deploys — treat as app so the full experience
  // is testable on one origin. Adjust if you add preview marketing hosts.
  return 'dev';
}

// Routes the landing surface is allowed to serve. Anything else is a leak
// from the app and should be redirected.
const isLandingRoute = createRouteMatcher([
  '/',
  '/landing(.*)',
  '/legal(.*)',
]);

// Build the redirect target URL for node-web.com → nodeworkspace.com hand-off.
const APP_ORIGIN = 'https://www.nodeworkspace.com';

// ── Middleware ───────────────────────────────────────────────────────

export default clerkMiddleware(async (auth, req) => {
  const host = req.headers.get('host');
  const role = classifyHost(host);
  const pathname = req.nextUrl.pathname;

  // 1. Landing surface — only marketing paths, everything else → app.
  if (role === 'landing') {
    if (!isLandingRoute(req)) {
      const target = new URL(pathname + req.nextUrl.search, APP_ORIGIN);
      return NextResponse.redirect(target);
    }
    // Marketing pages are always public; no auth gate.
    return NextResponse.next();
  }

  // 2. App surface — if visiting the app origin's root, skip the marketing
  //    landing and send them to the dashboard (which itself bounces to
  //    sign-in if not authenticated). Marketing lives on node-web.com.
  if (role === 'app' && pathname === '/') {
    return NextResponse.redirect(new URL('/dashboard', req.url));
  }

  // 3. Dev / preview — no host-based rewrites, but still run the auth gate.
  //    Falls through to the generic auth handling below.

  // Auth gate
  if (!isPublicRoute(req)) {
    await auth.protect();
  }

  // Inject the workspace slug (if the request is on a per-org subdomain)
  // so server code can read it from the request headers via
  // `headers().get('x-workspace-slug')` without re-parsing the host.
  // RESERVED_SUBDOMAINS (www, clerk, accounts, etc.) return null and the
  // header is omitted.
  const slug = extractWorkspaceSlug(host);
  if (slug) {
    const res = NextResponse.next();
    res.headers.set('x-workspace-slug', slug);
    return res;
  }

  return NextResponse.next();
});

export const config = {
  matcher: [
    // Skip Next.js internals and static files, unless found in search params
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
    // Always run for API routes
    '/(api|trpc)(.*)',
  ],
};
