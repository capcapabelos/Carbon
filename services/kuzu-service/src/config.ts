// services/kuzu-service/src/config.ts
// ═══════════════════════════════════════════════════════════════════
// Centralized env var parsing + validation. Fail fast on boot if
// required vars are missing.
// ═══════════════════════════════════════════════════════════════════

interface Config {
  port: number;
  nodeEnv: 'development' | 'production' | 'test';
  logLevel: string;

  // Auth — shared HMAC secret with Vercel
  authSecret: string;

  // Supabase (for schema + dataset_rows reads during hydration)
  supabaseUrl: string;
  supabaseServiceRoleKey: string;

  // Redis (for invalidation pub/sub)
  redisUrl: string;

  // Sentry (optional)
  sentryDsn?: string;

  // Kuzu memory budget — total bytes across all cached Database instances
  // before LRU eviction kicks in. Default 1.5 GB for a 2GB Railway pod.
  kuzuMemoryBudgetMb: number;

  // Hard cap on number of concurrent Database instances (safety net).
  kuzuMaxGraphs: number;

  // Per-Database buffer pool size hint passed to Kuzu (bytes).
  kuzuBufferPoolBytes: number;
}

function required(name: string): string {
  const v = process.env[name];
  if (!v || v.trim() === '') {
    throw new Error(`[kuzu-service] Missing required env var: ${name}`);
  }
  return v;
}

function optionalInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = parseInt(raw, 10);
  if (Number.isNaN(n)) {
    throw new Error(`[kuzu-service] Env ${name} must be an integer, got: ${raw}`);
  }
  return n;
}

export const config: Config = {
  port: optionalInt('PORT', 3002),
  nodeEnv: (process.env.NODE_ENV as Config['nodeEnv']) ?? 'development',
  logLevel: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === 'production' ? 'info' : 'debug'),

  authSecret: required('KUZU_AUTH_SECRET'),

  supabaseUrl: required('NEXT_PUBLIC_SUPABASE_URL'),
  supabaseServiceRoleKey: required('SUPABASE_SERVICE_ROLE_KEY'),

  redisUrl: required('REDIS_URL'),

  sentryDsn: process.env.SENTRY_DSN,

  kuzuMemoryBudgetMb: optionalInt('KUZU_MEMORY_BUDGET_MB', 1500),
  kuzuMaxGraphs: optionalInt('KUZU_MAX_GRAPHS', 32),
  kuzuBufferPoolBytes: optionalInt('KUZU_BUFFER_POOL_BYTES', 256 * 1024 * 1024), // 256 MB
};
