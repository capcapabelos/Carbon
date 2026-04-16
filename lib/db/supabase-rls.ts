// lib/db/supabase-rls.ts
// ═══════════════════════════════════════════════════════════════════
// Supabase RLS Client — Clerk-authenticated, per-request identity.
//
// Complementary to `lib/db/client.ts` (supabaseAdmin):
//
//   ┌──────────────────────────┬───────────────────────────────────┐
//   │  supabaseAdmin           │  supabaseRLS                      │
//   │  (lib/db/client.ts)      │  (this file)                      │
//   ├──────────────────────────┼───────────────────────────────────┤
//   │  service_role key        │  anon key + Clerk JWT per request │
//   │  BYPASSES RLS            │  ENFORCES RLS via auth.jwt()      │
//   │  Workers, ETL, admin     │  User-facing API routes           │
//   │  Never sees user session │  Reads Clerk session lazily       │
//   └──────────────────────────┴───────────────────────────────────┘
//
// How it works under the hood:
//   - Singleton created at module load (constant URL + anon key).
//   - Supabase JS calls `accessToken()` BEFORE every HTTP request.
//   - That callback runs inside the request's async context, so
//     Clerk's `auth()` correctly resolves the caller's session.
//   - The returned JWT carries `sub` = Clerk userId; Postgres RLS
//     policies compare `user_id = auth.jwt() ->> 'sub'`.
//   - When no session exists (unauth route, cron, tests) the callback
//     returns null → Supabase uses the anon key only → RLS rejects
//     protected tables. Fail-closed by design.
//
// ──────────────────────────────────────────────────────────────────
// Threat model addressed:
//   - Cross-tenant reads: even if app code forgets a `.eq('user_id',…)`
//     filter, Postgres RLS filters by the verified session user.
//   - Token leakage: each query uses a freshly minted JWT (Clerk
//     default template lifetime = 60s). A leaked token expires fast.
//   - Service role misuse: this client never holds the service role
//     key, so a compromised API route cannot escalate via it.
// ═══════════════════════════════════════════════════════════════════

import { AsyncLocalStorage } from 'node:async_hooks';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { auth } from '@clerk/nextjs/server';
import { apiLogger } from '@/lib/logger';

// ── Config ──────────────────────────────────────────────────────

/**
 * Name of the JWT template configured in the Clerk Dashboard
 * (Configure → JWT templates). Must match exactly. If you rename it
 * in Clerk, update this constant.
 */
const CLERK_JWT_TEMPLATE = 'supabase';

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v || v.trim() === '') {
    throw new Error(`[supabase-rls] FATAL: env var ${name} is not set`);
  }
  return v;
}

// Fail fast on module load. A misconfigured deploy surfaces at boot,
// not on the first user request.
const SUPABASE_URL = requireEnv('NEXT_PUBLIC_SUPABASE_URL');
const SUPABASE_ANON_KEY = requireEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY');

// ── Token resolver ──────────────────────────────────────────────
//
// Why this file now uses AsyncLocalStorage:
//
// Next.js 16 tightened the request-scope check around `headers()` (which
// Clerk's `auth()` calls internally). We observed a pattern where the
// supabase-js v2 fetch wrapper (`fetchWithAuth` inside the library) awaits
// our `accessToken` callback from a context that Next considers OUTSIDE
// any request — even though the route handler is awaiting the supabase
// query directly. The callback's `await auth()` then throws
// `headers was called outside a request scope`, we swallow it, fall back
// to the anon key, and RLS predictably blocks everything → 500.
//
// Fix: resolve the Clerk JWT EAGERLY in the route handler (where scope is
// verified-valid), stash it in an AsyncLocalStorage, and read from there
// inside the supabase callback. ALS propagates cleanly through await
// chains, so supabase-js's internal machinery can't lose it.
//
// Handlers opt in by wrapping their body with `withRLSContext`. For paths
// that still call the callback outside of a wrapped context (or where
// `withRLSContext` hasn't been applied yet), we fall back to the legacy
// direct-`auth()` path — which will succeed when it's in-scope and fail
// to anon otherwise. Migration can be incremental.

const tokenContext = new AsyncLocalStorage<string | null>();

