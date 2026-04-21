-- ═══════════════════════════════════════════════════════════════════
-- 20260527_action_type_executions_chain_cols.sql
--
-- Fase 6.2.1 — Columnas de causality para la ejecución de chains.
--
-- Cambios
-- ───────
-- 1. `upstream_execution_id` — FK self-ref al padre inmediato en la
--    cadena. NULL para roots.
-- 2. `root_execution_id`    — FK self-ref al root de la cadena.
--    Igual a `id` para roots (seteado automáticamente por trigger).
--    Permite recuperar TODA la cadena con un solo SELECT.
-- 3. `depth`                — profundidad en la cadena. 0 = root.
--    Hard ceiling 50 vía CHECK; soft cap 10 aplicado en app layer.
-- 4. Trigger BEFORE INSERT que garantiza `root_execution_id = id`
--    cuando el caller omite el campo — invariante estructural sin
--    depender de coordinación app-side.
-- 5. 3 índices para traversal (padre→hijos), consulta de cadena
--    completa (root), y analítica por profundidad.
-- 6. Backfill idempotente: rows existentes → root_execution_id = id,
--    depth ya está en 0 por DEFAULT.
--
-- Propiedades
-- ───────────
-- · FK ON DELETE SET NULL — el audit trail es append-only, por lo que
--   este callback casi nunca se dispara. Defensivo por si futuras fases
--   introducen soft-delete.
-- · depth NOT NULL con default 0 — simplifica queries (WHERE depth > 0
--   filtra naturalmente roots, no hay IS NULL).
-- · CHECK `depth <= 50` como hard ceiling — protección estructural
--   por si el soft cap app-layer falla.
-- ═══════════════════════════════════════════════════════════════════

-- ─── 1. Columnas nuevas ──────────────────────────────────────────────
ALTER TABLE public.action_type_executions
  ADD COLUMN IF NOT EXISTS upstream_execution_id uuid NULL
    REFERENCES public.action_type_executions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS root_execution_id     uuid NULL
    REFERENCES public.action_type_executions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS depth                 integer NOT NULL DEFAULT 0;

-- ─── 2. CHECK estructural: depth 0..50 (hard ceiling) ────────────────
ALTER TABLE public.action_type_executions
  DROP CONSTRAINT IF EXISTS action_type_executions_depth_chk;

ALTER TABLE public.action_type_executions
  ADD CONSTRAINT action_type_executions_depth_chk
  CHECK (depth >= 0 AND depth <= 50);

-- ─── 3. BEFORE INSERT trigger — auto-set root_execution_id = id ──────
-- Invariante: toda fila tiene root_execution_id. Si el caller lo omite
-- (o insert legacy), lo ponemos igual al id de la fila recién creada.
CREATE OR REPLACE FUNCTION public.ate_set_root_execution_id()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.root_execution_id IS NULL THEN
    NEW.root_execution_id := NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ate_set_root_execution_id_trg
  ON public.action_type_executions;

CREATE TRIGGER ate_set_root_execution_id_trg
  BEFORE INSERT ON public.action_type_executions
  FOR EACH ROW
  EXECUTE FUNCTION public.ate_set_root_execution_id();

-- ─── 4. Índices para traversal y analytics ───────────────────────────

-- Padre → hijos: "dame todas las ejecuciones disparadas por X"
CREATE INDEX IF NOT EXISTS idx_action_type_executions_upstream
  ON public.action_type_executions (upstream_execution_id)
  WHERE upstream_execution_id IS NOT NULL;

-- Root → toda la cadena: "dame todas las execs de esta causality tree"
CREATE INDEX IF NOT EXISTS idx_action_type_executions_root_chain
  ON public.action_type_executions (root_execution_id, created_at ASC)
  WHERE root_execution_id IS NOT NULL;

-- Analytics por profundidad: "distribución de depth en 24h" (histogram)
CREATE INDEX IF NOT EXISTS idx_action_type_executions_depth_analytics
  ON public.action_type_executions (workspace_id, depth)
  WHERE depth > 0;

-- ─── 5. Backfill idempotente ─────────────────────────────────────────
-- Rows pre-Fase 6: root_execution_id NULL → self. depth ya es 0.
UPDATE public.action_type_executions
SET root_execution_id = id
WHERE root_execution_id IS NULL;

-- ─── 6. Comentarios semánticos ───────────────────────────────────────
COMMENT ON COLUMN public.action_type_executions.upstream_execution_id IS
  'Fase 6 — immediate parent execution in a chain. NULL for root executions.';
COMMENT ON COLUMN public.action_type_executions.root_execution_id IS
  'Fase 6 — root of the causality chain. Equals id for root executions (set by BEFORE INSERT trigger). Enables single-query retrieval of entire chain.';
COMMENT ON COLUMN public.action_type_executions.depth IS
  'Fase 6 — depth in chain (0=root, soft cap 10 in app, hard cap 50 here). Anti-runaway protection.';
COMMENT ON FUNCTION public.ate_set_root_execution_id() IS
  'Fase 6 — BEFORE INSERT trigger: ensures root_execution_id invariant (NULL → id).';
