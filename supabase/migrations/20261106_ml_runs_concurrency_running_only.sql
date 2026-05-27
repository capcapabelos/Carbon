-- ═══════════════════════════════════════════════════════════════════
-- 20261106_ml_runs_concurrency_running_only.sql
--
-- Relax the workspace-level concurrency cap on ml_training_runs.
--
-- Phase 0 (migration 20261101) installed a partial UNIQUE index over
-- `(workspace_id) WHERE status IN ('pending','running')`. That made
-- sense when the only path to creating a run was "Save + Run as one
-- gesture" — at most one in-flight training per workspace.
--
-- The Foundry-parity refactor split that gesture into two steps:
--   1. Save changelog → INSERT a row with status='pending', NO BullMQ
--      enqueue. This is a placeholder waiting for the user to start it.
--   2. Overview blue button → enqueue BullMQ, status flips to 'running'.
--
-- With the old constraint a workspace could only ever hold ONE pending
-- placeholder. A second Save (same model or a different one in the same
-- workspace) hit a unique_violation and the row creation failed
-- silently. The user saw the empty "No training runs yet" state and
-- thought the Save had no effect.
--
-- The real intent of the cap is: at most one training **actually
-- running** per workspace at a time. Pending placeholders are queues —
-- they don't hold worker slots. Reflect that in the index.
--
-- Idempotent: DROP IF EXISTS then CREATE IF NOT EXISTS. Re-runs are a
-- no-op once the new index is in place.
-- ═══════════════════════════════════════════════════════════════════

DROP INDEX IF EXISTS public.uniq_mltr_workspace_active;

CREATE UNIQUE INDEX IF NOT EXISTS uniq_mltr_workspace_running
  ON public.ml_training_runs(workspace_id)
  WHERE status = 'running';

NOTIFY pgrst, 'reload schema';
