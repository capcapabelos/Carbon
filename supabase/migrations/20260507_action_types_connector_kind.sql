-- ═══════════════════════════════════════════════════════════════════
-- 20260507_action_types_connector_kind.sql
--
-- Adds the 'connector' kind to action_types so we can store action
-- types that target third-party services (Airtable, Supabase, etc.).
-- Connector actions always reference a backing Object Type — the
-- target_object_type_id column is required for them, same as for
-- kind='object'.
-- ═══════════════════════════════════════════════════════════════════

-- ── 1. kind CHECK ──────────────────────────────────────────────────
ALTER TABLE public.action_types
  DROP CONSTRAINT IF EXISTS action_types_kind_check;

ALTER TABLE public.action_types
  ADD CONSTRAINT action_types_kind_check
  CHECK (kind IN (
    'object', 'link', 'connector', 'function', 'webhook', 'interface', 'notification'
  ));

-- ── 2. target ↔ kind CHECK ────────────────────────────────────────
ALTER TABLE public.action_types
  DROP CONSTRAINT IF EXISTS action_types_target_matches_kind;

ALTER TABLE public.action_types
  ADD CONSTRAINT action_types_target_matches_kind
  CHECK (
       (kind = 'object'    AND target_object_type_id IS NOT NULL AND target_link_type_id IS NULL)
    OR (kind = 'link'      AND target_link_type_id   IS NOT NULL AND target_object_type_id IS NULL)
    OR (kind = 'connector' AND target_object_type_id IS NOT NULL AND target_link_type_id IS NULL)
    OR (kind NOT IN ('object', 'link', 'connector'))
  );
