-- 20260926_notebook_adapter_state.sql
--
-- Track whether a notebook has a registered model adapter, so the
-- Training Studio "Import from a notebook" picker can gate on adapter
-- presence WITHOUT having to list the named-server filesystem.
--
-- Why: before this migration, the picker had to call Jupyter's
-- Contents API to verify the sibling `<name>_adapter.py` file
-- existed. That made the gate brittle — the server has to be running,
-- the platform token has to authenticate, and a paused notebook
-- looked the same as one with no adapter. Three columns on `notebooks`
-- give us a DB-side source of truth that the picker reads in O(1)
-- regardless of Hub state.
--
-- Write path: AliasSidebar fires `POST /api/notebooks/:id/adapter`
-- after creating the .py via the snippet bridge. The publish endpoint
-- also writes here as a secondary path so adapters created outside
-- AliasSidebar (manual file creation, future CLI) get tracked the
-- first time they actually ship.
--
-- Self-healing: when the picker scan runs AND the Hub responds
-- quickly, an opportunistic HEAD verifies the .py still exists on
-- disk. If not, the API nullifies the columns. `last_verified_at`
-- gates how often that verification fires so we don't hammer Hub on
-- every picker open.

ALTER TABLE public.notebooks
  ADD COLUMN adapter_class            text,
  ADD COLUMN adapter_file_name        text,
  ADD COLUMN adapter_last_verified_at timestamptz;

-- Both-or-neither invariant. Either we have a complete pointer
-- (class + file name) or no adapter at all. Eliminates the
-- "half-recorded" edge case (e.g. an aborted write that left class
-- set but filename null).
ALTER TABLE public.notebooks
  ADD CONSTRAINT notebooks_adapter_state_consistent CHECK (
    (adapter_class IS NULL AND adapter_file_name IS NULL)
    OR (adapter_class IS NOT NULL AND adapter_file_name IS NOT NULL)
  );

-- Partial index — picker scans only ever care about notebooks WITH
-- an adapter. Skipping the null rows keeps the index small even as
-- the notebooks table grows (most rows will be null in practice).
CREATE INDEX notebooks_with_adapter_idx
  ON public.notebooks (workspace_id)
  WHERE adapter_class IS NOT NULL;
