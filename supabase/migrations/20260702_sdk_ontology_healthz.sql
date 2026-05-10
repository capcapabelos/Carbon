-- 20260702_sdk_ontology_healthz.sql
--
-- Healthz invariants para el paradigma SDK ↔ ontología. Misma forma
-- que 20260656_branch_healthz_invariants.sql: una función que
-- devuelve TABLE de violaciones, consumida por el endpoint
-- /api/sdk/v1/healthz/strict (deployment-level) y por el job de
-- monitorización en oncall.
--
-- Las invariantes que cubrimos:
--
--   1. Cada object.object_type_id apunta a un OT existente y EN EL
--      MISMO workspace (defence-in-depth — el FK ya lo enforzaría
--      si hubiera, pero el schema actual tiene el FK pero no el
--      CHECK de coherencia workspace).
--   2. Cada object_link.{source,target}_object_id apunta a un
--      object existente Y en mismo workspace que el link_type.
--   3. No hay duplicados activos por (workspace, OT, primary_key)
--      — debería estar imposible por el unique index de 20260700,
--      pero el healthz es defensa final si alguien dropea el
--      índice o alguna data legacy se cuela.
--   4. object_types.record_count no se ha desfasado más de un 10%
--      del count real (best-effort — el counter es informativo,
--      no autoritativo).
--   5. object_links con source_object_id == target_object_id
--      (self-loops en cardinalities que no los permiten).
--
-- La función devuelve (severity, code, detail). El handler TS
-- agrupa por severity y reporta:
--   · 'fatal'   → bloquea readiness probe
--   · 'warning' → loggea + métrica, no bloquea
--
-- Idempotente vía CREATE OR REPLACE.
-- Rollback: DROP FUNCTION IF EXISTS public.healthz_ontology_invariants();


CREATE OR REPLACE FUNCTION public.healthz_ontology_invariants()
RETURNS TABLE (
  severity text,
  code     text,
  detail   text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- ── 1. Object → ObjectType workspace coherence ──────────────
  RETURN QUERY
    SELECT
      'fatal'::text,
      'OBJECT_OT_WORKSPACE_MISMATCH'::text,
      format('object %s (workspace %s) → object_type %s (workspace %s)',
             o.id, o.workspace_id, ot.id, ot.workspace_id)
      FROM public.objects o
      JOIN public.object_types ot ON ot.id = o.object_type_id
     WHERE o.workspace_id <> ot.workspace_id
     LIMIT 50;

  -- ── 2.a Object link → source object existence + workspace ───
  RETURN QUERY
    SELECT
      'fatal'::text,
      'LINK_SOURCE_MISSING_OR_WS_MISMATCH'::text,
      format('object_link %s → source_object %s (link ws %s)',
             ol.id, ol.source_object_id, ol.workspace_id)
      FROM public.object_links ol
      LEFT JOIN public.objects src ON src.id = ol.source_object_id
     WHERE src.id IS NULL
        OR src.workspace_id <> ol.workspace_id
     LIMIT 50;

  -- ── 2.b Object link → target object existence + workspace ───
  RETURN QUERY
    SELECT
      'fatal'::text,
      'LINK_TARGET_MISSING_OR_WS_MISMATCH'::text,
      format('object_link %s → target_object %s (link ws %s)',
             ol.id, ol.target_object_id, ol.workspace_id)
      FROM public.object_links ol
      LEFT JOIN public.objects tgt ON tgt.id = ol.target_object_id
     WHERE tgt.id IS NULL
        OR tgt.workspace_id <> ol.workspace_id
     LIMIT 50;

  -- ── 3. Duplicados activos por (workspace, OT, primary_key) ──
  RETURN QUERY
    SELECT
      'fatal'::text,
      'OBJECT_DUPLICATE_PRIMARY_KEY'::text,
      format('workspace %s · object_type %s · primary_key %L (count %s)',
             workspace_id, object_type_id, primary_key, n)
      FROM (
        SELECT workspace_id, object_type_id, primary_key, count(*) AS n
          FROM public.objects
         WHERE status = 'active'
         GROUP BY 1, 2, 3
        HAVING count(*) > 1
      ) dup
     LIMIT 50;

  -- ── 4. Drift en record_count (>10% off) ─────────────────────
  RETURN QUERY
    WITH actual AS (
      SELECT object_type_id, count(*)::bigint AS real_count
        FROM public.objects
       WHERE status = 'active'
       GROUP BY 1
    )
    SELECT
      'warning'::text,
      'OBJECT_TYPE_RECORD_COUNT_DRIFT'::text,
      format('object_type %s (%s): stored=%s, real=%s',
             ot.id, ot.name, COALESCE(ot.record_count, 0), a.real_count)
      FROM public.object_types ot
      LEFT JOIN actual a ON a.object_type_id = ot.id
     WHERE COALESCE(ot.record_count, 0) <> COALESCE(a.real_count, 0)
       AND abs(COALESCE(ot.record_count, 0) - COALESCE(a.real_count, 0))
           > GREATEST(COALESCE(a.real_count, 0) / 10, 5)
     LIMIT 50;

  -- ── 5. Self-loops sospechosos ───────────────────────────────
  RETURN QUERY
    SELECT
      'warning'::text,
      'OBJECT_LINK_SELF_LOOP'::text,
      format('object_link %s · link_type %s · object %s',
             ol.id, ol.link_type_id, ol.source_object_id)
      FROM public.object_links ol
     WHERE ol.source_object_id = ol.target_object_id
     LIMIT 50;

  RETURN;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════
-- Grants
-- ═══════════════════════════════════════════════════════════════════

GRANT EXECUTE ON FUNCTION public.healthz_ontology_invariants()
  TO authenticated, service_role;


COMMENT ON FUNCTION public.healthz_ontology_invariants() IS
  'Returns rows of integrity violations for the SDK ↔ ontology paradigm. '
  'Consumed by /api/sdk/v1/healthz/strict. Severity = ''fatal'' bloquea '
  'readiness probe; ''warning'' loggea + métrica.';


NOTIFY pgrst, 'reload schema';
