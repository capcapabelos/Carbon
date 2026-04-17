-- ═══════════════════════════════════════════════════════════════════
-- Workspaces — action_types (first-class ontology entity)
-- ═══════════════════════════════════════════════════════════════════
--
-- Stores Action Types: reusable, user-executable operations defined on
-- top of the ontology. Today only `kind='object' | 'link'` ship from
-- the UI, but the schema is deliberately polymorphic so upcoming
-- variants (function, webhook, interface, notification, …) slot in
-- without structural changes.
--
-- Design notes
-- ────────────
-- 1) Polymorphism
--    · `kind`       → taxonomy bucket.
--    · `operation`  → sub-variant within a kind (e.g. 'create' /
--                      'modify' / 'modify_or_create' / 'delete' for
--                      object; 'add_link' / 'delete_link' / … for
--                      link). Kept free-text on purpose so new kinds
--                      can ship without a DB migration.
--    · `config`     → JSONB holding the variant-specific mapping. The
--                      app knows the shape per (kind, operation) tuple
--                      (see ActionTypeConfig in the wizard).
--
-- 2) Target integrity
--    · Concrete FKs for the two kinds that already ship (`object`,
--      `link`). CHECK constraint enforces the right column is set.
--    · Future kinds (function, webhook, …) store their target refs
--      inside `config.target` — we'll add dedicated FK columns only
--      when a referential relationship needs to be enforced.
--
-- 3) Submission criteria
--    · Persisted as JSONB for flexibility. Gating is centralized in
--      application code (roleHasPermission + submission.mode
--      dispatch), so RLS does not need to know about it.
--
-- 4) Security
--    · Standard workspace-scoped RLS: a row is visible / writable iff
--      its `workspace_id` is in the caller's `user_workspace_ids()`.
--      Same paradigm as `object_types`, `link_types`, `projects`.
--
-- Rollback
--   DROP POLICY IF EXISTS "action_types_workspace" ON action_types;
--   ALTER TABLE action_types DISABLE ROW LEVEL SECURITY;
--   DROP TABLE IF EXISTS action_types;
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

-- ──────────────────────────────────────────────────────────────────
-- Table
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.action_types (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id            uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,

  -- Taxonomy
  kind                    text NOT NULL CHECK (kind IN (
                            'object', 'link', 'function', 'webhook', 'interface', 'notification'
                          )),
  operation               text NOT NULL,

  -- Typed targets (FK integrity for the kinds that already ship)
  target_object_type_id   uuid REFERENCES public.object_types(id) ON DELETE CASCADE,
  target_link_type_id     uuid REFERENCES public.link_types(id)   ON DELETE CASCADE,

  -- Display / identity
  name                    text NOT NULL,
  description             text NOT NULL DEFAULT ''::text,
  icon                    text NOT NULL DEFAULT 'take-action'::text,
  color                   text NOT NULL DEFAULT '#5c7080'::text,
  status                  text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'draft', 'archived')),

  -- Variant-specific mapping (shape depends on kind + operation — see app types)
  config                  jsonb NOT NULL DEFAULT '{}'::jsonb,

  -- Who can execute — persisted here, enforced in app code
  submission              jsonb NOT NULL DEFAULT '{"mode":"organization","roles":[],"userIds":[]}'::jsonb,

  -- Project placement (no FK — "projects" are project_files rows with
  -- type='project'; tree position lives in the companion project_files
  -- mirror row, which IS tied to project_files via source_id).
  project_id              uuid,

  -- Extensibility
  metadata                jsonb NOT NULL DEFAULT '{}'::jsonb,

  -- Audit
  created_by              text,
  updated_by              text,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now(),

  -- Integrity: target column must match `kind` for the two current FK-backed kinds
  CONSTRAINT action_types_target_matches_kind CHECK (
       (kind = 'object' AND target_object_type_id IS NOT NULL AND target_link_type_id IS NULL)
    OR (kind = 'link'   AND target_link_type_id   IS NOT NULL AND target_object_type_id IS NULL)
    OR (kind NOT IN ('object', 'link'))
  )
);

-- ──────────────────────────────────────────────────────────────────
-- Indexes
-- ──────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS action_types_workspace_status_idx
  ON public.action_types(workspace_id, status);
CREATE INDEX IF NOT EXISTS action_types_project_id_idx
  ON public.action_types(project_id);
CREATE INDEX IF NOT EXISTS action_types_target_object_type_idx
  ON public.action_types(target_object_type_id);
CREATE INDEX IF NOT EXISTS action_types_target_link_type_idx
  ON public.action_types(target_link_type_id);
CREATE INDEX IF NOT EXISTS action_types_kind_operation_idx
  ON public.action_types(kind, operation);

-- ──────────────────────────────────────────────────────────────────
-- RLS
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.action_types ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "action_types_workspace" ON public.action_types;
CREATE POLICY "action_types_workspace" ON public.action_types
  FOR ALL TO authenticated
  USING      (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

COMMIT;
