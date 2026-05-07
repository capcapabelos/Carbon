-- ═══════════════════════════════════════════════════════════════════
-- 20260621_dataset_schema_versions.sql.
--
-- Phase 2 of the global schema-enforcement paradigm.
--
-- Datasets get a versioned schema history. Every time a writer
-- (polling sync, CSV parse, manual ingest, future SDK or UI edit)
-- persists a column list that differs from the dataset's current
-- declared shape, a new immutable row lands in
-- `dataset_schema_versions` and `datasets.current_schema_version_id`
-- advances. Identical schemas don't emit new versions — the RPC
-- compares column arrays via jsonb equality and short-circuits.
--
-- Why this matters:
--   · Dashboards / graphs / ML / object_types pin to a known shape.
--   · Drift becomes a first-class event ("v3 added 'email', dropped
--     'phone'") instead of a silent overwrite of `datasets.schema`.
--   · Phase 3 (impact analysis) plugs into `schema_dependencies`
--     joining against version ids stored on consumers.
--
-- This migration:
--
--   1. Adds `datasets.current_schema_version_id` (nullable uuid).
--
--   2. Creates `dataset_schema_versions` — append-only log keyed by
--      (dataset_id, version_number). Linked-list style via
--      `parent_version_id` so traversing history is one chain walk.
--      `superseded_at` is set on the previous head when a newer
--      version is recorded; the live head's `superseded_at IS NULL`.
--
--   3. RPC `record_dataset_schema_version(dataset_id, workspace_id,
--      columns, origin, created_by)` — atomic (lock + compare +
--      conditional insert + pointer update). Returns
--      (version_id, version_number, is_new). is_new=false when the
--      submitted columns equal the current head (no-op).
--
--   4. Backfill: every existing dataset whose `schema` is a non-empty
--      jsonb array gets a v1 row with origin='backfill' and
--      `current_schema_version_id` is pointed at it. Datasets with
--      empty/null schema stay unpinned — they'll get a v1 the first
--      time they're written to post-deploy.
--
-- Tenancy / security:
--   `dataset_schema_versions.workspace_id` denormalizes from
--   `datasets.workspace_id` so RLS doesn't have to JOIN on every
--   query. Authenticated users can SELECT versions in their own
--   workspaces; writes are deny-default for `authenticated` (only
--   service-role + the RPC can INSERT). The RPC runs with SECURITY
--   INVOKER — service-role caller bypasses RLS, so the workspace
--   filter inside the function is the actual tenancy guard.
--
-- Idempotency: every statement uses IF [NOT] EXISTS / OR REPLACE.
--
-- Prerequisites:
--   - public.datasets, public.dataset_rows (pre-existing)
--   - workspaces + user_workspace_ids() (pre-existing)
--   - pgcrypto extension for gen_random_uuid (pre-existing)
--
-- Rollback:
--   DROP FUNCTION IF EXISTS public.record_dataset_schema_version(uuid, uuid, jsonb, text, text);
--   DROP TABLE  IF EXISTS public.dataset_schema_versions;
--   ALTER TABLE public.datasets DROP COLUMN IF EXISTS current_schema_version_id;
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. Pointer column on datasets
-- ──────────────────────────────────────────────────────────────────

ALTER TABLE public.datasets
  ADD COLUMN IF NOT EXISTS current_schema_version_id uuid;

CREATE INDEX IF NOT EXISTS idx_datasets_current_schema_version
  ON public.datasets(current_schema_version_id);


-- ──────────────────────────────────────────────────────────────────
-- 2. dataset_schema_versions table
-- ──────────────────────────────────────────────────────────────────
-- Append-only log. `version_number` is monotonic per dataset, starting
-- at 1. UNIQUE(dataset_id, version_number) is the integrity guarantee
-- — concurrent writers serialise correctly through the row lock the
-- RPC takes on `datasets`.
--
-- `columns` mirrors the canonical schema shape used everywhere else
-- in the platform: an array of {name, type, nullable, isPrimaryKey?}
-- with `type` ∈ BASE_TYPES.value (the 27 canonicals). Phase 1 already
-- guarantees this shape for new writes; the backfill emits historical
-- shapes verbatim and trusts canonicalize-dataset-schemas.ts to align
-- them.

CREATE TABLE IF NOT EXISTS public.dataset_schema_versions (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_id          uuid        NOT NULL REFERENCES public.datasets(id) ON DELETE CASCADE,
  workspace_id        uuid        NOT NULL,

  version_number      integer     NOT NULL CHECK (version_number > 0),
  columns             jsonb       NOT NULL,

  -- Linked-list parent so consumers can walk the history without an
  -- ordering query. `NULL` only on v1 of a given dataset.
  parent_version_id   uuid REFERENCES public.dataset_schema_versions(id) ON DELETE SET NULL,

  -- Where the version came from. Reserved values are checked here so
  -- new origins require a migration (intentional friction).
  origin              text        NOT NULL
                                  CHECK (origin IN ('sync', 'parse', 'ingest', 'sdk', 'edit', 'backfill')),

  -- Set when this version stops being the dataset's head (i.e. a
  -- newer version replaces it). The current head has
  -- `superseded_at IS NULL`. Useful for "live history" filters.
  superseded_at       timestamptz,

  created_at          timestamptz NOT NULL DEFAULT now(),
  -- Clerk user id of whoever triggered the write, when known. Polling
  -- syncs run unattended and leave this NULL.
  created_by          text,

  UNIQUE (dataset_id, version_number)
);

