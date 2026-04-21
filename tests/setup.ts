// ═══════════════════════════════════════════════════════════════════
// tests/setup.ts
//
// Fase 7.1 — Vitest setup común.
//
// Provee dummies de env vars que los módulos runtime requieren en su
// import time (supabase URL/key) pero que los tests unitarios NO usan.
// Evitar aquí DB reales o Redis reales — los tests son puros.
// ═══════════════════════════════════════════════════════════════════

(process.env as Record<string, string | undefined>).NODE_ENV ??= 'test';
process.env.LOG_LEVEL                      ??= 'silent';
process.env.NEXT_PUBLIC_SUPABASE_URL       ??= 'http://localhost:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY      ??= 'dummy-service-role-for-tests';
process.env.SUPABASE_ANON_KEY              ??= 'dummy-anon-for-tests';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY  ??= 'dummy-anon-for-tests';
// No REDIS_URL → feature-flags caerá en env/default sin intentar conexión.
