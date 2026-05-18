-- ═══════════════════════════════════════════════════════════════════
-- 20260720_pipeline_run_problems.sql
--
-- Phase 7 — Traceability persistence for the pipeline transform path.
--
-- Every `runTransformStack` invocation can produce a list of
-- ProblemReport entries (compile errors, runtime fallback counts,
-- capability gaps, type drift, …). This migration adds a satellite
-- table where those reports are persisted alongside the resulting
-- dataset materialization so an admin / user can:
--
--   1. Inspect the recent run history of a pipeline and see what
--      went wrong (per-widget breakdown).
--   2. Aggregate problem codes across runs to spot recurring issues
--      (e.g. PostGIS missing in a workspace, frequent NULL fallback).
--   3. Filter by severity to alert on hard errors only.
--
-- We do NOT introduce a `pipeline_runs` table here — each run is
-- already represented by the new dataset_id it produces. The problems
-- table FKs to `pipelines.id` and (optionally) `datasets.id` so
-- problems persist past dataset deletion when the user just wants
-- archival traceability.
--
-- Tables in this file:
--   pipeline_run_problems — one row per ProblemReport
--
-- Prerequisites:
--   - 20260418_workspaces.sql       (workspaces, user_workspace_ids)
--   - 20260703_pipelines.sql        (pipelines table)
--
-- Idempotency: every statement guarded with IF [NOT] EXISTS.
-- Rollback:
--   DROP TABLE IF EXISTS public.pipeline_run_problems CASCADE;
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. pipeline_run_problems — ProblemReport persistence
-- ──────────────────────────────────────────────────────────────────
-- One row per ProblemReport emitted during a run. Rows are
-- workspace-scoped via RLS. The (`code`, `created_at`) compound
-- index powers the per-code time-series telemetry view; the
-- (`pipeline_id`, `created_at` DESC) index powers the per-pipeline
-- history fetch.
CREATE TABLE IF NOT EXISTS public.pipeline_run_problems (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Tenancy / lineage --------------------------------------------------
  workspace_id  uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  pipeline_id   uuid        NOT NULL REFERENCES public.pipelines(id)  ON DELETE CASCADE,
  -- The new dataset materialised by this run (NULL when the source of
  -- the problems is preview-only or the run aborted before insert).
  dataset_id    uuid        REFERENCES public.datasets(id) ON DELETE SET NULL,

  -- ProblemReport payload (mirror of lib/pipelines/problems.ts) -------
  widget_id     text        NOT NULL,
  severity      text        NOT NULL CHECK (severity IN ('error','warning','info')),
  dimension     text        NOT NULL CHECK (dimension IN (
    'compile','schema','param','type-guard',
    'null-handling','runtime-fallback','drift','dependency'
  )),
  code          text        NOT NULL,
  message       text        NOT NULL,
  actionable    text,
  -- Structured payload (e.g. column name, fn, expectedGroup, etc.)
  context       jsonb       NOT NULL DEFAULT '{}'::jsonb,
  -- Runtime-fallback transforms also report a row count for the
  -- failPredicate. Stored separately so /health aggregates can sum
  -- impact across runs without parsing context.
  fallback_count integer,

  created_by    text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Per-pipeline recent-history fetch (powers /api/pipelines/<id>/problems).
CREATE INDEX IF NOT EXISTS idx_pipeline_run_problems_pipeline_recent
  ON public.pipeline_run_problems(pipeline_id, created_at DESC);

-- Per-workspace code aggregation (powers /api/pipelines/<id>/health
-- and the future telemetry dashboard).
CREATE INDEX IF NOT EXISTS idx_pipeline_run_problems_workspace_code
  ON public.pipeline_run_problems(workspace_id, code, created_at DESC);

-- Severity filter for "show me only errors".
CREATE INDEX IF NOT EXISTS idx_pipeline_run_problems_severity_recent
  ON public.pipeline_run_problems(workspace_id, severity, created_at DESC);

-- Per-widget cross-run history (UI badge: "this widget hit X errors
-- in the last 30 days").
CREATE INDEX IF NOT EXISTS idx_pipeline_run_problems_widget
  ON public.pipeline_run_problems(pipeline_id, widget_id, created_at DESC);


-- ──────────────────────────────────────────────────────────────────
-- 2. RLS — workspace tenancy
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.pipeline_run_problems ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pipeline_run_problems_select ON public.pipeline_run_problems;
CREATE POLICY pipeline_run_problems_select
  ON public.pipeline_run_problems FOR SELECT
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS pipeline_run_problems_insert ON public.pipeline_run_problems;
CREATE POLICY pipeline_run_problems_insert
  ON public.pipeline_run_problems FOR INSERT
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

-- No UPDATE policy — problems are immutable telemetry. DELETE flows
-- through the FK ON DELETE CASCADE from pipelines / workspaces.
DROP POLICY IF EXISTS pipeline_run_problems_delete ON public.pipeline_run_problems;
CREATE POLICY pipeline_run_problems_delete
  ON public.pipeline_run_problems FOR DELETE
  USING (workspace_id IN (SELECT user_workspace_ids()));


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- 1 table created: pipeline_run_problems
-- 4 indexes: pipeline_recent, workspace_code, severity_recent, widget
-- 3 RLS policies: select/insert/delete (no update — immutable)
-- Workspace scoping via user_workspace_ids(); cascades from pipelines
--   and datasets so deleting either cleans up problem rows.
-- Idempotent via IF [NOT] EXISTS / DROP IF EXISTS.
-- ═══════════════════════════════════════════════════════════════════
