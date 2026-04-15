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
 *      (node-web.com) and the app (nodeworkspace.com). We pick a content
 *      surface based on the incoming Host header:
 *
 *        · node-web.com          → marketing only. Any app path (/dashboard,
 *                                   /sign-in, /api/*) is redirected to the
 *                                   app domain so we don't accidentally serve
 *                                   the same content at two URLs (bad SEO,
 *                                   confusing UX).
 *        · nodeworkspace.com     → app. `/` redirects to `/dashboard` so
 *                                   visitors don't see the marketing landing
 *                                   on the app origin.
 *        · localhost / *.vercel  → dev/preview — no host rewrite, everything
 *                                   served from one origin.
 *
 * Per-workspace tenancy:
 *   The active workspace is resolved from the Clerk session (active org) —
 *   NOT from the host. We don't use per-workspace subdomains because fresh
 *   wildcard hostnames trigger Chrome Safe Browsing heuristics. Any deep-
 *   linking by workspace slug happens at the path layer (`/w/<slug>`),
 *   which is reserved for a future iteration.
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

function classifyHost(host: string | null): HostRole {
  if (!host) return 'app';
  const h = host.toLowerCase();

  if (h === 'node-web.com' || h === 'www.node-web.com') return 'landing';

  if (h === 'nodeworkspace.com'
      || h === 'www.nodeworkspace.com'
      || h.endsWith('.nodeworkspace.com')) {
    return 'app';
  }

  return 'dev';
}

const isLandingRoute = createRouteMatcher([
  '/',
  '/landing(.*)',
  '/legal(.*)',
]);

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
    return NextResponse.next();
  }

  // 2. App surface — visiting the app origin's root skips marketing and
  //    sends the user to the dashboard (which itself bounces to sign-in
  //    if not authenticated). Marketing lives on node-web.com.
  if (role === 'app' && pathname === '/') {
    return NextResponse.redirect(new URL('/dashboard', req.url));
  }

  // 3. Auth gate for everything else.
  if (!isPublicRoute(req)) {
    await auth.protect();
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
