-- ═══════════════════════════════════════════════════════════════════
-- 20260424_canvas_workflows_pin_action_type_version.sql
--
-- Fase 9.1.1.0 — Backfill `actionTypeVersionId` en nodos action-type
-- de workflows del canvas.
--
-- Concepto
-- ────────
-- Hoy un nodo action-type referencia su action_type vía
-- `data.parameters.actionTypeId` (puntero MUTABLE a la fila en
-- `action_types`). En runtime, el wrapper carga
-- `record.current_version_id` y ejecuta esa snapshot. Consecuencia: si
-- alguien edita el action_type, `current_version_id` apunta a v_n+1 y
-- TODOS los workflows en producción cambian comportamiento
-- silenciosamente — sin que su definición haya cambiado un byte.
--
-- Esta migration cierra esa ventana convirtiendo cada nodo en un
-- puntero INMUTABLE a una versión específica:
--
--   node.data.actionTypeVersionId = action_types.current_version_id
--                                   (al momento de la migración)
--
-- A partir del deploy de Fase 9.1.1.2 (canvas worker injection), el
-- wrapper honrará ese pinning. Editar un action_type seguirá creando
-- v_n+1, pero los workflows existentes seguirán pineados a v_n hasta
-- que un humano explícitamente los actualice (UI vendrá en 9.1.4).
--
-- Naturaleza
-- ──────────
--   · Idempotente: re-ejecutar es no-op (cláusula NOT EXISTS sobre el
--     key actionTypeVersionId).
--   · Defensiva: nodos huérfanos (action_type eliminado o sin
--     current_version_id) se SKIP silenciosamente — quedan unpinned y
--     en runtime caen al fallback (current → record.config), que es
--     el mismo comportamiento que tienen hoy. Cero error spurious.
--   · Atómica: BEGIN/COMMIT — todos los workflows tocados o ninguno.
--   · Reportable: RAISE NOTICE con counts (pineados / skipped /
--     workflows tocados) al final del DO block.
--   · Sin schema change: `data` es JSONB libre (`[key: string]:
--     unknown`), solo añadimos un key. Cero ALTER TABLE.
--
-- Detección de nodos action-type
-- ──────────────────────────────
-- Convención del canvas worker (request-preprocessor.ts:27):
--   isActionTypeNodeName = nodeName.toLowerCase().startsWith('actiontype.')
--
-- Esta migration replica esa convención en SQL — si el patrón cambia
-- en el código, actualizar también aquí.
--
-- Resolución del actionTypeId
-- ───────────────────────────
-- El canvas-execution-worker preserva tanto `actionTypeId` como
-- `__actionTypeId` (alias legacy). Probamos ambos en orden.
--
-- Rollback
-- ────────
-- BEGIN;
--   UPDATE public.canvas_workflows cw
--   SET nodes = (
--     SELECT jsonb_agg(
--       CASE
--         WHEN node ? 'data' AND (node->'data') ? 'actionTypeVersionId'
--           THEN jsonb_set(node, '{data}', (node->'data') - 'actionTypeVersionId')
--         ELSE node
--       END
--     )
--     FROM jsonb_array_elements(cw.nodes) AS node
--   )
--   WHERE EXISTS (
--     SELECT 1 FROM jsonb_array_elements(cw.nodes) AS node
--     WHERE (node->'data') ? 'actionTypeVersionId'
--   );
-- COMMIT;
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

-- ─── 1. Backfill loop ───────────────────────────────────────────────
-- Iteramos workflow-por-workflow, dentro de cada uno nodo-por-nodo.
-- jsonb_set sobre paths array indexados por posición. Usar el index
-- numérico (no buscar por id de nodo) garantiza orden estable y evita
-- ambigüedad si dos nodos compartiesen id (no debería, pero defensivo).

