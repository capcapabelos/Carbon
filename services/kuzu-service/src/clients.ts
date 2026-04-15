// services/kuzu-service/src/clients.ts
// ═══════════════════════════════════════════════════════════════════
// Lazily-initialized clients for Supabase (schema reads) and
// Postgres (direct queries when guided hydration needs filter pushdown).
//
// Both share the same DB but use different APIs:
//   - Supabase JS client → simple selects, no raw SQL
//   - pg Pool            → ILIKE filter pushdown for guided queries
// ═══════════════════════════════════════════════════════════════════

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Pool } from 'pg';
import { config } from './config';

let _supabase: SupabaseClient | null = null;
let _pgPool: Pool | null = null;

export function supabase(): SupabaseClient {
  if (_supabase) return _supabase;
  _supabase = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return _supabase;
}

/** pg Pool — only created if PG_CONNECTION_STRING is provided.
 *  When absent, guided filter pushdown falls back to client-side filtering. */
export function pg(): Pool | null {
  if (_pgPool) return _pgPool;
  const cs = process.env.PG_CONNECTION_STRING;
  if (!cs) return null;
  _pgPool = new Pool({
    connectionString: cs,
    max: 4,
    idleTimeoutMillis: 30_000,
  });
  return _pgPool;
}

export async function shutdownClients(): Promise<void> {
  if (_pgPool) {
    await _pgPool.end().catch(() => undefined);
    _pgPool = null;
  }
  // Supabase client has no explicit close.
  _supabase = null;
}
