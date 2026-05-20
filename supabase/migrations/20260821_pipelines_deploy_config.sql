-- ═══════════════════════════════════════════════════════════════════
-- 20260821_pipelines_deploy_config.sql
--
-- Pipeline Deploy — Phase A: output folder picker
--
-- Adds a per-pipeline `deploy_config` JSONB column to hold deploy-time
-- settings that AREN'T part of the canvas DAG (and would otherwise
-- race with the canvas auto-save's whole-spec PATCH). The first field
-- it carries is `outputFolderId`: where in the user's Files tree the
-- produced datasets should land. `null` / missing = same folder as
-- the source dataset (current default).
--
-- Shape kept open so future fields slot in cleanly:
--   { outputFolderId: uuid | null,
--     outputFolderPath: text | null,
--     ...future per-pipeline build options }
--
-- Prerequisites:
--   - pipelines table (20260703 + later)
--
-- Idempotency: ADD COLUMN IF NOT EXISTS.
-- Rollback:
--   ALTER TABLE public.pipelines DROP COLUMN IF EXISTS deploy_config;
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE public.pipelines
  ADD COLUMN IF NOT EXISTS deploy_config jsonb NOT NULL DEFAULT '{}'::jsonb;

-- No new indexes — `deploy_config` is read only at deploy time
-- (already a uuid lookup) + at panel mount (already a single-row read).
-- Adding a GIN index would just bloat the table for no hot read path.

NOTIFY pgrst, 'reload schema';
