-- ═══════════════════════════════════════════════════════════════════
-- 20260604_drop_legacy_net_link_triggers.sql
--
-- Third batch in the Net/Brain cleanup. After dropping the four legacy
-- triggers on `object_types` (20260601) and the populate-objects trigger
-- on `object_type_datasets` (20260602), an audit of `link_types` and
-- `object_links` surfaced four more dashboard-defined triggers tied to
-- the deprecated Net subsystem:
--
--   • trg_net_stale_lt          ON link_types
--   • trg_net_stale_link        ON object_links
--   • trg_object_links_net_sync_insert  ON object_links
--   • trg_object_links_net_sync_delete  ON object_links
--
-- All four write to / flag the `net` or `net_mutations` tables, which
-- are explicitly deprecated by the OWL+DTDL+SHACL semantic redesign.
-- They are silent today (the Net tables still exist) but:
--
--   1. They run pointless work on every link mutation — latency tax on
--      a hot path (every object_link insert).
--   2. `trg_object_links_net_sync` is SECURITY DEFINER, bypassing RLS —
--      an attack surface with no benefit now that Net is dead weight.
--   3. They will hard-break link creation the moment the Net tables are
--      dropped (part of the redesign cleanup roadmap).
--
-- Kept triggers on these tables (all working correctly, no action):
--   • trg_instantiate_links_on_create   → fn_trigger_instantiate_links
--   • trg_reinstantiate_links_on_update → fn_trigger_reinstantiate_links
--   • trg_update_link_count             → update_link_count
-- ═══════════════════════════════════════════════════════════════════

-- ── Triggers ──
DROP TRIGGER IF EXISTS trg_net_stale_lt                 ON public.link_types;
DROP TRIGGER IF EXISTS trg_net_stale_link               ON public.object_links;
DROP TRIGGER IF EXISTS trg_object_links_net_sync_insert ON public.object_links;
DROP TRIGGER IF EXISTS trg_object_links_net_sync_delete ON public.object_links;

-- ── Functions ──
DROP FUNCTION IF EXISTS public.net_stale_on_lt();
DROP FUNCTION IF EXISTS public.net_stale_on_links();
DROP FUNCTION IF EXISTS public.trg_object_links_net_sync();

-- Nudge PostgREST's schema cache.
NOTIFY pgrst, 'reload schema';
