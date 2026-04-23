-- ═══════════════════════════════════════════════════════════════════
-- 20260601_drop_legacy_object_types_triggers.sql
--
-- Removes four legacy triggers on `object_types` that were created
-- outside the repo (directly in the Supabase dashboard, pre-workspaces
-- refactor) and were never version-controlled.
--
-- All four reference `NEW.user_id` / `OLD.user_id` — but 20260419
-- renamed `object_types.user_id` → `object_types.created_by`. Since
-- PostgreSQL compiles trigger function bodies lazily, the breakage
-- only surfaces on the next INSERT/DELETE:
--
--     record "new" has no field "user_id"    (42703)
--
-- Why drop (not patch):
--   • trg_auto_brain / trg_auto_net / trg_brain_stale_on_type_del
--     belong to the deprecated Brain/Net subsystem (superseded by the
--     OWL+DTDL+SHACL semantic redesign — Net is explicitly deprecated,
--     Twin is being redefined).
--   • trg_auto_generate_actions duplicates handleCreateObjectType →
--     createDefaultActions() in app/api/model/route.ts (same
--     action_types: 'create','modify','delete'). The handler already
--     UPSERTs with onConflict, so dropping the trigger is safe.
--
-- Dropping the functions too (CASCADE not needed — no other deps).
-- ═══════════════════════════════════════════════════════════════════

-- ── Triggers ──
DROP TRIGGER IF EXISTS trg_auto_brain              ON public.object_types;
DROP TRIGGER IF EXISTS trg_auto_net                ON public.object_types;
DROP TRIGGER IF EXISTS trg_brain_stale_on_type_del ON public.object_types;
DROP TRIGGER IF EXISTS trg_auto_generate_actions   ON public.object_types;

-- ── Functions ──
DROP FUNCTION IF EXISTS public.auto_create_brain();
DROP FUNCTION IF EXISTS public.auto_create_net();
DROP FUNCTION IF EXISTS public.brain_stale_on_type_deleted();
DROP FUNCTION IF EXISTS public.auto_generate_object_actions();

-- Nudge PostgREST's schema cache.
NOTIFY pgrst, 'reload schema';
