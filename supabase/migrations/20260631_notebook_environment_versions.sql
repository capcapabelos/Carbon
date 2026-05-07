-- ═══════════════════════════════════════════════════════════════════
-- 20260631_notebook_environment_versions.sql
--
-- Phase 6 of the per-notebook env paradigm. Adds an append-only log
-- of every successful build, turning the lockfile from a transient
-- "current" snapshot into a first-class versioned artifact:
--
--   · History — every Build emits a new row. The user can audit
--     "what was installed when I ran this notebook two months ago?"
--   · Rollback — pin to any historical version; the env-builder
--     re-installs from that exact lockfile (skip-solve for byte-
--     identical reproducibility).
--   · Sharing — export (manifest, lock) as a portable bundle, import
--     into a different notebook to clone its env exactly.
--
-- Why a separate table instead of versioning columns on
-- `notebook_environments`:
--   · Append-only semantics map cleanly to a row-per-version table —
--     no UPDATE-with-jsonb-history dance.
--   · Rollback writes the ACTIVE manifest+lock back to the parent
--     row but we want history preserved regardless. Two tables make
--     the intent explicit.
--   · Indexed access by (notebook_id, locked_at DESC) for the UI's
--     timeline view; mixing on the parent row would need partial
--     indexes that get stale.
--
-- Tenancy: workspace_id denormalized for cheap RLS, mirroring the
-- pattern in dataset_schema_versions (20260621). Authenticated
-- sessions read; service-role writes (env-builder owns the INSERT
-- after every successful build, the rollback API uses the same
-- service-role client).
--
-- Prerequisites:
--   - public.notebook_environments (Phase 1, 20260630)
--   - public.notebooks
--   - public.workspaces
--
-- Rollback:
--   DROP TABLE IF EXISTS public.notebook_environment_versions;
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. Table
-- ──────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.notebook_environment_versions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  -- FK to the parent env row. CASCADE so we never leave dangling
  -- history when a notebook is deleted (the parent row goes via
  -- notebooks.notebook_id ON DELETE CASCADE).
  environment_id  uuid NOT NULL
                       REFERENCES public.notebook_environments(id) ON DELETE CASCADE,

  -- Denormalized for the typical query path "show me all versions
  -- for THIS notebook" — avoids a JOIN through environment_id.
  notebook_id     uuid NOT NULL,
  workspace_id    uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,

  -- The exact bytes the user committed (manifest the user wrote)
  -- and the resolved lock (what micromamba actually installed).
  -- The lock is what reproducibility hinges on; the manifest is
  -- the human-edited form we render in the editor on rollback.
  manifest_yaml   text NOT NULL,
  lock_yaml       text NOT NULL,

  -- SHA-256 of manifest_yaml + lock_yaml. Lets the UI flag
  -- "version 5 has the same lock as version 7 — solver was
  -- deterministic" without re-hashing client-side. Also the basis
  -- for future cache-key-driven env reuse (Phase 7+).
  manifest_hash   text NOT NULL,
  lock_hash       text NOT NULL,

  -- Clerk user id of the operator who triggered the build that
  -- produced this version. NULL on system-triggered rebuilds
  -- (volume restore, internal reconciliation in Phase 7).
  locked_by       text,

  locked_at       timestamptz NOT NULL DEFAULT now()
);


-- ──────────────────────────────────────────────────────────────────
-- 2. Indexes
-- ──────────────────────────────────────────────────────────────────
-- Timeline query: "show me the history of THIS notebook newest first"
CREATE INDEX IF NOT EXISTS idx_notebook_env_versions_notebook
  ON public.notebook_environment_versions(notebook_id, locked_at DESC);

-- Workspace scans (RLS join optimization).
CREATE INDEX IF NOT EXISTS idx_notebook_env_versions_workspace
  ON public.notebook_environment_versions(workspace_id);

-- Cache-hit lookup: "do we already have this exact lock anywhere?"
-- Useful in Phase 7's image-tag dedup path. Cheap to maintain (one
-- column index, populated on every insert).
CREATE INDEX IF NOT EXISTS idx_notebook_env_versions_lock_hash
  ON public.notebook_environment_versions(lock_hash);


-- ──────────────────────────────────────────────────────────────────
-- 3. RLS
-- ──────────────────────────────────────────────────────────────────
-- Read: workspace members.
-- Write: deny-default — env-builder + the rollback API both write
-- via service-role.

ALTER TABLE public.notebook_environment_versions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS notebook_env_versions_select
  ON public.notebook_environment_versions;
CREATE POLICY notebook_env_versions_select
  ON public.notebook_environment_versions
  FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS notebook_env_versions_deny_insert
  ON public.notebook_environment_versions;
CREATE POLICY notebook_env_versions_deny_insert
  ON public.notebook_environment_versions
  FOR INSERT TO authenticated
  WITH CHECK (false);

DROP POLICY IF EXISTS notebook_env_versions_deny_update
  ON public.notebook_environment_versions;
CREATE POLICY notebook_env_versions_deny_update
  ON public.notebook_environment_versions
  FOR UPDATE TO authenticated
  USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS notebook_env_versions_deny_delete
  ON public.notebook_environment_versions;
CREATE POLICY notebook_env_versions_deny_delete
  ON public.notebook_environment_versions
  FOR DELETE TO authenticated
  USING (false);


NOTIFY pgrst, 'reload schema';


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- + 1 table: notebook_environment_versions — append-only build log.
-- + 3 indexes: timeline (notebook+date), workspace, lock_hash.
-- + RLS: workspace members read; deny-default writes.
-- + No backfill: existing notebook_environments rows have whatever
--   their last successful build produced as their "current" lock,
--   but no historical chain. The next Build emits version 1 on top
--   of the existing current. This is honest: pre-Phase-6 builds
--   were never auditable in the first place.
-- ═══════════════════════════════════════════════════════════════════
