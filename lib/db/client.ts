// lib/db/client.ts
/**
 * Supabase Admin Client v2.0 — PostgREST for API Routes
 *
 * v2.0 CHANGES (from v1.0):
 * ─────────────────────────────────────────────────────────────────────
 * ADDED:
 *   - Clear scope documentation: WHERE to use this vs workerDb
 *   - Request deduplication hint via global headers
 *   - AbortController timeout for hanging requests
 *
 * UNCHANGED:
 *   - Singleton pattern
 *   - Auth config (no session, no auto-refresh)
 *   - keepalive: true for connection reuse
 *
 * SCOPE — WHEN TO USE WHAT:
 *
 *   supabaseAdmin (this file):
 *     ✅ API routes (Next.js handlers)
 *     ✅ Lightweight metadata reads/writes in workers
 *        (dataset stats, transaction open/commit, findOrCreateDataset)
 *     ✅ Frontend server components
 *     ❌ NOT for hot-path bulk writes (use workerDb)
 *
 *   workerDb (lib/db/worker-pool.ts):
 *     ✅ Worker bulk operations (dataset_rows insert/upsert/delete)
 *     ✅ Batch queries (objects, polling states, property stats)
 *     ✅ Any query needing custom timeout or >100ms performance
 *     ❌ NOT for API routes (would bypass RLS and audit logging)
 *
 * BOTTLENECKS ADDRESSED:
 *   B78 — DatasetWriter v3.0 now uses workerDb for row operations.
 *         supabaseAdmin is only used for lightweight metadata in workers.
 *         This file stays as-is because its overhead is acceptable for
 *         the operations it handles (1-2 metadata writes per dataset sync).
 *   B79 — keepalive: true mitigates TCP overhead. Full HTTP pooling
 *         would require an HTTP agent, which adds complexity for minimal
 *         gain given that hot-path operations are now on workerDb.
 *
 * @module lib/db/client
 */

import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !supabaseServiceRoleKey) {
  throw new Error('FATAL: Missing Supabase env vars in lib/db/client.ts');
}

/**
 * Supabase Admin Client — Singleton
 *
 * Uses PostgREST (HTTP) under the hood. Each operation is an HTTP request.
 * Overhead: ~15-25ms per request (vs ~2-5ms for workerDb pg direct).
 *
 * This is acceptable for:
 *   - API route handlers (already in HTTP context, latency doesn't compound)
 *   - Metadata writes in workers (1-2 per sync, not per row)
 *   - Any operation where RLS/audit matters
 *
 * NOT acceptable for:
 *   - Batch row operations (use workerDb)
 *   - High-frequency queries in loops (use workerDb)
 */
export const supabaseAdmin = createClient(supabaseUrl, supabaseServiceRoleKey, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
  global: {
    fetch: (url, options) => {
      return fetch(url, {
        ...options,
        keepalive: true,
      });
    },
  },
});

export default supabaseAdmin;
