-- ═══════════════════════════════════════════════════════════════════
-- 20260525_action_types_expression_cache.sql
--
-- Fase 5.2.1 — Cache de validación/compilación de expresiones JSONata
-- por action_type.
--
-- Propósito
-- ─────────
-- Cada vez que un user guarda un action_type con mappings `computed`
-- (o `submission.conditions`), el POST/PUT parsea cada expresión con
-- JSONata, infiere output type, detecta paths referenciados y persiste
-- el resultado en esta columna.
--
-- Beneficios
-- ──────────
-- 1. Pipeline execution NO re-parsea expresiones — lee la AST cacheada
--    (source of truth: las mismas expresiones en config.mapping.rows[].mapping.expression).
-- 2. UI puede renderizar warnings instantáneamente sin llamar a la API.
-- 3. Broken-expressions report (Fase 5.6) agrega vía SQL directa.
--
-- Shape (evolucionable — CHECK mínima, solo valida que sea object)
-- ────────────────────────────────────────────────────────────────
-- {
--   "cachedAt":       "2026-04-20T12:00:00Z",
--   "configHash":     "sha256-hex",   -- matches action_types.current_version_id at cache time
--   "engine":         "jsonata",
--   "engineVersion":  "2.1.0",
--   "entries": [
--     {
--       "rowId":           "cm_xxx",
--       "scope":           "input" | "output" | "condition",
--       "expression":      "$sum(items.price)",
--       "status":          "valid" | "broken",
--       "error":           null | "syntax error at 'foo': ...",
--       "inferredType":    "number" | "string" | "array" | "object" | "boolean" | "null" | "unknown",
--       "referencedPaths": ["items.price"],
--       "usedFunctions":   ["$sum"]
--     }
--   ],
--   "validCount":    N,
--   "brokenCount":   N,
--   "warningCount":  N
-- }
--
-- Invariante
-- ──────────
-- Si `action_types.config` no contiene NINGUNA expresión, este cache es NULL.
-- Si contiene al menos una, este cache tiene la validation de cada una.
-- ═══════════════════════════════════════════════════════════════════

-- ─── 1. Columna nueva (nullable — la mayoría de action_types no tienen exprs) ──
ALTER TABLE public.action_types
  ADD COLUMN IF NOT EXISTS expression_cache JSONB NULL;

-- ─── 2. CHECK mínima: si no-null, debe ser object ──
ALTER TABLE public.action_types
  DROP CONSTRAINT IF EXISTS action_types_expression_cache_shape_chk;

ALTER TABLE public.action_types
  ADD CONSTRAINT action_types_expression_cache_shape_chk
  CHECK (
    expression_cache IS NULL
    OR jsonb_typeof(expression_cache) = 'object'
  );

-- ─── 3. Índice parcial para "action_types con broken expressions" ──
-- Query objetivo (Fase 5.6 report):
--   SELECT id, name FROM action_types
--   WHERE (expression_cache->>'brokenCount')::int > 0
CREATE INDEX IF NOT EXISTS idx_action_types_expression_cache_broken
  ON public.action_types ((expression_cache->>'brokenCount'))
  WHERE expression_cache IS NOT NULL
    AND (expression_cache->>'brokenCount')::int > 0;

-- ─── 4. GIN para queries ad-hoc (analytics, debugging) ──
CREATE INDEX IF NOT EXISTS idx_action_types_expression_cache_gin
  ON public.action_types USING gin (expression_cache jsonb_path_ops)
  WHERE expression_cache IS NOT NULL;

COMMENT ON COLUMN public.action_types.expression_cache IS
  'Fase 5 — Validated+compiled snapshot of JSONata expressions present in config.mapping + submission.conditions. NULL if no expressions. Rebuilt on every POST/PUT. Shape documented in migration 20260525.';