/**
 * Wrap a route handler body to pre-resolve the Clerk JWT once and make it
 * available to every `supabaseRLS` query it runs. Required for any handler
 * that hits tenant data under Next.js 16 — otherwise supabase-js's
 * deferred callback can't obtain a JWT and falls back to the anon role.
 *
 *   export async function GET(req: NextRequest) {
 *     return withRLSContext(async () => {
 *       // normal handler code using `supabaseRLS` as before
 *     });
 *   }
 */
export async function withRLSContext<T>(fn: () => Promise<T>): Promise<T> {
  let token: string | null = null;
  try {
    const session = await auth();
    try {
      token = (await session.getToken({ template: CLERK_JWT_TEMPLATE })) ?? null;
    } catch (err) {
      apiLogger.warn(
        { err: err instanceof Error ? err.message : String(err) },
        '[supabase-rls] withRLSContext: getToken threw (check JWT template name in Clerk dashboard)',
      );
    }
  } catch (err) {
    apiLogger.debug(
      { err: err instanceof Error ? err.message : String(err) },
      '[supabase-rls] withRLSContext: no Clerk session available',
    );
  }
  return tokenContext.run(token, fn);
}

/**
 * Detect the Next.js 16 "outside request scope" error so we can silence it.
 * Supabase-js invokes this callback at CONSTRUCTOR TIME (see `index.mjs`
 * line 230: `Promise.resolve(this.accessToken()).then(...)`) to initialise
 * Realtime auth — that fires at module eval, before any request exists.
 * The resulting Clerk error is harmless (we don't use Realtime) but noisy.
 */
function isOutsideRequestScopeError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('was called outside a request scope') ||
    msg.includes('only supported in App Router')
  );
}

async function resolveAccessToken(): Promise<string | null> {
  // Primary path: read the token stashed by `withRLSContext` at handler
  // entry. This is resilient to Next.js 16's request-scope checks because
  // AsyncLocalStorage propagates cleanly through any await chain.
  const stored = tokenContext.getStore();
  if (stored !== undefined) return stored;

  // Fallback path: legacy direct resolution. Works for handlers that
  // haven't been migrated to `withRLSContext` yet AND happen to run the
  // supabase query synchronously within the request's initial scope.
  // If Next considers us out-of-scope here, we fail-closed (anon).
  try {
    const session = await auth();
    const token = await session.getToken({ template: CLERK_JWT_TEMPLATE });
    return token ?? null;
  } catch (err) {
    // The supabase-js constructor fires this callback for Realtime setup
    // at module-load — outside any request. In that case `auth()` reliably
    // throws "outside request scope" and there's nothing to do except
    // return null. We don't warn because it's a known-benign noise.
    if (isOutsideRequestScopeError(err)) return null;
    apiLogger.warn(
      { err: err instanceof Error ? err.message : String(err) },
      '[supabase-rls] Clerk getToken failed — falling back to anon. ' +
      'Wrap the route handler with withRLSContext() to fix.',
    );
    return null;
  }
}

// ── Singleton client ────────────────────────────────────────────

/**
 * The canonical RLS-aware client for API routes. Import this and use
 * `.from(...)` like any Supabase client — identity is injected
 * automatically on each request.
 *
 * Usage:
 *
 *   import { supabaseRLS } from '@/lib/db/supabase-rls';
 *
 *   const { data } = await supabaseRLS
 *     .from('graph_explorer')
 *     .select('*');
 *   // ← Postgres sees `auth.jwt() ->> 'sub'` = current Clerk user id.
 *   //   With RLS enabled, only that user's rows are returned.
 */
export const supabaseRLS: SupabaseClient = createClient(
  SUPABASE_URL,
  SUPABASE_ANON_KEY,
  {
    // Server-side — never persist or refresh sessions locally.
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    // Supabase JS v2.45+: this callback is invoked once per outbound
    // HTTP request and its return value is sent as the bearer token.
    async accessToken(): Promise<string | null> {
      return resolveAccessToken();
    },
    global: {
      fetch: (url, options) => {
        // Match supabaseAdmin: keepalive reduces TCP handshake overhead
        // when the same lambda serves many requests in a burst.
        return fetch(url, { ...options, keepalive: true });
      },
    },
  },
);

export default supabaseRLS;
