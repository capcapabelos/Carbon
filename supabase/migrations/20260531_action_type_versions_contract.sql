-- ═══════════════════════════════════════════════════════════════════
-- 20260531_action_type_versions_contract.sql
--
-- Fase 8.1 — Propaga `contract` al snapshot inmutable de versión.
--
-- Por qué en la version
-- ─────────────────────
-- `action_type_versions` es la source of truth reproducible de cada
-- run histórico (Fase 1). Si el contract de un action_type cambia
-- (p.ej. admin lo clasifica de `reciprocal` a `outbound`), los runs
-- previos deben reproducirse contra el contract vigente en ese
-- momento. Por eso el contract es parte del snapshot, no solo del
-- record mutable.
--
-- Backfill determinista: cada version hereda el contract actual del
-- action_type al que apunta. Zero impacto funcional — simplemente
-- propaga lo que ya está en action_types.contract (migrado en 20260530).
--
-- Rollback
-- ────────
-- BEGIN;
--   ALTER TABLE public.action_type_versions
--     DROP CONSTRAINT IF EXISTS action_type_versions_contract_chk;
--   ALTER TABLE public.action_type_versions DROP COLUMN IF EXISTS contract;
-- COMMIT;
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

-- ─── 1. Columna contract en versions ────────────────────────────────
ALTER TABLE public.action_type_versions
  ADD COLUMN IF NOT EXISTS contract TEXT;

-- ─── 2. Backfill: versions heredan el contract del action_type parent ─
UPDATE public.action_type_versions av
SET contract = at.contract
FROM public.action_types at
WHERE av.action_type_id = at.id
  AND av.contract IS NULL;

-- ─── 3. NOT NULL + DEFAULT + enum CHECK ─────────────────────────────
ALTER TABLE public.action_type_versions
  ALTER COLUMN contract SET DEFAULT 'reciprocal',
  ALTER COLUMN contract SET NOT NULL;

ALTER TABLE public.action_type_versions
  DROP CONSTRAINT IF EXISTS action_type_versions_contract_chk;

ALTER TABLE public.action_type_versions
  ADD CONSTRAINT action_type_versions_contract_chk
  CHECK (contract IN ('reciprocal', 'inbound', 'outbound', 'stepped'));

-- ─── 4. Comentario ──────────────────────────────────────────────────
COMMENT ON COLUMN public.action_type_versions.contract IS
  'Fase 8.1 — snapshoted from action_types.contract at version create time. Runtime uses LoadedActionType.contract resolved from version; falls back to record on pre-backfill rows.';

COMMIT;
