-- ═══════════════════════════════════════════════════════════════════
-- 20260622_schema_dependencies.sql
--
-- Phase 3 of the schema-enforcement paradigm.
--
-- Where Phase 2 made schema EVOLUTION traceable (every dataset
-- carries a versioned history), Phase 3 makes schema CONSUMPTION
-- traceable. Every consumer that reads dataset columns — object
-- types, dashboard widgets, graph catalogs, ML training runs,
-- future SDK pinning — declares which columns of which dataset
-- it depends on, pinned to a specific schema version.
--
-- The payoff: when a new schema version is recorded, we can compute
-- exactly which consumers are affected and at what severity
-- (breaking / compatible / unaffected) using the canonical type
-- system's compatGroup vocabulary. That's the foundation for the
-- Foundry-style "impact panel" UX where editing a schema shows the
-- downstream blast radius before you save.
--
-- v1 scope (this migration): infrastructure only.
--   · `schema_dependencies` table.
--   · RLS pattern matching the rest of workspace-derived tables.
--
-- Out of scope (later phases / commits):
--   · Wiring all 5 consumers (object types lands now; dashboards,
--     graphs, ML, action types follow in their own commits).
--   · Notification/event when a version recording produces breaking
--     impact (the AI Knowledge Reactor pattern from
--     ai/knowledge-sync-reactor.ts is the natural parallel).
--   · Direction-aware widening within compatGroups (Long → Short
--     should be flagged breaking even though compatGroup matches;
--     v1 keeps the relaxed rule "same compatGroup = compatible").
--
-- Tenancy: workspace_id is denormalized for fast RLS. Consumer ids
-- are stored as text (not FK-constrained) because consumer_kind is
-- polymorphic — we'd need separate FK columns per kind to get
-- referential integrity, which we'll add only if orphans become a
-- real maintenance problem. Phase 3a relies on consumer-side
-- cleanup hooks (delete object_type → unregister its deps).
--
-- Idempotency: every statement uses IF [NOT] EXISTS / OR REPLACE.
--
-- Prerequisites:
--   - public.datasets, public.dataset_schema_versions
--   - workspaces + user_workspace_ids()
--
-- Rollback:
--   DROP TABLE IF EXISTS public.schema_dependencies;
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. schema_dependencies table
-- ──────────────────────────────────────────────────────────────────
-- One row per (consumer_kind, consumer_id, dataset_id) triple. A
-- consumer that depends on N datasets gets N rows. A consumer that
-- depends on 1 dataset and references 5 columns gets 1 row with
-- column_refs jsonb = ['col1','col2','col3','col4','col5'].
--
-- `pinned_version_id` is the version_id at the moment the
-- dependency was registered. `last_acknowledged_version_id` tracks
-- the most recent version the consumer has been "marked OK with"
-- (Phase 3+ adds explicit user acknowledgment UX).
--
-- `follow_mode` declares how drift is handled:
--   · 'pinned'           — never auto-advance; user must acknowledge.
--   · 'auto_compatible'  — auto-advance to head when changes are
--                          compatible (added cols, same compatGroup
--                          type changes); flag if breaking.
--   · 'auto_head'        — always head; breaking changes propagate
--                          immediately (ML snapshot pattern, where
--                          the consumer wants live data).
-- v1 of object_type wiring uses 'auto_compatible' — sensible default.

CREATE TABLE IF NOT EXISTS public.schema_dependencies (
  id                              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id                    uuid        NOT NULL,

  consumer_kind                   text        NOT NULL
                                              CHECK (consumer_kind IN (
                                                'object_type',
                                                'dashboard_widget',
                                                'graph_catalog',
                                                'ml_training_run',
                                                'action_type_binding',
                                                'notebook_pin'
                                              )),
  consumer_id                     text        NOT NULL,

  dataset_id                      uuid        NOT NULL REFERENCES public.datasets(id) ON DELETE CASCADE,

  -- The version the consumer was bound against. Nullable because
  -- some consumers may register before any version exists (rare;
  -- safety against ordering races during multi-step creation).
  pinned_version_id               uuid REFERENCES public.dataset_schema_versions(id) ON DELETE SET NULL,
  last_acknowledged_version_id    uuid REFERENCES public.dataset_schema_versions(id) ON DELETE SET NULL,

  -- Array of column NAMES the consumer references. Stored as jsonb
  -- not text[] for symmetry with the rest of the platform (no array
  -- type aversion — just consistency).
  column_refs                     jsonb       NOT NULL DEFAULT '[]'::jsonb,

  follow_mode                     text        NOT NULL DEFAULT 'auto_compatible'
                                              CHECK (follow_mode IN ('pinned', 'auto_compatible', 'auto_head')),

  -- Optional metadata that consumer-side wiring can attach (e.g.,
  -- "widget_field='fieldX'" for dashboards, "feature_role='target'"
  -- for ML). Free-form by design — keeps the table consumer-agnostic.
  metadata                        jsonb       NOT NULL DEFAULT '{}'::jsonb,

  created_at                      timestamptz NOT NULL DEFAULT now(),
  updated_at                      timestamptz NOT NULL DEFAULT now(),

  UNIQUE (consumer_kind, consumer_id, dataset_id)
);

CREATE INDEX IF NOT EXISTS idx_schema_dependencies_dataset
  ON public.schema_dependencies(dataset_id);
CREATE INDEX IF NOT EXISTS idx_schema_dependencies_consumer
  ON public.schema_dependencies(consumer_kind, consumer_id);
CREATE INDEX IF NOT EXISTS idx_schema_dependencies_workspace
  ON public.schema_dependencies(workspace_id);

DROP TRIGGER IF EXISTS schema_dependencies_set_updated_at ON public.schema_dependencies;
CREATE TRIGGER schema_dependencies_set_updated_at
  BEFORE UPDATE ON public.schema_dependencies
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE public.schema_dependencies ENABLE ROW LEVEL SECURITY;

-- Reads: workspace members can SELECT their workspace's dependencies.
DROP POLICY IF EXISTS schema_dependencies_select ON public.schema_dependencies;
CREATE POLICY schema_dependencies_select
  ON public.schema_dependencies
  FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

-- Writes: deny-default. Service-role inserts via the lib helpers;
-- authenticated sessions never insert directly because the wiring
-- decisions live server-side (object_type create handler, dashboard
-- save handler, etc).
DROP POLICY IF EXISTS schema_dependencies_deny_writes ON public.schema_dependencies;
CREATE POLICY schema_dependencies_deny_writes
  ON public.schema_dependencies
  FOR INSERT TO authenticated
  WITH CHECK (false);
DROP POLICY IF EXISTS schema_dependencies_deny_updates ON public.schema_dependencies;
CREATE POLICY schema_dependencies_deny_updates
  ON public.schema_dependencies
  FOR UPDATE TO authenticated
  USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS schema_dependencies_deny_deletes ON public.schema_dependencies;
CREATE POLICY schema_dependencies_deny_deletes
  ON public.schema_dependencies
  FOR DELETE TO authenticated
  USING (false);


NOTIFY pgrst, 'reload schema';


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- + 1 table:                     schema_dependencies
-- + 3 supporting indexes (dataset, consumer, workspace)
-- + 1 trigger:                   set_updated_at
-- + 4 RLS policies (1 SELECT, 3 deny-default for write paths)
-- + No data backfill — dependencies are populated forward by the
--   consumer-side wiring (object_types in this same PR; dashboards/
--   graphs/ML/notebooks in subsequent commits).
-- ═══════════════════════════════════════════════════════════════════
