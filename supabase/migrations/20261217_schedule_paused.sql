-- ═══════════════════════════════════════════════════════════════════
-- 20261217_schedule_paused.sql
--
-- "Pause" for schedules — a runtime toggle ORTHOGONAL to the lifecycle
-- `state` (active/archived). A paused schedule stays `state='active'` (so it
-- still appears in the list with a Paused badge) but does NOT fire: the time
-- repeatable is removed while paused, the manual-run endpoint refuses, and the
-- worker skips it defensively. In-progress runs continue to completion.
--
-- Idempotent. Rollback: ALTER TABLE public.schedules DROP COLUMN IF EXISTS .paused;
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE public.schedules
  ADD COLUMN IF NOT EXISTS paused boolean NOT NULL DEFAULT false;

NOTIFY pgrst, 'reload schema';
