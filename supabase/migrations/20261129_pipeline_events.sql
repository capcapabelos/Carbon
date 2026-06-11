-- ═══════════════════════════════════════════════════════════════════
-- 20261129_pipeline_events.sql
--
-- Pipeline audit event log — the chronological registry behind the
-- "View changes" rail panel. Every mutation the canvas commits to its
-- spec (node created / removed / renamed / reconfigured, link
-- connected / disconnected) appends one row here, stamped with the
-- actor (Clerk user id) and a server timestamp. The panel reads the
-- feed back ordered by time so a user sees exactly what happened to a
-- pipeline, when, and by whom.
--
-- Derivation chokepoint: events are computed client-side from the
-- spec diff (old → new) at autosave and POSTed in batch to
-- /api/pipelines/<id>/events. Deriving from the persisted-spec delta
-- (rather than instrumenting every individual mutation handler) means
-- one funnel captures everything that actually changes the pipeline.
--
-- Shape decisions:
--   · `actor_id` is the Clerk user id stamped server-side from the
--     request's auth context (never trusted from the body), mirroring
--     deployed_pipelines.triggered_by. `actor_name` is a best-effort
--     display label the client passes for rendering.
--   · `event_type` speaks a small, fixed vocabulary the panel maps to
--     glyphs + colours; `target_kind` is the artifact family.
--   · `metadata` carries the structured detail a summary can't (rename
--     from/to, link endpoints, changed fields) for richer rows later.
--
-- Tables:
--   pipeline_events — append-only, one row per committed change.
--
-- Idempotency: every statement guarded with IF [NOT] EXISTS.
-- Rollback:
--   DROP TABLE IF EXISTS public.pipeline_events CASCADE;
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.pipeline_events (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  pipeline_id   uuid        NOT NULL REFERENCES public.pipelines(id) ON DELETE CASCADE,
  workspace_id  uuid        NOT NULL,

  -- Clerk user id (auth.jwt().sub) OR 'api-key:<keyId>' — stamped from
  -- the request's auth context, same source as deployed_pipelines.
  actor_id      text        NOT NULL,
  -- Best-effort display name for the actor, passed by the client.
  actor_name    text,

  event_type    text        NOT NULL
    CHECK (event_type IN ('created', 'removed', 'renamed', 'updated', 'connected', 'disconnected')),

  -- Artifact family the event is about. 'link' = an edge between nodes.
  target_kind   text        NOT NULL,
  -- Canvas node id / edge id the event concerns.
  target_id     text,
  -- Human label of the target at the time of the event.
  target_label  text,

  -- One-line, render-ready summary (e.g. 'Renamed split "A" → "Tier"').
  summary       text        NOT NULL,
  -- Structured detail: { from, to } for renames, { source, target } for
  -- links, { fields: [...] } for reconfigurations.
  metadata      jsonb       NOT NULL DEFAULT '{}'::jsonb,

  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Hot read path: "this pipeline's feed, newest first".
CREATE INDEX IF NOT EXISTS idx_pipeline_events_pipeline_recent
  ON public.pipeline_events (pipeline_id, created_at DESC);

COMMENT ON TABLE public.pipeline_events IS
  'Append-only audit log of pipeline spec mutations (node created/removed/renamed/updated, link connected/disconnected). One row per committed change, stamped with actor + server timestamp. Read by the View changes rail panel as a chronological feed.';

-- ──────────────────────────────────────────────────────────────────
-- RLS — workspace tenancy
-- ──────────────────────────────────────────────────────────────────
-- SELECT + INSERT are workspace-scoped (the panel reads the feed; the
-- canvas appends through the API route with the caller's context). No
-- UPDATE / DELETE policy — the log is append-only; rows die only with
-- the parent pipeline (ON DELETE CASCADE).
ALTER TABLE public.pipeline_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pipeline_events_select ON public.pipeline_events;
CREATE POLICY pipeline_events_select
  ON public.pipeline_events FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS pipeline_events_insert ON public.pipeline_events;
CREATE POLICY pipeline_events_insert
  ON public.pipeline_events FOR INSERT
  TO authenticated
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- 1 table: pipeline_events
-- 1 index: pipeline_recent
-- RLS: SELECT / INSERT workspace-scoped; append-only (no UPDATE/DELETE)
-- ═══════════════════════════════════════════════════════════════════

NOTIFY pgrst, 'reload schema';
