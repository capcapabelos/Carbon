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

/**
 * Fetches a fresh JWT for the current Clerk session. Called by Supabase
 * JS before each HTTP request. Returns `null` when there is no session
 * OR when the fetch itself fails — in both cases the client falls back
 * to the anon role and RLS policies block access to protected rows.
 *
 * We intentionally do NOT throw: a transient Clerk hiccup should
 * degrade to "request sees nothing" rather than "request crashes".
 */
async function resolveAccessToken(): Promise<string | null> {
  try {
    const session = await auth();
    // `getToken` returns null when there's no active session (e.g.
    // the route was called without auth — our own requireSession()
    // would have already rejected it, but defence in depth).
    const token = await session.getToken({ template: CLERK_JWT_TEMPLATE });
    return token ?? null;
  } catch (err) {
    apiLogger.warn(
      { err: err instanceof Error ? err.message : String(err) },
      '[supabase-rls] Clerk getToken failed — falling back to anon',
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