CREATE INDEX IF NOT EXISTS idx_dataset_schema_versions_dataset
  ON public.dataset_schema_versions(dataset_id, version_number DESC);
CREATE INDEX IF NOT EXISTS idx_dataset_schema_versions_workspace
  ON public.dataset_schema_versions(workspace_id);
CREATE INDEX IF NOT EXISTS idx_dataset_schema_versions_head
  ON public.dataset_schema_versions(dataset_id)
  WHERE superseded_at IS NULL;

ALTER TABLE public.dataset_schema_versions ENABLE ROW LEVEL SECURITY;

-- Reads: workspace members can see their workspace's versions. Mirrors
-- the existing pattern in workspace-derived tables (objects, etc.).
DROP POLICY IF EXISTS dataset_schema_versions_select ON public.dataset_schema_versions;
CREATE POLICY dataset_schema_versions_select
  ON public.dataset_schema_versions
  FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

-- Writes: deny-default. Only service-role (which bypasses RLS) writes
-- via the RPC. Authenticated sessions never need to insert directly.
DROP POLICY IF EXISTS dataset_schema_versions_deny_writes ON public.dataset_schema_versions;
CREATE POLICY dataset_schema_versions_deny_writes
  ON public.dataset_schema_versions
  FOR INSERT TO authenticated
  WITH CHECK (false);
DROP POLICY IF EXISTS dataset_schema_versions_deny_updates ON public.dataset_schema_versions;
CREATE POLICY dataset_schema_versions_deny_updates
  ON public.dataset_schema_versions
  FOR UPDATE TO authenticated
  USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS dataset_schema_versions_deny_deletes ON public.dataset_schema_versions;
CREATE POLICY dataset_schema_versions_deny_deletes
  ON public.dataset_schema_versions
  FOR DELETE TO authenticated
  USING (false);


-- ──────────────────────────────────────────────────────────────────
-- 3. Backfill: emit v1 for every existing dataset with a schema
-- ──────────────────────────────────────────────────────────────────
-- Only datasets with non-empty jsonb-array schema participate. Empty
-- or null schemas wait for their first post-deploy write to seed v1.
--
-- The pointer update (datasets.current_schema_version_id) is in a
-- separate UPDATE so even if a backfill INSERT hits a unique violation
-- (re-running the migration after a partial apply), the pointer
-- catches up to whatever's there.

INSERT INTO public.dataset_schema_versions
  (dataset_id, workspace_id, version_number, columns, origin, created_at)
SELECT
  d.id,
  d.workspace_id,
  1,
  d.schema,
  'backfill',
  COALESCE(d.updated_at, d.created_at, now())
FROM public.datasets d
WHERE d.current_schema_version_id IS NULL
  AND d.schema IS NOT NULL
  AND jsonb_typeof(d.schema) = 'array'
  AND jsonb_array_length(d.schema) > 0
ON CONFLICT (dataset_id, version_number) DO NOTHING;

UPDATE public.datasets d
   SET current_schema_version_id = sv.id
  FROM public.dataset_schema_versions sv
 WHERE sv.dataset_id = d.id
   AND sv.version_number = 1
   AND d.current_schema_version_id IS NULL;


