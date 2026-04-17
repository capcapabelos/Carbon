-- ═══════════════════════════════════════════════════════════════════
-- 20260509_action_type_executions_progress.sql
--
-- Lifts the append-only constraint on action_type_executions so the
-- streaming executor can update a single row incrementally with live
-- progress counters (upserted / updated / errors / duration) as each
-- batch completes.  The full `report` jsonb keeps a growing progress
-- snapshot under report.progress.
--
-- RLS: UPDATE is scoped to the user's workspaces.  Rows remain
-- undeletable (no DELETE policy).
-- ═══════════════════════════════════════════════════════════════════

DROP POLICY IF EXISTS action_type_executions_update ON public.action_type_executions;
CREATE POLICY action_type_executions_update
  ON public.action_type_executions FOR UPDATE
  USING      (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));
