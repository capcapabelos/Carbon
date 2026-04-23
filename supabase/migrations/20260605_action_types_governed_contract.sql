-- ═══════════════════════════════════════════════════════════════════
-- 20260605_action_types_governed_contract.sql
--
-- Fase 8.7 — Quinto contrato: `governed`.
--
-- Concepto
-- ────────
-- Hasta Fase 8.6 los 4 contratos asumían enriquecimiento ontológico
-- (3 ontológicos Q1-Q3) o canvas-step scoping (Q4 stepped). Servicios
-- de pura infraestructura (Redis INCR, Kafka sendMessage, AWS Lambda
-- ad-hoc) no encajan en ninguno: no hay OT que enriquecer, ni step
-- previo del que leer. La única razón legítima para envolverlos en un
-- action_type es **gobernabilidad** — versioning + audit + RLS +
-- submission gating + chain lineage + kill-switch.
--
-- `governed` formaliza ese caso: el wrapper es un sobre policy puro;
-- los params del service vienen del node instance del canvas. Ortogonal
-- a la matriz Q1-Q4 (no es un quinto cuadrante — es otro eje).
--
-- Cambios DB
-- ──────────
--   · Amplía el CHECK de `action_types.contract` a 5 valores.
--   · Amplía el CHECK de `action_type_versions.contract` a 5 valores.
--   · Recrea `action_types_contract_target_chk` para incluir governed
--     en la lista de contratos donde target_object_type_id es opcional
--     (junto a stepped).
--   · Recrea `action_types_target_matches_kind` para permitir
--     kind='connector' con target NULL **solo si contract='governed'**.
--     Resto de kinds y contratos preservan su semántica original.
--
-- No backfill — los rows existentes mantienen su contract actual.
-- Migración a governed es manual service-by-service (Fase 8.7.f).
--
-- Rollback
-- ────────
-- BEGIN;
--   ALTER TABLE public.action_types
--     DROP CONSTRAINT IF EXISTS action_types_contract_target_chk,
--     DROP CONSTRAINT IF EXISTS action_types_target_matches_kind,
--     DROP CONSTRAINT IF EXISTS action_types_contract_chk;
--   ALTER TABLE public.action_types
--     ADD CONSTRAINT action_types_contract_chk
--       CHECK (contract IN ('reciprocal', 'inbound', 'outbound', 'stepped'));
--   -- Restaurar el resto de constraints originales (ver 20260530:84-108
--   -- y 20260507:25-32) según el estado pre-migración.
--   ALTER TABLE public.action_type_versions
--     DROP CONSTRAINT IF EXISTS action_type_versions_contract_chk;
--   ALTER TABLE public.action_type_versions
--     ADD CONSTRAINT action_type_versions_contract_chk
--       CHECK (contract IN ('reciprocal', 'inbound', 'outbound', 'stepped'));
-- COMMIT;
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

-- ─── 1. action_types.contract — extender enum CHECK a 5 valores ─────
ALTER TABLE public.action_types
  DROP CONSTRAINT IF EXISTS action_types_contract_chk;

ALTER TABLE public.action_types
  ADD CONSTRAINT action_types_contract_chk
  CHECK (contract IN ('reciprocal', 'inbound', 'outbound', 'stepped', 'governed'));

-- ─── 2. action_type_versions.contract — idem snapshots ──────────────
ALTER TABLE public.action_type_versions
  DROP CONSTRAINT IF EXISTS action_type_versions_contract_chk;

ALTER TABLE public.action_type_versions
  ADD CONSTRAINT action_type_versions_contract_chk
  CHECK (contract IN ('reciprocal', 'inbound', 'outbound', 'stepped', 'governed'));

-- ─── 3. contract × target integrity — añadir governed a la excepción ─
-- En 20260530:96-108 stepped era el único contrato que podía omitir
-- target_object_type_id en kinds que normalmente lo requieren.
-- governed comparte esa propiedad: el OT no participa en el flujo.
ALTER TABLE public.action_types
  DROP CONSTRAINT IF EXISTS action_types_contract_target_chk;

ALTER TABLE public.action_types
  ADD CONSTRAINT action_types_contract_target_chk
  CHECK (
    -- stepped + governed: OT es opcional (nominal o ausente)
    contract IN ('stepped', 'governed')
    OR
    -- contratos ontológicos: kinds que apuntan a OT deben tenerlo
    (contract IN ('reciprocal', 'inbound', 'outbound') AND
     (kind NOT IN ('object', 'connector') OR target_object_type_id IS NOT NULL))
  );

-- ─── 4. target_matches_kind — permitir connector governed sin OT ────
-- 20260507:25-32 forzó kind='connector' ⇒ target_object_type_id NOT NULL
-- para todos los contratos. Fase 8.7 lo afloja **solo** cuando
-- contract='governed' — el resto de connectors siguen requiriendo OT.
ALTER TABLE public.action_types
  DROP CONSTRAINT IF EXISTS action_types_target_matches_kind;

ALTER TABLE public.action_types
  ADD CONSTRAINT action_types_target_matches_kind
  CHECK (
       (kind = 'object'    AND target_object_type_id IS NOT NULL AND target_link_type_id IS NULL)
    OR (kind = 'link'      AND target_link_type_id   IS NOT NULL AND target_object_type_id IS NULL)
    OR (kind = 'connector' AND contract = 'governed' AND target_link_type_id IS NULL)
    OR (kind = 'connector' AND contract <> 'governed'
        AND target_object_type_id IS NOT NULL AND target_link_type_id IS NULL)
    OR (kind NOT IN ('object', 'link', 'connector'))
  );

-- ─── 5. Comentarios actualizados ────────────────────────────────────
COMMENT ON COLUMN public.action_types.contract IS
  'Fase 8.1/8.7 — declarative wrapper contract. reciprocal=Q1 (OT↔service bi-sync), inbound=Q3 (service→OT), outbound=Q2 (OT→service), stepped=Q4 (workflow-scoped, OT nominal), governed=Fase 8.7 (governance-only envelope, params from canvas node, OT absent). Governs validation, mapping, ot-sync behavior downstream.';

COMMENT ON COLUMN public.action_type_versions.contract IS
  'Fase 8.1/8.7 — snapshoted from action_types.contract at version create time. Includes 5th contract `governed` (Fase 8.7) for policy-only invocations.';

COMMIT;
