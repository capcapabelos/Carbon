-- ═══════════════════════════════════════════════════════════════════
-- 20260519_action_type_executions_idempotency.sql
--
-- Fase 2 — Idempotencia por diseño.
--
-- Cada ejecución se identifica por un `idempotency_key` determinista
-- compuesto por:
--   · action_type_version_id (Fase 1, congelado)
--   · hash canónico de rawParams (intent del usuario/canvas)
--   · hash canónico de __upstreamItem (row disparadora, si existe)
--   · idempotency_user_key opcional (header `Idempotency-Key` del caller)
--
-- Dos ejecuciones con el MISMO key se consideran la MISMA ejecución
-- lógica — semántica Stripe-style: replay idéntico del resultado
-- anterior, nunca re-escritura a la ontología.
--
-- Ventana de dedupe: `ttl_expires_at` (default 24h desde created_at,
-- configurable por action_type vía `config.idempotencyTtlSeconds`).
-- El UNIQUE está activo siempre; cleanup real del TTL se montará en
-- una fase posterior vía pg_cron/Supabase Scheduled. Fase 2 sólo
-- persiste la fecha + expone el índice para ese futuro cron.
--
-- Decisiones de diseño aprobadas
-- ──────────────────────────────
-- 1) Columnas nullable por compat con el histórico pre-Fase 2. Todas
--    las filas nuevas las rellenarán; el UNIQUE es PARTIAL (sólo
--    aplica cuando `idempotency_key IS NOT NULL`) para no bloquear
--    backfills ni ejecuciones sintéticas de Fase 0 backfill.
--
-- 2) Composición en 3 columnas separadas:
--      · idempotency_key          → SHA-256 compuesto final (64 hex)
--      · canonical_payload_hash   → SHA-256 sólo del payload (diag)
--      · idempotency_user_key     → string crudo del header del caller
--    Tripleta permite depuración sin recomputar desde el audit trail.
--
-- 3) UNIQUE (workspace_id, idempotency_key): permite que el mismo key
--    exista en workspaces distintos (no colisiona cross-tenant).
--
-- 4) CHECK sobre longitudes hex para blindar inserts desde código TS
--    que se salte la RPC server-side.
--
-- Rollback
--   ALTER TABLE public.action_type_executions
--     DROP CONSTRAINT IF EXISTS action_type_executions_idem_key_len,
--     DROP CONSTRAINT IF EXISTS action_type_executions_payload_hash_len,
--     DROP COLUMN IF EXISTS ttl_expires_at,
--     DROP COLUMN IF EXISTS idempotency_user_key,
--     DROP COLUMN IF EXISTS canonical_payload_hash,
--     DROP COLUMN IF EXISTS idempotency_key;
--   DROP INDEX IF EXISTS action_type_executions_idempotency_unique;
--   DROP INDEX IF EXISTS action_type_executions_ttl_idx;
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

-- ──────────────────────────────────────────────────────────────────
-- Columnas
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.action_type_executions
  ADD COLUMN IF NOT EXISTS idempotency_key         text,
  ADD COLUMN IF NOT EXISTS canonical_payload_hash  text,
  ADD COLUMN IF NOT EXISTS idempotency_user_key    text,
  ADD COLUMN IF NOT EXISTS ttl_expires_at          timestamptz;

-- Integridad de shape: hex de 64 chars o NULL.
ALTER TABLE public.action_type_executions
  DROP CONSTRAINT IF EXISTS action_type_executions_idem_key_len;
ALTER TABLE public.action_type_executions
  ADD  CONSTRAINT action_type_executions_idem_key_len
       CHECK (idempotency_key IS NULL OR char_length(idempotency_key) = 64);

ALTER TABLE public.action_type_executions
  DROP CONSTRAINT IF EXISTS action_type_executions_payload_hash_len;
ALTER TABLE public.action_type_executions
  ADD  CONSTRAINT action_type_executions_payload_hash_len
       CHECK (canonical_payload_hash IS NULL OR char_length(canonical_payload_hash) = 64);

-- ──────────────────────────────────────────────────────────────────
-- UNIQUE (workspace_id, idempotency_key) — PARCIAL
-- ──────────────────────────────────────────────────────────────────
-- Sólo para filas con idempotency_key no-null. Legacy + backfill
-- quedan fuera del constraint (ya no se pueden dedupear, pero
-- nuevas ejecuciones sí).
--
-- Sirve como red de seguridad ante races: si dos wrappers compiten
-- por enqueueear la misma ejecución, el 2º recibe unique_violation
-- → el handler lo traduce a "idempotency.hit" y devuelve la fila
-- existente.
CREATE UNIQUE INDEX IF NOT EXISTS action_type_executions_idempotency_unique
  ON public.action_type_executions (workspace_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- ──────────────────────────────────────────────────────────────────
-- Índice TTL (para futuro cleanup cron)
-- ──────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS action_type_executions_ttl_idx
  ON public.action_type_executions (ttl_expires_at)
  WHERE ttl_expires_at IS NOT NULL;

-- ──────────────────────────────────────────────────────────────────
-- Índice de lookup por payload_hash (diagnóstico: "qué ejecuciones
-- tuvieron este payload?" — distinto de idempotency_key porque el key
-- INCLUYE version_id; el payload_hash aísla el intent puro).
-- ──────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS action_type_executions_payload_hash_idx
  ON public.action_type_executions (workspace_id, canonical_payload_hash)
  WHERE canonical_payload_hash IS NOT NULL;

-- ──────────────────────────────────────────────────────────────────
-- Comentarios
-- ──────────────────────────────────────────────────────────────────
COMMENT ON COLUMN public.action_type_executions.idempotency_key IS
  'SHA-256 (64 hex) canónico compuesto por version_id + payload_hash + user_key. UNIQUE por workspace. Null = ejecución legacy sin dedupe. Fase 2.';
COMMENT ON COLUMN public.action_type_executions.canonical_payload_hash IS
  'SHA-256 (64 hex) del payload canónico (rawParams + upstreamItem) aislado. Diagnóstico: "quién más tuvo este intent?". Fase 2.';
COMMENT ON COLUMN public.action_type_executions.idempotency_user_key IS
  'Valor crudo del header Idempotency-Key si el caller lo proveyó. Stripe-style opt-in. Fase 2.';
COMMENT ON COLUMN public.action_type_executions.ttl_expires_at IS
  'Timestamp de expiración de la ventana de dedupe (default created_at + 24h, config por action_type). Consumido por cleanup cron futuro. Fase 2.';

COMMIT;
