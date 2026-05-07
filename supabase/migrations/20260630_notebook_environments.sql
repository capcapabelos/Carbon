-- ═══════════════════════════════════════════════════════════════════
-- 20260630_notebook_environments.sql
--
-- Phase 1 of the per-notebook conda env paradigm. Creates the
-- canonical store for each notebook's manifest + lock + build state.
-- The implementation roadmap (Phases 0–7) is documented in
-- docs/notebook-envs-phase-0-decisions.md.
--
-- This migration owns:
--
--   1. The `notebook_environments` table — one row per notebook,
--      cascade-deleted with the parent. Stores the user-edited
--      manifest YAML, the resolved lock (filled by the env-builder
--      service in Phase 2), build state, and the last build's
--      truncated log.
--
--   2. Indexes for the access patterns we know we need:
--      · workspace scans (RLS join optimization)
--      · "what's currently building?" status filter (partial index
--        excluding the steady states 'idle' and 'ready')
--
--   3. RLS scoped to workspace members for SELECT; deny-default on
--      writes. Hub + env-builder services both use the service-role
--      client, which bypasses RLS. Authenticated sessions never
--      INSERT/UPDATE this table directly — every mutation goes
--      through an API endpoint that the server-side handles with
--      supabaseAdmin after re-checking auth.
--
--   4. Backfill: every existing notebook gets a row with the default
--      manifest (matches services/jupyterhub/requirements.txt
--      baseline minus the heavy ML packages, per D7 of the Phase 0
--      doc). build_status starts as 'idle' — the env doesn't exist
--      on disk yet; the first kernel spawn after the feature flag
--      flips will fall back to the baseline env until the user
--      clicks Build.
--
-- The default manifest text is duplicated between this migration
-- (one-shot backfill) and `lib/notebooks/environments/defaults.ts`
-- (used at notebook-create time). The two MUST stay in sync;
-- mismatch is a bug. Tested via a unit test in Phase 1's PR.
--
-- Tenancy: workspace_id denormalized so RLS doesn't need to JOIN
-- through `notebooks` on every read. Mirrors the pattern in
-- dataset_schema_versions (20260621) and schema_dependencies
-- (20260622).
--
-- Prerequisites:
--   - public.notebooks
--   - public.workspaces
--   - user_workspace_ids() function (20260418)
--
-- Rollback:
--   DROP TABLE IF EXISTS public.notebook_environments;
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. Table
-- ──────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.notebook_environments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  -- 1:1 with notebooks. UNIQUE so the create endpoint's INSERT can
  -- be idempotent (ON CONFLICT DO NOTHING during retry windows).
  notebook_id     uuid NOT NULL UNIQUE
                       REFERENCES public.notebooks(id) ON DELETE CASCADE,

  workspace_id    uuid NOT NULL
                       REFERENCES public.workspaces(id) ON DELETE CASCADE,

  -- The user-editable YAML manifest. Free-form text at the storage
  -- layer; structural validation happens in the Node API + the
  -- env-builder service (Phase 2).
  manifest_yaml   text NOT NULL,

  -- The pinned lock produced by micromamba. NULL until the first
  -- successful build. micromamba `--explicit` format with a Node-
  -- specific metadata header (see D3 of the decisions doc).
  lock_yaml       text,

  -- Build state machine. CHECK enforces the values referenced by
  -- the Phase 5 status indicator UI; new states need a migration.
  build_status    text NOT NULL DEFAULT 'idle'
                       CHECK (build_status IN (
                         'idle',     -- never built / cleared after manifest edit
                         'queued',   -- env-builder accepted, in queue
                         'solving',  -- micromamba resolving deps
                         'building', -- micromamba creating env on disk
                         'ready',    -- env exists, kernel can spawn into it
                         'failed'    -- last build threw; see build_error + log
                       )),

  -- Tail of the last build's stdout/stderr (truncated to ~100 KB
  -- by the env-builder; the full log lives at
  -- /workspace/<ws>/<notebook>/.env-meta/build.log on the volume).
  build_log       text,

  -- Short reason on failure ('solver_conflict', 'timeout',
  -- 'channel_unreachable', etc). Free-form for now; the env-builder
  -- writes whatever maps best to the failure mode.
  build_error     text,

  last_build_at   timestamptz,
  last_build_ms   integer,
  -- Clerk user id of the operator who triggered the last build.
  -- NULL on the backfill row (no operator) and on system-triggered
  -- rebuilds (e.g. after a deploy in Phase 7's volume restore path).
  last_built_by   text,

  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);


