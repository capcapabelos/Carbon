-- ═══════════════════════════════════════════════════════════════════
-- 20261225_lakehouse_read_router.sql
--
-- Stage 0b · Phase 0 — the read-router control plane + the freshness oracle..
--
-- Stage 0b migrates dataset-row READERS off hot Postgres onto the Stage-0a
-- Iceberg lakehouse, behind one seam (lib/lakehouse/read-router.ts) that routes
-- per-reader and per-dataset to Postgres or Iceberg, gated by a freshness
-- oracle, flippable by a DB UPDATE. This migration adds the three pieces that
-- seam needs:
--
--   1. lakehouse_read_flags   — per-reader runtime override of the read mode
--      (off / shadow / iceberg / iceberg_only), scoped global | workspace |
--      dataset. A flip/rollback is a one-row UPDATE, not a deploy.
--
--   2. lakehouse_read_parity  — evidence trail of Postgres-vs-Iceberg parity
--      checks (count today; keyset/typed once row_index lands in Iceberg in
--      Phase 4). Shadow mode writes here off the user's latency path.
--
--   3. iceberg_freshness(dataset_id) — THE oracle. Answers "has Iceberg caught
--      up to the latest committed Postgres state for this dataset?" so a
--      read-your-writes (STRICT) reader can touch Iceberg safely under 0a's
--      ~1-min lag, else fall back to Postgres.
--
--      CORRECTED per the Stage-0b audit (doc 02 §3.2): the naive oracle joined
--      iceberg_sync_log.pg_transaction_id == datasets.current_transaction_id,
--      but current_transaction_id is written ONLY by SDK/branch RPCs — NEVER by
--      polling-ingest or pipeline-build (20260620_sdk_transactions.sql:15-17).
--      So that equality is permanently false for the majority of datasets and
--      would pin every STRICT reader to Postgres forever. Instead we compare the
--      latest succeeded iceberg_sync_log txn against the latest COMMITTED ledger
--      txn derived the SAME way the poller derives it — MAX over
--      dataset_transactions_all WHERE status='committed' (sync-poller.ts:147-164,
--      the union of dataset_transactions + sdk_dataset_transactions +
--      pipeline_build_transactions). Writer-agnostic, hence correct for ingest,
--      pipeline-build and SDK datasets alike.
--
-- Tenancy / security:
--   Internal control-plane tables, reached by the seam through the service role
--   (supabaseAdmin), which bypasses RLS. We still enable RLS with deny-by-default
--   for `authenticated` so a UI session can never touch them — matching
--   iceberg_sync_log (20261223). The oracle is SECURITY DEFINER and execute is
--   restricted to service_role (server-side seam only).
--
-- Prerequisites:
--   - public.iceberg_sync_log, public.dataset_transactions_all (20261223 / 20261128)
--   - pgcrypto for gen_random_uuid (baseline)
--
-- Rollback:
--   DROP FUNCTION IF EXISTS public.iceberg_freshness(uuid);
--   DROP TABLE IF EXISTS public.lakehouse_read_parity;
--   DROP TABLE IF EXISTS public.lakehouse_read_flags;
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. lakehouse_read_flags — per-reader runtime mode override
-- ──────────────────────────────────────────────────────────────────
-- Resolution (in lib/lakehouse/read-router.ts): most specific scope wins —
-- dataset override > workspace override > global override > the compile-time
-- default in lib/lakehouse/reader-flags.ts. The partial unique indexes below
-- enforce at most one row per (reader_id, scope-level).

CREATE TABLE IF NOT EXISTS public.lakehouse_read_flags (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  reader_id           text        NOT NULL,
  mode                text        NOT NULL DEFAULT 'off'
                                  CHECK (mode IN ('off', 'shadow', 'iceberg', 'iceberg_only')),
  -- Scope: both NULL = global; workspace set = per-workspace; dataset set =
  -- per-dataset (the most specific).
  scope_workspace_id  uuid,
  scope_dataset_id    uuid,
  note                text,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  updated_by          text
);

-- One override per scope level per reader.
CREATE UNIQUE INDEX IF NOT EXISTS lakehouse_read_flags_global_uq
  ON public.lakehouse_read_flags (reader_id)
  WHERE scope_workspace_id IS NULL AND scope_dataset_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS lakehouse_read_flags_workspace_uq
  ON public.lakehouse_read_flags (reader_id, scope_workspace_id)
  WHERE scope_workspace_id IS NOT NULL AND scope_dataset_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS lakehouse_read_flags_dataset_uq
  ON public.lakehouse_read_flags (reader_id, scope_dataset_id)
  WHERE scope_dataset_id IS NOT NULL;

ALTER TABLE public.lakehouse_read_flags ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS lakehouse_read_flags_deny ON public.lakehouse_read_flags;
CREATE POLICY lakehouse_read_flags_deny
  ON public.lakehouse_read_flags
  FOR ALL
  TO authenticated
  USING      (false)
  WITH CHECK (false);


