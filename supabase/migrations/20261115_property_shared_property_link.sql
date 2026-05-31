-- ═══════════════════════════════════════════════════════════════════
-- 20261115_property_shared_property_link.sql
-- Link an object-type property to a shared property.
--
-- When a property is assigned a shared property, the shared property's
-- definition (display name + base type) replaces the property's own while
-- the backing column stays the same. We persist the link so the property
-- list can surface the shared indicator and the sidebar can pre-select it.
--
-- Nullable; references the project_files row (type = 'shared_property').
-- Stored as text (not a hard FK) so deleting the shared property artifact
-- doesn't cascade-break the property — the link simply goes stale.
-- Idempotent.
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE public.object_type_properties
  ADD COLUMN IF NOT EXISTS shared_property_id text;

CREATE INDEX IF NOT EXISTS idx_otp_shared_property_id
  ON public.object_type_properties (shared_property_id)
  WHERE shared_property_id IS NOT NULL;
