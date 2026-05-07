-- ═══════════════════════════════════════════════════════════════════
-- 20260638_node_baseline_libraries.sql
--
-- Singleton table that mirrors `pip list --format=json` from the Hub
-- container's /srv/venv venv. The LibrariesPanel reads this when a
-- notebook has no per-notebook lock yet, so the user sees the actual
-- pre-installed packages instead of "No libraries yet".
--
-- Why a Supabase table (instead of fetching the Hub directly):
--   · Earlier iterations tried Vercel→Hub server-side proxy (failed
--     because the Hub URL env var wasn't in the Vercel runtime),
--     browser-direct fetch via /services/storely-platform/* (failed
--     because CHP enforces auth on services with OAuth clients), and
--     a custom Hub extra_handlers route (failed at CORS).
--   · Both ends of this paradigm (Hub & Vercel) ALREADY talk to
--     Supabase with the same service-role credentials that exist on
--     every deploy by definition. Routing the data through Supabase
--     adds zero new auth surface and zero new network hops.
--   · The list is small (~80-100 rows worth of name+version pairs)
--     and changes only when the Hub Docker image is rebuilt, so a
--     singleton row with a JSONB blob is the right shape.
--
-- Update cadence:
--   · Hub publishes on every container start. If the image hasn't
--     changed the row gets re-written with identical content (cheap).
--   · `updated_at` rotates regardless — operators can answer
--     "when did the baseline last change?" without consulting Docker
--     image digests.
--
-- Tenancy:
--   · The list is global, not per-workspace — anything in /srv/venv
--     is the same for every kernel using the baseline image.
--   · Read: any authenticated user.
--   · Write: deny-default; the Hub writes via service-role.
--
-- Rollback:
--   DROP TABLE IF EXISTS public.node_baseline_libraries;
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.node_baseline_libraries (
  -- Pinned to id=1 so there's exactly one row, ever. Updates are
  -- UPSERTs against this constant key. Cleaner than a "is_current"
  -- flag pattern and avoids tombstone rows from old image digests.
  id           smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),

  -- Output of `pip list --format=json` from /srv/venv. Each entry is
  -- { "name": "<pkg>", "version": "<ver>" }. Stored as jsonb so
  -- queries can `->` into it without parsing on the read side.
  libraries    jsonb NOT NULL,

  -- Optional fingerprint of the Hub image that produced this list.
  -- Lets ops trace "this list came from image sha256:..." without
  -- consulting Railway directly. NULL when the Hub couldn't read
  -- its own image digest at boot (rare).
  hub_image    text,

  updated_at   timestamptz NOT NULL DEFAULT now()
);


-- ──────────────────────────────────────────────────────────────────
-- RLS
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.node_baseline_libraries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS node_baseline_libs_select
  ON public.node_baseline_libraries;
CREATE POLICY node_baseline_libs_select
  ON public.node_baseline_libraries
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS node_baseline_libs_deny_insert
  ON public.node_baseline_libraries;
CREATE POLICY node_baseline_libs_deny_insert
  ON public.node_baseline_libraries
  FOR INSERT TO authenticated
  WITH CHECK (false);

DROP POLICY IF EXISTS node_baseline_libs_deny_update
  ON public.node_baseline_libraries;
CREATE POLICY node_baseline_libs_deny_update
  ON public.node_baseline_libraries
  FOR UPDATE TO authenticated
  USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS node_baseline_libs_deny_delete
  ON public.node_baseline_libraries;
CREATE POLICY node_baseline_libs_deny_delete
  ON public.node_baseline_libraries
  FOR DELETE TO authenticated
  USING (false);


NOTIFY pgrst, 'reload schema';


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- + 1 singleton table: node_baseline_libraries (id=1 always).
-- + RLS: authenticated read, deny-default writes (service-role only).
-- + No backfill: Hub will populate the row on its next boot.
-- ═══════════════════════════════════════════════════════════════════
