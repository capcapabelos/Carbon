-- ═══════════════════════════════════════════════════════════════════
-- 20260518_action_types_v1_backfill.sql
--
-- Fase 1 — Backfill forward-only.
--
-- Estrategia
-- ──────────
-- 1) Por cada action_type SIN versión previa, crear su `v1` en
--    action_type_versions con snapshot del estado actual. Hash
--    computado con compute_action_type_config_hash() para la cadena
--    determinista que Fase 2 consumirá.
--
-- 2) Actualizar action_types.current_version_id / _number apuntando
--    a esa v1 recién creada.
--
-- 3) Para cada ejecución histórica en action_type_executions,
--    enlazarla a la v1 de su action_type. Esto es una APROXIMACIÓN:
--    las ejecuciones históricas técnicamente corrieron con la config
--    vigente en su momento, pero sin trazabilidad previa no podemos
--    reconstruirla. Atarlas a v1 es la única opción coherente y
--    permite que Fase 2 (idempotency) trate uniformemente todo el
--    histórico.
--
-- 4) Idempotente: re-ejecutar esta migración no duplica versiones
--    porque `INSERT ... WHERE NOT EXISTS` filtra los action_types
--    que ya tienen versiones.
--
-- Notas
-- ─────
-- · action_types sin workspace_id válido (imposible por FK, pero
--   defensivo) quedarían fuera del backfill y con current_version_id
--   = NULL. El loader debe manejar ese caso como "no snapshot
--   disponible" (Fase 1.3).
--
-- · created_by en v1 = 'system:backfill' para distinguir de versiones
--   creadas por usuarios.
--
-- Rollback
--   DELETE FROM public.action_type_versions WHERE created_by = 'system:backfill';
--   UPDATE public.action_types
--     SET current_version_id = NULL, current_version_number = 0
--     WHERE current_version_number = 1 AND current_version_id IN
--       (SELECT id FROM public.action_type_versions WHERE created_by = 'system:backfill');
--   UPDATE public.action_type_executions
--     SET action_type_version_id = NULL, action_type_version_number = NULL;
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

-- ──────────────────────────────────────────────────────────────────
-- 1) Insertar v1 para todo action_type sin versión previa
-- ──────────────────────────────────────────────────────────────────
INSERT INTO public.action_type_versions (
  action_type_id,
  workspace_id,
  version_number,
  config_hash,
  config,
  submission,
  kind,
  operation,
  target_object_type_id,
  target_link_type_id,
  created_by,
  created_at
)
SELECT
  at.id,
  at.workspace_id,
  1                                                     AS version_number,
  public.compute_action_type_config_hash(at.config, at.submission) AS config_hash,
  at.config,
  at.submission,
  at.kind,
  at.operation,
  at.target_object_type_id,
  at.target_link_type_id,
  'system:backfill'                                     AS created_by,
  at.created_at                                         AS created_at  -- preservar fecha original
FROM public.action_types at
WHERE NOT EXISTS (
  SELECT 1 FROM public.action_type_versions v
  WHERE v.action_type_id = at.id
);

-- ──────────────────────────────────────────────────────────────────
-- 2) Actualizar el puntero current_version en action_types
-- ──────────────────────────────────────────────────────────────────
UPDATE public.action_types at
SET
  current_version_id     = v.id,
  current_version_number = v.version_number
FROM public.action_type_versions v
WHERE v.action_type_id = at.id
  AND v.version_number = 1
  AND at.current_version_id IS NULL;  -- sólo los que aún no apuntan

-- ──────────────────────────────────────────────────────────────────
-- 3) Enlazar ejecuciones históricas a v1 de su action_type
-- ──────────────────────────────────────────────────────────────────
UPDATE public.action_type_executions e
SET
  action_type_version_id     = v.id,
  action_type_version_number = v.version_number
FROM public.action_type_versions v
WHERE v.action_type_id = e.action_type_id
  AND v.version_number = 1
  AND e.action_type_version_id IS NULL;

COMMIT;
