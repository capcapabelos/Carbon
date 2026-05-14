-- ═══════════════════════════════════════════════════════════════════
-- 20260806_ml_healthz.sql
--
-- Phase ML.6 — Invariant checks for the ML registry
--
-- Single function `healthz_ml_invariants()` that the strict healthz
-- endpoint (/api/sdk/v1/healthz/strict) consumes. Returns one row
-- per invariant with severity and a count of offending rows so the
-- TS handler can group / threshold / alert.
--
-- Invariants checked:
--
--   1. dangling_aliases — aliases pointing to archived versions
--      (severity: error). Archive RPC has a guard, but a force-flag
--      archive can leave dangling aliases — this catches drift.
--
--   2. published_versions_missing_artifact — published versions
--      with NULL artifact_uri (severity: error). artifact_uri has
--      a NOT NULL constraint, so this should always be 0 — a non-
--      zero count would indicate schema corruption.
--
--   3. orphan_running_runs — runs with status='running' and
--      started_at older than 24h (severity: warning). Likely a
--      kernel that died without finalizing.
--
--   4. published_versions_without_lineage — published versions with
--      no rows in ml_model_training_data (severity: warning).
--      Lineage is recommended but not enforced — this surfaces
--      gaps for compliance review.
--
--   5. production_aliases_without_eval — aliases named 'production'
--      pointing to versions that have no ml_evaluations row
--      (severity: warning). Reserved-alias guard: shipping a model
--      to production without any recorded evaluation is risky.
--
--   6. archived_models_with_active_aliases — workspace_models
--      status='archived' but still referenced by active aliases
--      (severity: error). Should be impossible (FK ON DELETE
--      CASCADE on aliases when model archived); catches drift.
--
--   7. version_count_mismatch — ml_models.id where
--      max(version_number) <> count(version) (severity: warning).
--      Detects gaps in version numbering (e.g. someone DELETE'd
--      a version row directly bypassing the archive RPC).
--
-- Output schema mirrors healthz_ontology_invariants from
-- 20260702 — same shape so the TS handler can union them.
--
-- Idempotent: CREATE OR REPLACE.
-- Rollback: DROP FUNCTION IF EXISTS public.healthz_ml_invariants();
--
-- Prerequisites:
--   - 20260800_ml_models.sql
--   - 20260802_ml_runs.sql
--   - 20260803_ml_lineage.sql
--   - 20260804_ml_evaluations.sql
-- ═══════════════════════════════════════════════════════════════════


CREATE OR REPLACE FUNCTION public.healthz_ml_invariants()
RETURNS TABLE (
  invariant   text,
  severity    text,            -- 'error' | 'warning' | 'info'
  offenders   integer,
  detail      jsonb
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  -- ── 1. dangling_aliases ─────────────────────────────────────────
  SELECT count(*) INTO v_count
    FROM public.ml_model_aliases a
    JOIN public.ml_model_versions v ON v.id = a.version_id
   WHERE v.status <> 'published';

  RETURN QUERY SELECT
    'dangling_aliases'::text,
    'error'::text,
    v_count,
    jsonb_build_object(
      'description', 'aliases pointing to archived versions',
      'remediation', 'archive the alias or retarget it via ml_promote_alias'
    );

  -- ── 2. published_versions_missing_artifact ──────────────────────
  SELECT count(*) INTO v_count
    FROM public.ml_model_versions
   WHERE status = 'published'
     AND (artifact_uri IS NULL OR length(trim(artifact_uri)) = 0);

  RETURN QUERY SELECT
    'published_versions_missing_artifact'::text,
    'error'::text,
    v_count,
    jsonb_build_object(
      'description', 'published versions with empty artifact_uri',
      'remediation', 'should be impossible due to NOT NULL constraint; investigate schema corruption'
    );

  -- ── 3. orphan_running_runs ──────────────────────────────────────
  SELECT count(*) INTO v_count
    FROM public.ml_runs
   WHERE status = 'running'
     AND started_at < now() - interval '24 hours';

  RETURN QUERY SELECT
    'orphan_running_runs'::text,
    'warning'::text,
    v_count,
    jsonb_build_object(
      'description', 'runs status=running with started_at > 24h ago',
      'remediation', 'finalize via ml_finalize_run(p_status := ''killed'') — likely kernel died'
    );

  -- ── 4. published_versions_without_lineage ───────────────────────
  SELECT count(*) INTO v_count
    FROM public.ml_model_versions v
   WHERE v.status = 'published'
     AND NOT EXISTS (
       SELECT 1 FROM public.ml_model_training_data l
        WHERE l.model_version_id = v.id
     );

  RETURN QUERY SELECT
    'published_versions_without_lineage'::text,
    'warning'::text,
    v_count,
    jsonb_build_object(
      'description', 'published versions with no training-data lineage row',
      'remediation', 'call ml_link_training_data for each version (governance / compliance)'
    );

  -- ── 5. production_aliases_without_eval ──────────────────────────
  SELECT count(*) INTO v_count
    FROM public.ml_model_aliases a
   WHERE a.alias = 'production'
     AND NOT EXISTS (
       SELECT 1 FROM public.ml_evaluations e
        WHERE e.model_version_id = a.version_id
     );

  RETURN QUERY SELECT
    'production_aliases_without_eval'::text,
    'warning'::text,
    v_count,
    jsonb_build_object(
      'description', 'production-promoted versions with zero recorded evaluations',
      'remediation', 'run the eval suite + ml_record_evaluation before promoting to production'
    );

  -- ── 6. archived_models_with_active_aliases ──────────────────────
  SELECT count(*) INTO v_count
    FROM public.ml_models m
    JOIN public.ml_model_aliases a ON a.model_id = m.id
   WHERE m.status = 'archived';

  RETURN QUERY SELECT
    'archived_models_with_active_aliases'::text,
    'error'::text,
    v_count,
    jsonb_build_object(
      'description', 'archived models still referenced by aliases',
      'remediation', 'should be impossible (CASCADE on model delete should drop aliases); investigate'
    );

  -- ── 7. version_count_mismatch ───────────────────────────────────
  SELECT count(*) INTO v_count
    FROM (
      SELECT m.id
        FROM public.ml_models m
        JOIN public.ml_model_versions v ON v.model_id = m.id
       GROUP BY m.id
      HAVING COALESCE(MAX(v.version_number), 0) <> COUNT(v.id)
    ) AS mismatched;

  RETURN QUERY SELECT
    'version_count_mismatch'::text,
    'warning'::text,
    v_count,
    jsonb_build_object(
      'description', 'models where max(version_number) <> count(versions) — gap detected',
      'remediation', 'investigate direct DELETEs bypassing ml_archive_version'
    );

  RETURN;
END;
$$;

GRANT EXECUTE ON FUNCTION public.healthz_ml_invariants()
  TO authenticated, service_role;


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- 1 function: healthz_ml_invariants() returns 7 invariant rows
-- Severity mix: 3 errors, 4 warnings
-- Output shape mirrors healthz_ontology_invariants for unionability
-- in /api/sdk/v1/healthz/strict.
-- ═══════════════════════════════════════════════════════════════════

NOTIFY pgrst, 'reload schema';
