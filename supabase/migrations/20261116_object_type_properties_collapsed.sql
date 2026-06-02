-- ═══════════════════════════════════════════════════════════════════
-- 20261116_object_type_properties_collapsed.sql
-- Persist the expand/collapse state of each object type's group in the
-- global Properties section so it survives a refresh.
--
-- Stored on the object type (workspace-shared, not per-user). Default
-- false = expanded. Idempotent.
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE public.object_types
  ADD COLUMN IF NOT EXISTS properties_collapsed boolean NOT NULL DEFAULT false;
