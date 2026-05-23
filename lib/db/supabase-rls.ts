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
//
// Phase 5.1 — Per-session token cache:
//
// `session.getToken({ template })` makes an HTTP call to Clerk's API.
// On the dev plan that endpoint is rate-limited; with multiple React
// Query hooks polling on a page, the limit gets hit quickly → 429s,
// 5s timeouts, and the dev server logs flood. Production has higher
// limits but the same characteristic — more requests = more API spend.
//
// The Clerk JWT itself has a fixed lifetime (default 60s for HS256
// templates). Within that window the token is valid for every request
// from the same Clerk session. We cache by `sessionId` with a TTL
// slightly shorter than the JWT lifetime (50s) so we never serve an
// expired token.
//
// Threat-model trade-off: if a session is invalidated (signout, admin
// revoke) the cache will keep serving the old JWT until TTL expires.
// Worst-case stale window: 50s. Acceptable — the JWT itself already
// has a 60s expiry built in, and Supabase RLS rejects expired tokens
// at the DB layer (`exp` claim verified). The cache extends the
// existing tolerance window by 0s in the worst case; the win is
// avoiding the redundant Clerk round-trips.
//
// We do NOT cache failures: if getToken throws, we fall back to anon
// THIS request only. A transient Clerk hiccup recovers on the next
// request instead of being poisoned for 50s.

const tokenContext = new AsyncLocalStorage<string | null>();

interface CachedToken {
  jwt: string;
  expiresAt: number;  // ms epoch
}

/**
 * Maximum number of distinct Clerk sessions we'll keep cached at once.
 * 1000 is enough for a single Vercel function instance even under
 * high concurrency — sessions evict naturally as users disconnect.
 * Per-instance: a serverless deploy with N warm functions caches
 * up to N×1000 entries total, which is irrelevant noise.
 */
const TOKEN_CACHE_MAX_ENTRIES = 1000;

/** TTL within which we serve a cached JWT without re-asking Clerk.
 *  Slightly shorter than the JWT's own lifetime (60s default) so an
 *  in-flight request never sees an already-expired token. */
const TOKEN_CACHE_TTL_MS = 50_000;

const tokenCache = new Map<string, CachedToken>();

/** Surface to logs once per process so ops can see the cache is alive
 *  and roughly its hit rate. Counters reset on cold-start, which is
 *  fine for sampling. */
const tokenCacheStats = { hits: 0, misses: 0 };

function logCacheStatsPeriodically(): void {
  // Every 100 misses (≈ first request from a fresh user) we log the
  // accumulated counters. Cheap; gives us a trail in production.
  if (tokenCacheStats.misses > 0 && tokenCacheStats.misses % 100 === 0) {
    apiLogger.info(
      { hits: tokenCacheStats.hits, misses: tokenCacheStats.misses },
      '[supabase-rls] clerk token cache stats',
    );
  }
}

/**
 * Read-through cache around `session.getToken(...)`. Caches the
 * returned JWT keyed by `sessionId` for TOKEN_CACHE_TTL_MS.
 *
 * Returns null when the underlying getter fails — failures are NOT
 * cached, so a transient Clerk error recovers on the next request.
 */
async function getCachedClerkToken(
  sessionId: string,
  fetcher: () => Promise<string | null>,
): Promise<string | null> {
  const now = Date.now();
  const cached = tokenCache.get(sessionId);
  if (cached && cached.expiresAt > now) {
    // Touch the entry so LRU eviction prefers genuinely-stale keys.
    tokenCache.delete(sessionId);
    tokenCache.set(sessionId, cached);
    tokenCacheStats.hits++;
    return cached.jwt;
  }

  const jwt = await fetcher();
  tokenCacheStats.misses++;
  logCacheStatsPeriodically();

  if (jwt === null) {
    // Don't cache failures — let the next request retry against
    // Clerk. Drop any stale entry for this session so subsequent
    // hits don't see the now-expired one.
    tokenCache.delete(sessionId);
    return null;
  }

  // Bounded size — evict the oldest insert when we cross the cap.
  // Map preserves insertion order; the first key is the oldest.
  if (tokenCache.size >= TOKEN_CACHE_MAX_ENTRIES) {
    const oldest = tokenCache.keys().next().value;
    if (oldest) tokenCache.delete(oldest);
  }

  tokenCache.set(sessionId, { jwt, expiresAt: now + TOKEN_CACHE_TTL_MS });
  return jwt;
}

/**
 * Test seam — clear the cache. Production code never calls this;
 * unit tests use it to reset state between cases.
 *
 * @internal
 */
export function __resetClerkTokenCacheForTests(): void {
  tokenCache.clear();
  tokenCacheStats.hits = 0;
  tokenCacheStats.misses = 0;
}

/**
 * Test seam — read current cache stats. Same caveat as the reset.
 *
 * @internal
 */
export function __getClerkTokenCacheStatsForTests(): {
  hits: number;
  misses: number;
  size: number;
} {
  return {
    hits: tokenCacheStats.hits,
    misses: tokenCacheStats.misses,
    size: tokenCache.size,
  };
}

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
    const sessionId = session.sessionId;

    // No sessionId → unauthenticated request. Skip the cache + Clerk
    // round-trip entirely; downstream queries run with anon and RLS
    // does its job.
    if (sessionId) {
      token = await getCachedClerkToken(sessionId, async () => {
        try {
          return (await session.getToken({ template: CLERK_JWT_TEMPLATE })) ?? null;
        } catch (err) {
          apiLogger.warn(
            { err: err instanceof Error ? err.message : String(err) },
            '[supabase-rls] withRLSContext: getToken threw (check JWT template name in Clerk dashboard)',
          );
          return null;
        }
      });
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


// ──────────────────────────────────────────────────────────────────
// Dual-auth client picker (Phase 3)
// ──────────────────────────────────────────────────────────────────

/**
 * Pick the right Supabase client for the current request auth.
 *
 * - Clerk-authenticated requests → `supabaseRLS`. The Clerk JWT is
 *   injected per-query and Postgres RLS enforces workspace isolation.
 *
 * - API-key-authenticated requests → service-role admin client. The
 *   caller has no Clerk JWT, so RLS would reject every read. We
 *   bypass and trust the route to pass `workspaceId` explicitly on
 *   every query. The API key was already verified at the middleware
 *   to belong to that workspace, so a route that consistently filters
 *   by `ctx.workspaceId` is safe.
 *
 * Routes that opt into dual auth should swap `supabaseRLS` for
 * `dbForAuth(ctx)`. Routes that are Clerk-only (e.g. /api/api-keys
 * management) keep using `supabaseRLS` directly — defence in depth
 * against accidentally exposing admin surfaces to API keys.
 *
 * Imported here (not from `@/lib/db/client`) lazily inside the helper
 * to avoid a top-level cycle: `supabaseAdmin` reads env at module load
 * which makes test setup awkward when imported via a barrel.
 */
import supabaseAdmin from '@/lib/db/client';
export function dbForAuth(ctx: { authType: 'clerk' | 'api_key' }): SupabaseClient {
  return ctx.authType === 'api_key' ? supabaseAdmin : supabaseRLS;
}