-- ──────────────────────────────────────────────────────────────────
-- 2. Indexes
-- ──────────────────────────────────────────────────────────────────

CREATE INDEX IF NOT EXISTS idx_notebook_environments_workspace
  ON public.notebook_environments(workspace_id);

-- "Show me everything currently in flight." Excludes the two stable
-- states; everything else is interesting (queued/solving/building/
-- failed). This keeps the index tiny and matches the env-builder's
-- "what's queued?" poll cadence in Phase 2.
CREATE INDEX IF NOT EXISTS idx_notebook_environments_inflight
  ON public.notebook_environments(workspace_id, updated_at DESC)
  WHERE build_status NOT IN ('idle', 'ready');


-- ──────────────────────────────────────────────────────────────────
-- 3. RLS
-- ──────────────────────────────────────────────────────────────────
-- Read: workspace members.
-- Write: deny-default. Only service-role (Hub + env-builder)
-- writes; authenticated sessions go through API handlers that use
-- supabaseAdmin after their own auth check.

ALTER TABLE public.notebook_environments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS notebook_environments_select
  ON public.notebook_environments;
CREATE POLICY notebook_environments_select
  ON public.notebook_environments
  FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS notebook_environments_deny_insert
  ON public.notebook_environments;
CREATE POLICY notebook_environments_deny_insert
  ON public.notebook_environments
  FOR INSERT TO authenticated
  WITH CHECK (false);

DROP POLICY IF EXISTS notebook_environments_deny_update
  ON public.notebook_environments;
CREATE POLICY notebook_environments_deny_update
  ON public.notebook_environments
  FOR UPDATE TO authenticated
  USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS notebook_environments_deny_delete
  ON public.notebook_environments;
CREATE POLICY notebook_environments_deny_delete
  ON public.notebook_environments
  FOR DELETE TO authenticated
  USING (false);


-- ──────────────────────────────────────────────────────────────────
-- 4. Backfill — one row per existing notebook with the default
--    manifest. ON CONFLICT DO NOTHING makes re-running the
--    migration safe: only notebooks that don't already have an
--    environment row get seeded.
-- ──────────────────────────────────────────────────────────────────

INSERT INTO public.notebook_environments
  (notebook_id, workspace_id, manifest_yaml, build_status)
SELECT
  n.id,
  n.workspace_id,
  $$# Auto-generated default manifest. Edit packages here, then click Build.
channels:
  - conda-forge
dependencies:
  - python=3.13
  - ipykernel
  - pandas
  - polars
  - pyarrow
  - numpy
  - scipy
  - requests
  - fsspec
  - matplotlib
  - seaborn
  - pip:
      - node-sdk @ file:///srv/node-sdk
$$ AS manifest_yaml,
  'idle'::text
FROM public.notebooks n
ON CONFLICT (notebook_id) DO NOTHING;


NOTIFY pgrst, 'reload schema';


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- + 1 table: notebook_environments — 1:1 with notebooks.
-- + 2 indexes: workspace scan + in-flight builds.
-- + RLS: workspace members read; deny-default writes.
-- + Backfill: every existing notebook gets the default manifest at
--   status='idle'. Idempotent via ON CONFLICT DO NOTHING.
-- ═══════════════════════════════════════════════════════════════════