-- ──────────────────────────────────────────────────────────────────
-- 4. RPC: record_dataset_schema_version
-- ──────────────────────────────────────────────────────────────────
-- Atomic emit: locks the dataset row, reads current head, compares
-- jsonb columns. If equal → returns the current head with
-- is_new=false. If different (or no head exists) → inserts a new
-- version, marks the previous one superseded, advances the pointer.
--
-- The jsonb equality operator (`=`) is order-sensitive on arrays
-- (semantically correct — column ORDER matters in our schema) and
-- order-insensitive on object keys (so writers don't need to worry
-- about key insertion order).

CREATE OR REPLACE FUNCTION public.record_dataset_schema_version(
  p_dataset_id   uuid,
  p_workspace_id uuid,
  p_columns      jsonb,
  p_origin       text,
  p_created_by   text DEFAULT NULL
)
RETURNS TABLE (
  version_id     uuid,
  version_number integer,
  is_new         boolean
)
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_current_id      uuid;
  v_current_columns jsonb;
  v_current_number  integer;
  v_new_id          uuid;
  v_new_number      integer;
BEGIN
  IF p_origin NOT IN ('sync', 'parse', 'ingest', 'sdk', 'edit', 'backfill') THEN
    RAISE EXCEPTION USING
      MESSAGE = format('INVALID_ORIGIN: %s', p_origin),
      ERRCODE = 'P0001';
  END IF;

  IF jsonb_typeof(p_columns) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION USING
      MESSAGE = 'INVALID_INPUT: columns must be a JSON array',
      ERRCODE = 'P0001';
  END IF;

  -- Lock the dataset row; verify it's in the caller's workspace.
  SELECT current_schema_version_id
    INTO v_current_id
    FROM public.datasets
   WHERE id = p_dataset_id
     AND workspace_id = p_workspace_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING
      MESSAGE = format('DATASET_NOT_FOUND: %s', p_dataset_id::text),
      ERRCODE = 'P0001';
  END IF;

  IF v_current_id IS NOT NULL THEN
    SELECT columns, version_number
      INTO v_current_columns, v_current_number
      FROM public.dataset_schema_versions
     WHERE id = v_current_id;
  END IF;

  -- Short-circuit: same schema as current head → no-op.
  IF v_current_columns IS NOT NULL AND v_current_columns = p_columns THEN
    RETURN QUERY SELECT v_current_id, v_current_number, false;
    RETURN;
  END IF;

  v_new_number := COALESCE(v_current_number, 0) + 1;

  INSERT INTO public.dataset_schema_versions
    (dataset_id, workspace_id, version_number, columns,
     parent_version_id, origin, created_by)
  VALUES
    (p_dataset_id, p_workspace_id, v_new_number, p_columns,
     v_current_id, p_origin, p_created_by)
  RETURNING id INTO v_new_id;

  IF v_current_id IS NOT NULL THEN
    UPDATE public.dataset_schema_versions
       SET superseded_at = now()
     WHERE id = v_current_id;
  END IF;

  UPDATE public.datasets
     SET current_schema_version_id = v_new_id
   WHERE id = p_dataset_id;

  RETURN QUERY SELECT v_new_id, v_new_number, true;
END;
$$;


-- ──────────────────────────────────────────────────────────────────
-- 5. Grants
-- ──────────────────────────────────────────────────────────────────
-- Service-role is the primary caller (writers run with admin client
-- + explicit workspace_id). Authenticated EXECUTE granted for parity
-- with the rest of the project; RLS on the table prevents direct
-- mischief through it.

GRANT EXECUTE ON FUNCTION public.record_dataset_schema_version(uuid, uuid, jsonb, text, text)
  TO authenticated, service_role;


NOTIFY pgrst, 'reload schema';


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- + 1 column on datasets:        current_schema_version_id
-- + 1 supporting index on the pointer
-- + 1 table:                     dataset_schema_versions
-- + 3 supporting indexes (dataset+version_number desc,
--   workspace, partial index on live heads)
-- + 4 RLS policies (1 SELECT, 3 deny-default for write paths)
-- + Backfill: v1 for every dataset with a non-empty schema
-- + 1 RPC:                       record_dataset_schema_version
-- ═══════════════════════════════════════════════════════════════════
