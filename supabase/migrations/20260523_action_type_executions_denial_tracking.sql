-- ═══════════════════════════════════════════════════════════════════
-- 20260523_action_type_executions_denial_tracking.sql
--
-- Fase 4.3.2 — Trazabilidad de denials y clasificación canónica de
-- errores en `action_type_executions`.
--
-- Decisión clave (Fase 4, pregunta #5): denials se persisten como
-- execution rows con `succeeded=false` + `error_code='PERMISSION_DENIED'`
-- y contexto estructurado en `denial_context`. Esto uniformiza la UI
-- del History panel y permite análisis de denials igual que errores.
--
-- Cambios:
--   1. `error_code TEXT NULL` — clasificación canónica UPPER_SNAKE
--        (PERMISSION_DENIED, VALIDATION_FAILED, TIMEOUT, RATE_LIMIT...).
--        Complementa `error_message` (free-form) con taxonomía discreta.
--   2. `denial_context JSONB NULL` — estructura rica cuando
--        error_code='PERMISSION_DENIED': {reason, matchedRule,
--        userRole, requiredRoles, subjectUserId}.
--   3. Índices parciales (solo filas no-null — baratos):
--        - (workspace_id, error_code, created_at DESC) → filtrado UI
--        - (workspace_id, executed_by, created_at DESC) → audit por user
--   4. CHECK format: error_code matches [A-Z][A-Z0-9_]{2,63}.
-- ═══════════════════════════════════════════════════════════════════

-- ─── 1. Columnas nuevas ─────────────────────────────────────────────
ALTER TABLE public.action_type_executions
  ADD COLUMN IF NOT EXISTS error_code      TEXT  NULL,
  ADD COLUMN IF NOT EXISTS denial_context  JSONB NULL;

-- ─── 2. Formato canónico para error_code ────────────────────────────
ALTER TABLE public.action_type_executions
  DROP CONSTRAINT IF EXISTS action_type_executions_error_code_format_chk;

ALTER TABLE public.action_type_executions
  ADD CONSTRAINT action_type_executions_error_code_format_chk
  CHECK (
    error_code IS NULL
    OR error_code ~ '^[A-Z][A-Z0-9_]{2,63}$'
  );

-- ─── 3. Índices parciales para analytics de denials ─────────────────
CREATE INDEX IF NOT EXISTS idx_action_type_executions_error_code
  ON public.action_type_executions (workspace_id, error_code, created_at DESC)
  WHERE error_code IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_action_type_executions_executed_by
  ON public.action_type_executions (workspace_id, executed_by, created_at DESC)
  WHERE executed_by IS NOT NULL;

-- ─── 4. Comentarios semánticos ──────────────────────────────────────
COMMENT ON COLUMN public.action_type_executions.error_code IS
  'Canonical error classification (PERMISSION_DENIED, VALIDATION_FAILED, TIMEOUT, RATE_LIMIT, TRANSIENT, PERMANENT, ...). Fase 4.';

COMMENT ON COLUMN public.action_type_executions.denial_context IS
  'Structured context when error_code=PERMISSION_DENIED: {reason, matchedRule, userRole, requiredRoles, subjectUserId}. NULL for non-denial errors. Fase 4.';