DO $$
DECLARE
  workflow_record    RECORD;
  updated_nodes      JSONB;
  node_record        JSONB;
  i                  INT;
  node_count         INT;
  node_name          TEXT;
  action_type_id_raw TEXT;
  action_type_uuid   UUID;
  current_ver_id     UUID;
  modified           BOOLEAN;
  total_workflows    INT := 0;
  total_nodes_pinned INT := 0;
  total_skipped_no_actiontype_id INT := 0;
  total_skipped_no_version       INT := 0;
  total_already_pinned           INT := 0;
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

      -- Skip si ya está pineado (idempotencia).
      IF (node_record -> 'data') ? 'actionTypeVersionId'
         AND nullif(node_record -> 'data' ->> 'actionTypeVersionId', '') IS NOT NULL
      THEN
        total_already_pinned := total_already_pinned + 1;
        CONTINUE;
      END IF;

      -- Resolver actionTypeId (ambas variantes: canónica + legacy alias).
      action_type_id_raw := COALESCE(
        node_record -> 'data' -> 'parameters' ->> 'actionTypeId',
        node_record -> 'data' -> 'parameters' ->> '__actionTypeId'
      );

      IF action_type_id_raw IS NULL OR action_type_id_raw = '' THEN
        total_skipped_no_actiontype_id := total_skipped_no_actiontype_id + 1;
        CONTINUE;
      END IF;

      -- Cast defensivo a UUID — un nodo malformado con un id no-uuid
      -- no debe abortar la migración entera. Atrapamos y skipeamos.
      BEGIN
        action_type_uuid := action_type_id_raw::uuid;
      EXCEPTION WHEN invalid_text_representation THEN
        total_skipped_no_actiontype_id := total_skipped_no_actiontype_id + 1;
        CONTINUE;
      END;

      -- Lookup del current_version_id. Si el action_type fue eliminado
      -- o nunca tuvo versión (pre-backfill 20260518), skip silencioso.
      SELECT current_version_id
      INTO current_ver_id
      FROM public.action_types
      WHERE id = action_type_uuid;

      IF current_ver_id IS NULL THEN
        total_skipped_no_version := total_skipped_no_version + 1;
        CONTINUE;
      END IF;

      -- jsonb_set: path array es ['<idx>', 'data', 'actionTypeVersionId'].
      -- create_missing default true → crea la key si no existe.
      updated_nodes := jsonb_set(
        updated_nodes,
        ARRAY[i::text, 'data', 'actionTypeVersionId'],
        to_jsonb(current_ver_id::text),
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

  RAISE NOTICE '[Fase 9.1.1.0] Backfill complete:';
  RAISE NOTICE '  · Workflows updated         : %', total_workflows;
  RAISE NOTICE '  · Nodes pinned (new)        : %', total_nodes_pinned;
  RAISE NOTICE '  · Nodes already pinned      : % (idempotent skip)', total_already_pinned;
  RAISE NOTICE '  · Nodes skipped (no atId)   : % (orphan / malformed)', total_skipped_no_actiontype_id;
  RAISE NOTICE '  · Nodes skipped (no version): % (action_type missing or pre-backfill)', total_skipped_no_version;
END $$;

-- ─── 2. Verification view (one-shot, no-op si ya existe) ────────────
-- Vista de soporte para que el operador pueda validar el resultado
-- post-deploy con un solo SELECT. Conserva su utilidad post-migración
-- como observabilidad continua del pinning rate.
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
  count(*)        AS total_action_type_nodes
FROM public.canvas_workflows cw,
     LATERAL jsonb_array_elements(cw.nodes) AS node
WHERE NOT cw.is_archived
  AND lower(COALESCE(node->'data'->>'nodeName', '')) LIKE 'actiontype.%'
GROUP BY cw.id, cw.workspace_id, cw.name;

COMMENT ON VIEW public.v_canvas_action_type_node_pinning IS
  'Fase 9.1.1.0 — pinning rate de nodos action-type por workflow. unpinned_nodes > 0 indica nodos huérfanos (action_type eliminado o pre-backfill) que en runtime caen al fallback current_version_id. Útil para audit continuo post-9.1.1.2.';

COMMIT;

-- ═══════════════════════════════════════════════════════════════════
-- VALIDACIÓN POST-DEPLOY (correr manualmente)
-- ═══════════════════════════════════════════════════════════════════
--
-- 1. Resumen global de pinning rate:
--      SELECT
--        sum(pinned_nodes)   AS total_pinned,
--        sum(unpinned_nodes) AS total_unpinned,
--        round(100.0 * sum(pinned_nodes) /
--              nullif(sum(total_action_type_nodes),0), 2) AS pinning_pct
--      FROM public.v_canvas_action_type_node_pinning;
--
--    Esperado: pinning_pct ≈ 100. unpinned_nodes > 0 solo en huérfanos.
--
-- 2. Inspeccionar workflows con nodos no pineados (debugging):
--      SELECT * FROM public.v_canvas_action_type_node_pinning
--      WHERE unpinned_nodes > 0
--      ORDER BY unpinned_nodes DESC LIMIT 20;
--
-- 3. Verificar idempotencia: re-correr la migration debería reportar
--    `Nodes pinned (new) : 0` y `Nodes already pinned : <todos>`.
-- ═══════════════════════════════════════════════════════════════════