-- ──────────────────────────────────────────────────────────────────
-- 2. lakehouse_read_parity — Postgres-vs-Iceberg parity evidence
-- ──────────────────────────────────────────────────────────────────
-- One row per parity sample. level='count' is the only primitive Stage 0a
-- supports today (the writer discards row_index — doc 02 §3.3); 'keyset' and
-- 'typed' unlock in Phase 4 once row_index lands in the Iceberg schema.

CREATE TABLE IF NOT EXISTS public.lakehouse_read_parity (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  reader_id           text        NOT NULL,
  dataset_id          uuid        NOT NULL,
  pg_txn              uuid,
  iceberg_snapshot_id bigint,
  level               text        NOT NULL DEFAULT 'count'
                                  CHECK (level IN ('count', 'keyset', 'typed')),
  matched             boolean     NOT NULL,
  pg_rows             bigint,
  iceberg_rows        bigint,
  diff_summary        jsonb,
  sampled_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS lakehouse_read_parity_reader_dataset_idx
  ON public.lakehouse_read_parity (reader_id, dataset_id, sampled_at DESC);

-- Cheap scan of mismatches (graduation gate, alerting).
CREATE INDEX IF NOT EXISTS lakehouse_read_parity_mismatch_idx
  ON public.lakehouse_read_parity (dataset_id, sampled_at DESC)
  WHERE matched = false;

ALTER TABLE public.lakehouse_read_parity ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS lakehouse_read_parity_deny ON public.lakehouse_read_parity;
CREATE POLICY lakehouse_read_parity_deny
  ON public.lakehouse_read_parity
  FOR ALL
  TO authenticated
  USING      (false)
  WITH CHECK (false);


-- ──────────────────────────────────────────────────────────────────
-- 3. iceberg_freshness(dataset_id) — the read-your-writes oracle
-- ──────────────────────────────────────────────────────────────────
-- Always returns exactly one row (scalar subqueries, never empty):
--   caught_up                  = a succeeded sync exists for the LATEST committed
--                                ledger txn → STRICT readers may serve Iceberg.
--   has_succeeded_snapshot     = any succeeded snapshot exists → EVENTUAL readers
--                                may serve Iceberg.
--   latest_committed_txn       = newest committed txn over the union ledger.
--   latest_succeeded_snapshot_id = snapshot id of the newest succeeded sync.
--   committed_at               = when latest_committed_txn committed.

CREATE OR REPLACE FUNCTION public.iceberg_freshness(p_dataset_id uuid)
RETURNS TABLE (
  caught_up                    boolean,
  has_succeeded_snapshot       boolean,
  latest_committed_txn         uuid,
  latest_succeeded_snapshot_id bigint,
  committed_at                 timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH latest_commit AS (
    SELECT dt.transaction_id AS txn, dt.committed_at
      FROM public.dataset_transactions_all dt
     WHERE dt.dataset_id = p_dataset_id
       AND dt.status = 'committed'
       AND dt.committed_at IS NOT NULL
     ORDER BY dt.committed_at DESC, dt.transaction_id DESC
     LIMIT 1
  ),
  latest_succeeded AS (
    SELECT sl.iceberg_snapshot_id, sl.finished_at
      FROM public.iceberg_sync_log sl
     WHERE sl.dataset_id = p_dataset_id
       AND sl.status = 'succeeded'
     ORDER BY sl.finished_at DESC NULLS LAST
     LIMIT 1
  )
  SELECT
    EXISTS (
      SELECT 1
        FROM public.iceberg_sync_log s
       WHERE s.dataset_id = p_dataset_id
         AND s.status = 'succeeded'
         AND s.pg_transaction_id = (SELECT txn FROM latest_commit)
    )                                              AS caught_up,
    EXISTS (SELECT 1 FROM latest_succeeded)        AS has_succeeded_snapshot,
    (SELECT txn FROM latest_commit)                AS latest_committed_txn,
    (SELECT iceberg_snapshot_id FROM latest_succeeded) AS latest_succeeded_snapshot_id,
    (SELECT committed_at FROM latest_commit)       AS committed_at;
$$;

-- Internal, server-side only: the read-router calls it through the service role.
REVOKE ALL ON FUNCTION public.iceberg_freshness(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.iceberg_freshness(uuid) TO service_role;


-- Let PostgREST (supabaseAdmin) discover the new tables + RPC.
NOTIFY pgrst, 'reload schema';


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- + lakehouse_read_flags   (+ 3 partial unique idx)  + deny RLS
-- + lakehouse_read_parity  (+ 2 idx)                  + deny RLS
-- + iceberg_freshness(uuid) SECURITY DEFINER, service_role-only
-- Idempotent: IF NOT EXISTS / CREATE OR REPLACE throughout.
-- ═══════════════════════════════════════════════════════════════════
