-- ═══════════════════════════════════════════════════════════════════
-- 20260530_action_types_contract.sql
--
-- Fase 8.1 — Declarative `contract` para action_types.
--
-- Concepto
-- ────────
-- Hasta Fase 7, el contrato de un action_type se INFERÍA en runtime
-- desde `operation` (via `inferDirection` en loader.ts) y del flag
-- `config.persistToOntology`. Esto funcionó mientras todos los
-- connectors eran Q1 (recíprocos OT↔service), pero el modelo real es
-- una matriz 2×2:
--
--                     ┌──────────────┬──────────────┐
--                     │ service → OT │ service ✗ OT │
--   ┌─────────────────┼──────────────┼──────────────┤
--   │ OT → service    │  Q1 reciproc │  Q2 outbound │
--   │ OT ✗ service    │  Q3 inbound  │  Q4 stepped  │
--   └─────────────────┴──────────────┴──────────────┘
--
-- Esta migración materializa la matriz en el schema con un enum de 4
-- valores y un CHECK condicional que permite a `stepped` prescindir
-- del target_object_type_id (el OT no participa en el flujo de datos).
--
-- Semántica de cada contrato
-- ──────────────────────────
--   reciprocal : bi-sync. OT provee input + response enriquece OT.
--                Requiere OT + input mapping + output mapping + PK.
--   inbound    : service → OT. El servicio emite, el OT se enriquece.
--                Requiere OT + output mapping + PK. Sin input mapping OT-scoped.
--   outbound   : OT → service. El OT dicta el payload, el side-effect
--                vive fuera. Requiere OT + input mapping. Sin output mapping
--                ni PK (no se escribe de vuelta).
--   stepped    : workflow-scoped. Ni OT ni service se enriquecen
--                mutuamente. El mapping lee de step outputs del canvas.
--                OT es opcional (puede ser nominal, para audit).
--
-- Fase 7 audit (piso universal): TODOS los contratos escriben a
-- `action_type_executions` con su trace/permission/chain context.
-- El contrato solo altera el middle: validation + mapping + ot-sync.
--
-- Rollback
-- ────────
-- BEGIN;
--   ALTER TABLE public.action_types
--     DROP CONSTRAINT IF EXISTS action_types_contract_target_chk,
--     DROP CONSTRAINT IF EXISTS action_types_contract_chk;
--   DROP INDEX IF EXISTS public.idx_action_types_contract_active;
--   ALTER TABLE public.action_types DROP COLUMN IF EXISTS contract;
-- COMMIT;
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

-- ─── 1. Columna `contract` (nullable primero para backfill) ──────────
ALTER TABLE public.action_types
  ADD COLUMN IF NOT EXISTS contract TEXT;

-- ─── 2. Backfill desde operation ────────────────────────────────────
-- Mirror lógico de inferDirection() en loader.ts:
--   read  → inbound   (service enriquece OT)
--   write → outbound  (OT dicta acción externa)
--   upsert → reciprocal (bi-sync)
-- Kinds sin service externo (object/link interno, trigger, interface,
-- notification, webhook): mantienen 'reciprocal' por defecto — la
-- clasificación fina se hace en Fase 8.6 manualmente por service.
UPDATE public.action_types
SET contract = CASE
  WHEN lower(operation) IN ('get', 'getall', 'getmany', 'search', 'list', 'find', 'read') THEN 'inbound'
  WHEN lower(operation) IN ('create', 'update', 'delete', 'modify', 'remove', 'write') THEN 'outbound'
  WHEN lower(operation) IN ('upsert', 'modify_or_create') THEN 'reciprocal'
  ELSE 'reciprocal'
END
WHERE contract IS NULL;

-- ─── 3. NOT NULL + DEFAULT + enum CHECK ─────────────────────────────
ALTER TABLE public.action_types
  ALTER COLUMN contract SET DEFAULT 'reciprocal',
  ALTER COLUMN contract SET NOT NULL;

ALTER TABLE public.action_types
  DROP CONSTRAINT IF EXISTS action_types_contract_chk;

ALTER TABLE public.action_types
  ADD CONSTRAINT action_types_contract_chk
  CHECK (contract IN ('reciprocal', 'inbound', 'outbound', 'stepped'));

-- ─── 4. CHECK contract × target integrity ───────────────────────────
-- La CHECK existente `action_types_target_matches_kind` (20260506:94)
-- fuerza target_object_type_id NOT NULL para kind='object' y target_
-- link_type_id NOT NULL para kind='link'. Para contract='stepped' NO
-- relajamos esa CHECK — si hoy alguien crea kind='object' con stepped
-- sigue siendo ilegal (kind='object' es Q1 puro). El relajamiento
-- aplica SOLO para los kinds que nacieron asumiendo OT (connector,
-- function): en stepped el OT es opcional (nominal o ausente).
ALTER TABLE public.action_types
  DROP CONSTRAINT IF EXISTS action_types_contract_target_chk;

ALTER TABLE public.action_types
  ADD CONSTRAINT action_types_contract_target_chk
  CHECK (
    -- stepped: OT es opcional — null OK aunque sea connector/function
    contract = 'stepped'
    OR
    -- no stepped: kinds que apuntan a OT deben tenerlo
    (contract IN ('reciprocal', 'inbound', 'outbound') AND
     (kind NOT IN ('object', 'connector') OR target_object_type_id IS NOT NULL))
  );

-- ─── 5. Índice parcial para queries de clasificación ────────────────
-- Query objetivo: "¿qué connectors stepped están activos en este ws?"
-- útil para dashboards de clasificación y para runtime checks.
CREATE INDEX IF NOT EXISTS idx_action_types_contract_active
  ON public.action_types (workspace_id, contract)
  WHERE status = 'active';

-- ─── 6. Comentario semántico ────────────────────────────────────────
COMMENT ON COLUMN public.action_types.contract IS
  'Fase 8.1 — declarative wrapper contract. reciprocal=Q1 (OT↔service bi-sync), inbound=Q3 (service→OT), outbound=Q2 (OT→service, side-effect), stepped=Q4 (workflow-scoped, OT nominal). Governs validation, mapping, ot-sync behavior downstream.';

COMMIT;
