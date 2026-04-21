-- ═══════════════════════════════════════════════════════════════════
-- 20260528_action_types_trigger_kind.sql
--
-- Fase 6.2.2 — Añade `kind='trigger'` + `trigger_config` JSONB.
--
-- Contrato del trigger_config (documentado — CHECK solo valida object)
-- ────────────────────────────────────────────────────────────────────
-- {
--   "event": "objects.upserted" | "objects.updated" | "objects.deleted" | "schedule.tick",
--   "filter": {
--     "objectTypeId": "uuid?",                          -- scope a OT específico, null = todas
--     "conditions":   ["$contains(item.status,'active')"] -- JSONata (Fase 5 engine), AND-ed
--   },
--   "target": {
--     "actionTypeId":  "uuid",                          -- action_type a enqueuear
--     "paramMapping":  { "paramKey": "$upstream.item.field" }   -- JSONata per param
--   },
--   "options": {
--     "maxFanoutPerEvent": 100,                         -- cap opcional de fanout
--     "dedupeWindowMs":    0                            -- opcional (reusa idempotency Fase 2)
--   }
-- }
--
-- Cambios
-- ───────
-- 1. Extiende CHECK de `kind` para incluir 'trigger'.
-- 2. Nueva columna `trigger_config JSONB NULL` — shape libre, CHECK solo
--    verifica que sea object si el kind lo requiere.
-- 3. CHECK condicional: kind='trigger' ⇒ trigger_config obligatorio + object.
-- 4. Generated column `trigger_event` (STORED) — permite indexar por
--    event type sin GIN. Query: "triggers activos que escuchan X event".
-- 5. Índice parcial: triggers activos por (workspace, event). Query
--    clave del dispatcher — O(matches) en vez de O(all triggers).
-- 6. Backfill: rows existentes con kind != 'trigger' → trigger_config
--    permanece NULL. Zero impacto.
-- ═══════════════════════════════════════════════════════════════════

-- ─── 1. Extender CHECK de `kind` ─────────────────────────────────────
ALTER TABLE public.action_types
  DROP CONSTRAINT IF EXISTS action_types_kind_check;

ALTER TABLE public.action_types
  ADD CONSTRAINT action_types_kind_check
  CHECK (kind IN (
    'object',
    'link',
    'connector',
    'function',
    'webhook',
    'interface',
    'notification',
    'trigger'      -- Fase 6
  ));

-- ─── 2. Columna trigger_config ───────────────────────────────────────
ALTER TABLE public.action_types
  ADD COLUMN IF NOT EXISTS trigger_config JSONB NULL;

-- ─── 3. CHECK condicional: kind='trigger' requiere trigger_config obj ─
ALTER TABLE public.action_types
  DROP CONSTRAINT IF EXISTS action_types_trigger_config_shape_chk;

ALTER TABLE public.action_types
  ADD CONSTRAINT action_types_trigger_config_shape_chk
  CHECK (
    (kind <> 'trigger')
    OR
    (trigger_config IS NOT NULL AND jsonb_typeof(trigger_config) = 'object')
  );

-- ─── 4. Generated column para event (STORED, indexable) ──────────────
ALTER TABLE public.action_types
  ADD COLUMN IF NOT EXISTS trigger_event text
  GENERATED ALWAYS AS (trigger_config->>'event') STORED;

COMMENT ON COLUMN public.action_types.trigger_event IS
  'Fase 6 — extracted from trigger_config.event for indexed dispatcher lookups. STORED generated column.';

-- ─── 5. Índice parcial: triggers activos por event ───────────────────
-- Query objetivo del dispatcher (hot path):
--   SELECT id, trigger_config FROM action_types
--   WHERE workspace_id = ? AND kind = 'trigger'
--     AND status = 'active' AND trigger_event = 'objects.upserted';
CREATE INDEX IF NOT EXISTS idx_action_types_triggers_by_event
  ON public.action_types (workspace_id, trigger_event)
  WHERE kind = 'trigger' AND status = 'active';

-- ─── 6. Comentarios semánticos ───────────────────────────────────────
COMMENT ON COLUMN public.action_types.trigger_config IS
  'Fase 6 — shape: {event, filter:{objectTypeId?, conditions[]}, target:{actionTypeId, paramMapping}, options?}. Required when kind=trigger. Conditions + paramMapping are JSONata (lib/transformations). See migration header for full contract.';
