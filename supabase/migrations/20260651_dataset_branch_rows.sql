-- 20260651_dataset_branch_rows.sql
--
-- Branches & Pull Requests, Phase A.2 — copy-on-write overlay for
-- non-default branches.
--
-- Storage model (decision D2 in the design doc): coarse-grained.
-- A branch's view of a dataset is either:
--
--   · the whole override stored here (if the branch ever committed
--     to that dataset), or
--   · main's state in dataset_rows (lazy inheritance — until the
--     first commit on the branch, the branch shares main's data
--     with zero copy cost).
--
-- This matches the SDK's full-replace write model (mode='replace')
-- and keeps existing dataset_rows code path untouched. Polling-writer
-- never sees branches: it always writes to dataset_rows (= main).
--
-- Tradeoff accepted: a branch that touches one row of a 10M-row
-- dataset still pays 10M rows of overlay storage. When H1+H2 land
-- (append + time-travel substrate), this becomes free — the API
-- (this table) stays stable; the storage layer migrates underneath.
--
-- The composite PK (branch_id, dataset_id, row_index) gives O(log N)
-- lookups for the read path's hot question: "rows of dataset D on
-- branch B". transaction_id is denormalized so each row carries
-- provenance — useful for the diff RPC and for time-travel later.
--
-- Idempotent throughout.
-- Rollback:
--   DROP TABLE IF EXISTS public.dataset_branch_rows;

CREATE TABLE IF NOT EXISTS public.dataset_branch_rows (
  branch_id      uuid    NOT NULL REFERENCES public.workspace_branches(id) ON DELETE CASCADE,
  dataset_id     uuid    NOT NULL REFERENCES public.datasets(id) ON DELETE CASCADE,
  row_index      integer NOT NULL,
  data           jsonb   NOT NULL,

  -- The transaction (in sdk_dataset_transactions) that produced
  -- this override. Lets the diff + merge RPCs trace lineage and
  -- attribute changes to a specific commit.
  transaction_id uuid    NOT NULL,

  PRIMARY KEY (branch_id, dataset_id, row_index)
);

-- Read-path hot index: "everything for (branch, dataset)" — the
-- coarse override is fetched whole.
CREATE INDEX IF NOT EXISTS idx_dataset_branch_rows_branch_dataset
  ON public.dataset_branch_rows(branch_id, dataset_id);

-- Reaper-path index: "all overlays for branch X" — used by
-- 20260657's reap_archived_branch_overlays cron job.
CREATE INDEX IF NOT EXISTS idx_dataset_branch_rows_branch
  ON public.dataset_branch_rows(branch_id);

-- Diff-path index: "all overlays for dataset D" — supports
-- compute_pr_diff (A.6) when scanning across branches that touched
-- a given dataset.
CREATE INDEX IF NOT EXISTS idx_dataset_branch_rows_dataset
  ON public.dataset_branch_rows(dataset_id);


-- ──────────────────────────────────────────────────────────────────
-- RLS — service-role only
-- ──────────────────────────────────────────────────────────────────
-- Reads + writes happen exclusively through the SDK route handlers
-- (which use supabaseAdmin) and the RPCs in 20260655. There is no
-- direct authenticated-session use case for this table.

ALTER TABLE public.dataset_branch_rows ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS dataset_branch_rows_deny ON public.dataset_branch_rows;
CREATE POLICY dataset_branch_rows_deny
  ON public.dataset_branch_rows
  FOR ALL
  TO authenticated
  USING       (false)
  WITH CHECK  (false);


NOTIFY pgrst, 'reload schema';
