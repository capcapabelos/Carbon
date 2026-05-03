-- ═══════════════════════════════════════════════════════════════════
-- 20260425_canvas_workflows_pin_action_type_version_number.sql
--
-- Fase 9.1.3.0 — Backfill `actionTypeVersionNumber` en nodos
-- action-type. Hermana de 9.1.1.0 (`actionTypeVersionId`).
--
-- Concepto
-- ────────
-- 9.1.1.0 pineó `node.data.actionTypeVersionId` (UUID inmutable),
-- eliminando la mutación silenciosa. Ahora añadimos como metadata UI
-- el número de versión humano-legible:
--
--   node.data.actionTypeVersionNumber = action_type_versions.version_number
--                                       (correspondiente al versionId)
--
-- `VersionBadge` (`v{N}`) lo necesita para renderizar el chip en cada
-- nodo del workflow builder (Fase 9.1.3.2). Sin esto, los badges sólo
-- aparecerían en nodos fresh-dropped post-9.1.3.1, dejando todos los
-- nodos pre-existentes sin badge — UX subóptima.
--
-- Por qué no metimos esto en 9.1.1.0
-- ──────────────────────────────────
-- 9.1.1.0 cerró la mutación silenciosa (safety crítico). El número
-- es metadata cosmética — no afecta runtime. Mantener el scope de
-- 9.1.1.0 en sólo el id minimiza el blast radius del primer rollout.
-- Esta migration añade el número de forma derivable y reversible.
--
-- Naturaleza
-- ──────────
--   · Idempotente: re-ejecutar es no-op (skip si number ya está).
--   · Defensiva: si versionId no resuelve a row (huérfano), skip
--     silencioso — el badge simplemente no aparece, comportamiento
--     graceful.
--   · Atómica: BEGIN/COMMIT.
--   · Reportable: RAISE NOTICE con counts.
--   · Sin schema change: data backfill + extiende vista existente.
--
-- Detección
-- ─────────
-- Sólo procesamos nodos que YA tienen `actionTypeVersionId` set
-- (post-9.1.1.0). Sin id no hay nada que resolver — skip.
--
-- Rollback
-- ────────
-- BEGIN;
--   UPDATE public.canvas_workflows cw
--   SET nodes = (
--     SELECT jsonb_agg(
--       CASE
--         WHEN node ? 'data' AND (node->'data') ? 'actionTypeVersionNumber'
--           THEN jsonb_set(node, '{data}', (node->'data') - 'actionTypeVersionNumber')
--         ELSE node
--       END
--     )
--     FROM jsonb_array_elements(cw.nodes) AS node
--   )
--   WHERE EXISTS (
--     SELECT 1 FROM jsonb_array_elements(cw.nodes) AS node
--     WHERE (node->'data') ? 'actionTypeVersionNumber'
--   );
-- COMMIT;
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

-- ─── 1. Backfill loop ───────────────────────────────────────────────
-- Iteramos workflow-por-workflow, dentro de cada uno nodo-por-nodo.
-- jsonb_set sobre paths array indexados por posición. Almacenamos el
-- number como JSON number (no string) — to_jsonb(int) → numeric JSON.

DO $$
DECLARE
  workflow_record    RECORD;
  updated_nodes      JSONB;
  node_record        JSONB;
  i                  INT;
  node_count         INT;
  node_name          TEXT;
  version_id_raw     TEXT;
  version_uuid       UUID;
  version_num        INT;
  modified           BOOLEAN;
  total_workflows    INT := 0;
  total_nodes_pinned INT := 0;
  total_skipped_no_version_id  INT := 0;
  total_skipped_no_version_row INT := 0;
  total_already_pinned         INT := 0;
BEGIN
  FOR workflow_record IN
    SELECT id, nodes
    FROM public.canvas_workflows
    WHERE NOT is_archived
      AND nodes IS NOT NULL
      AND jsonb_typeof(nodes) = 'array'
      AND jsonb_array_length(nodes) > 0
  LOOP
    updated_nodes := workflow_record.nodes;
    modified      := FALSE;
    node_count    := jsonb_array_length(workflow_record.nodes);

    FOR i IN 0 .. (node_count - 1) LOOP
      node_record := workflow_record.nodes -> i;

      -- Skip si no es un nodo action-type.
      node_name := lower(COALESCE(node_record -> 'data' ->> 'nodeName', ''));
      IF node_name NOT LIKE 'actiontype.%' THEN
        CONTINUE;
      END IF;

      -- Skip si ya tiene number (idempotencia).
      IF (node_record -> 'data') ? 'actionTypeVersionNumber'
         AND (node_record -> 'data' ->> 'actionTypeVersionNumber') IS NOT NULL
      THEN
        total_already_pinned := total_already_pinned + 1;
        CONTINUE;
      END IF;

      -- Sin versionId no hay nada que resolver. Esto cubre nodos
      -- huérfanos pre-9.1.1.0 que la migration anterior tampoco pudo
      -- pinear. Quedan unpinned a ambos niveles → graceful degradation.
      version_id_raw := nullif(node_record -> 'data' ->> 'actionTypeVersionId', '');
      IF version_id_raw IS NULL THEN
        total_skipped_no_version_id := total_skipped_no_version_id + 1;
        CONTINUE;
      END IF;

      -- Cast defensivo a UUID — UUID malformado no debe abortar.
      BEGIN
        version_uuid := version_id_raw::uuid;
      EXCEPTION WHEN invalid_text_representation THEN
        total_skipped_no_version_id := total_skipped_no_version_id + 1;
        CONTINUE;
      END;

      -- Lookup version_number desde action_type_versions.
      -- Si la row no existe (versión eliminada o versionId
      -- corrupto), skip silencioso — el badge no aparecerá.
      SELECT version_number
      INTO version_num
      FROM public.action_type_versions
      WHERE id = version_uuid;

      IF version_num IS NULL THEN
        total_skipped_no_version_row := total_skipped_no_version_row + 1;
        CONTINUE;
      END IF;

      -- jsonb_set con to_jsonb(int) → JSON number, no string.
      updated_nodes := jsonb_set(
        updated_nodes,
        ARRAY[i::text, 'data', 'actionTypeVersionNumber'],
        to_jsonb(version_num),
        true
      );
      modified := TRUE;
      total_nodes_pinned := total_nodes_pinned + 1;
    END LOOP;

    IF modified THEN
      UPDATE public.canvas_workflows
      SET nodes      = updated_nodes,
          updated_at = now()
      WHERE id = workflow_record.id;

      total_workflows := total_workflows + 1;
    END IF;
  END LOOP;

  RAISE NOTICE '[Fase 9.1.3.0] Backfill complete:';
  RAISE NOTICE '  · Workflows updated             : %', total_workflows;
  RAISE NOTICE '  · Numbers pinned (new)          : %', total_nodes_pinned;
  RAISE NOTICE '  · Numbers already pinned        : % (idempotent skip)', total_already_pinned;
  RAISE NOTICE '  · Nodes skipped (no versionId)  : % (pre-9.1.1.0 orphan / malformed)', total_skipped_no_version_id;
  RAISE NOTICE '  · Nodes skipped (no version row): % (action_type_versions deleted)', total_skipped_no_version_row;
