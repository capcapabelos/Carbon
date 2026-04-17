-- ═══════════════════════════════════════════════════════════════════
-- 20260510_objects_metadata_column.sql
--
-- Adds a `metadata` jsonb column to the `objects` table so the
-- ActionType wrapper (and any future integration) can persist
-- external-source audit data per object — raw response payload,
-- sync timestamp, origin action_type_id, etc.
--
-- Idempotent: IF NOT EXISTS so re-running is safe.  Default `{}`
-- keeps all existing rows valid without a backfill.
--
-- Refreshes PostgREST's schema cache at the end so the new column
-- is visible to the API immediately without a manual reload.
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE public.objects
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.objects.metadata IS
  'Free-form audit data attached by the system (not user-editable). '
  'Populated by action_type executions under metadata.external_source '
  'with { action_type_id, service, resource, operation, synced_at, raw }.';

-- Nudge PostgREST to reload its schema cache.
NOTIFY pgrst, 'reload schema';
