-- ═══════════════════════════════════════════════════════════════════
-- 20260602_drop_legacy_populate_objects_trigger.sql
--
-- Removes the legacy trigger on `object_type_datasets` that tried to
-- auto-populate objects and infer properties when a dataset was linked.
-- Like the triggers dropped in 20260601, this one was created directly
-- in the Supabase dashboard (never version-controlled) and broke after
-- the workspaces refactor in 20260419 renamed
-- `object_types.user_id` → `object_types.created_by`.
--
-- Failure surface: the trigger function's first statement is
--     SELECT id, user_id, primary_key_column, title_column
--       INTO v_ot FROM object_types WHERE id = NEW.object_type_id;
-- which errors out with 42703 ("column user_id does not exist") the
-- moment anyone inserts/upserts into object_type_datasets — the Create
-- Object Type flow included.
--
-- Why drop (not patch):
--   • Duplicates `syncDatasetToObjects()` in app/api/model/objects/sync.ts,
--     which is now explicitly invoked by both POST (handleCreateObjectType)
--     and PATCH (link-dataset action) flows.
--   • The TS implementation is superior: streaming pagination, bounded
--     memory, progress callbacks, error collection, unbounded row count.
--   • The trigger's property-inference side-effect is dead-defensive —
--     the wizard always passes explicit properties.
--   • Auditable, versioned, and debuggable in TS; opaque and untrackable
--     as a DB trigger.
--
-- `trg_otd_updated_at` / `fn_otd_updated_at` on the same table stays —
-- it's a trivial, correct updated_at stamper.
-- ═══════════════════════════════════════════════════════════════════

DROP TRIGGER  IF EXISTS trg_populate_objects_on_dataset_link ON public.object_type_datasets;
DROP FUNCTION IF EXISTS public.fn_populate_objects_from_dataset();

-- Nudge PostgREST's schema cache.
NOTIFY pgrst, 'reload schema';