END $$;

-- ─── 2. Extender la vista existente con `numbered_nodes` ────────────
-- La vista de 9.1.1.0 ya cuenta pinned_nodes (cobertura del id).
-- Añadimos `numbered_nodes` (cobertura del number) para que el
-- operador valide ambos niveles tras este backfill. Diferencia
-- pinned_nodes - numbered_nodes = nodos con id pero versión huérfana.
--
-- IMPORTANTE: PostgreSQL `CREATE OR REPLACE VIEW` solo permite APPEND
-- de columnas nuevas al final del SELECT. Insertar `numbered_nodes`
-- entre las columnas existentes lanzaría error 42P16 (column name
-- change). Por eso `numbered_nodes` va al final, después de
-- `total_action_type_nodes` — preserva los nombres originales en sus
-- posiciones y simplemente añade una columna más.
CREATE OR REPLACE VIEW public.v_canvas_action_type_node_pinning AS
SELECT
  cw.id           AS workflow_id,
  cw.workspace_id,
  cw.name         AS workflow_name,
  count(*) FILTER (WHERE (node->'data') ? 'actionTypeVersionId'
                     AND nullif(node->'data'->>'actionTypeVersionId','') IS NOT NULL)
                  AS pinned_nodes,
  count(*) FILTER (WHERE NOT ((node->'data') ? 'actionTypeVersionId')
                     OR nullif(node->'data'->>'actionTypeVersionId','') IS NULL)
                  AS unpinned_nodes,
  count(*)        AS total_action_type_nodes,
  count(*) FILTER (WHERE (node->'data') ? 'actionTypeVersionNumber'
                     AND (node->'data'->>'actionTypeVersionNumber') IS NOT NULL)
                  AS numbered_nodes
FROM public.canvas_workflows cw,
     LATERAL jsonb_array_elements(cw.nodes) AS node
WHERE NOT cw.is_archived
  AND lower(COALESCE(node->'data'->>'nodeName', '')) LIKE 'actiontype.%'
GROUP BY cw.id, cw.workspace_id, cw.name;

COMMENT ON VIEW public.v_canvas_action_type_node_pinning IS
  'Fase 9.1.1.0 + 9.1.3.0 — pinning rate por workflow. pinned_nodes=cobertura del versionId (safety, runtime). numbered_nodes=cobertura del versionNumber (cosmetic, UI badges). Diferencia pinned - numbered = nodos con versión huérfana (action_type_versions row eliminada).';

COMMIT;

-- ═══════════════════════════════════════════════════════════════════
-- VALIDACIÓN POST-DEPLOY (correr manualmente)
-- ═══════════════════════════════════════════════════════════════════
--
-- 1. Coverage del number sobre los nodos pineados:
--      SELECT
--        sum(pinned_nodes)   AS total_pinned,
--        sum(numbered_nodes) AS total_numbered,
--        round(100.0 * sum(numbered_nodes) /
--              nullif(sum(pinned_nodes), 0), 2) AS number_coverage_pct
--      FROM public.v_canvas_action_type_node_pinning;
--
--    Esperado: number_coverage_pct ≈ 100. Caída solo si hay versiones
--    huérfanas (action_type_versions row eliminada post-9.1.1.0).
--
-- 2. Workflows con desfase id-vs-number (debugging):
--      SELECT * FROM public.v_canvas_action_type_node_pinning
--      WHERE pinned_nodes > numbered_nodes
--      ORDER BY pinned_nodes - numbered_nodes DESC LIMIT 20;
--
-- 3. Verificar idempotencia: re-correr la migration debería reportar
--    `Numbers pinned (new) : 0` y `Numbers already pinned : <todos>`.
-- ═══════════════════════════════════════════════════════════════════
