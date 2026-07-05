-- ═══════════════════════════════════════════════════════════════════
-- 20261235_warehouse_consolidate_to_default.sql
--
-- Warehouse · Consolidar los datasets legacy en 'default'.
-- Continúa el desacople de 20261234. Los schemas DERIVADOS de proyecto
-- (`legacy_project_id` NOT NULL) todavía contenían los datasets existentes, así
-- que seguían visibles en el árbol (no estaban vacíos). Decisión (2026-07-04):
-- consolidar TODOS esos datasets en el schema 'default' del 'main'.
--
-- Efecto:
--   - Los datasets pasan a `default` (schema_id).
--   - Los schemas-proyecto quedan VACÍOS → el read path los oculta (filtro de 20261234).
--   - El árbol queda en `main → default (todos los datasets)`.
--
-- REVERSIBLE: NO se toca `datasets.project_id` ni se borran los schemas-proyecto
-- (siguen con su `legacy_project_id`). Para deshacer:
--   UPDATE datasets d SET schema_id = s.id FROM schemas s
--    WHERE s.legacy_project_id = d.project_id::text AND s.workspace_id = d.workspace_id;
--
-- Idempotente (un re-run no re-mueve: los datasets ya en 'default' tienen un schema
-- con legacy_project_id NULL → no matchean). Solo mueve schema_id (no toca datos).
-- ═══════════════════════════════════════════════════════════════════

UPDATE public.datasets d
SET schema_id = def.id
FROM public.schemas cur
JOIN public.schemas def
  ON def.workspace_id = cur.workspace_id
 AND def.name = 'default'
JOIN public.catalogs defc
  ON defc.id = def.catalog_id
 AND defc.name = 'main'
WHERE d.schema_id = cur.id
  AND cur.legacy_project_id IS NOT NULL;

NOTIFY pgrst, 'reload schema';

-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- Datasets de schemas-proyecto → 'default' del 'main'. Los schemas-proyecto
-- quedan vacíos (ocultos por el filtro). Árbol final: main → default.
-- Reversible vía datasets.project_id (intacto). Idempotente.
-- ═══════════════════════════════════════════════════════════════════
