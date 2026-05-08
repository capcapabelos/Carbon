-- 20260652_sdk_dataset_transactions_branch_id.sql
--
-- Branches & Pull Requests, Phase A.3 — branch context on every
-- SDK transaction.
--
-- After this migration, every row in sdk_dataset_transactions
-- carries the branch it commits against. The handler in A.6
-- (sdk_open_branch_transaction) sets this; the commit RPC routes
-- writes to dataset_rows (if branch is workspace's default) or to
-- dataset_branch_rows (if it's a non-default branch).
--
-- Backfill semantics: every existing transaction was implicitly on
-- the workspace's `main` branch (the only branch that existed
-- pre-this migration). We resolve and assign in the same statement.
--
-- The column starts NULLable so the backfill UPDATE can run; we
-- flip to NOT NULL after the backfill in the same migration.
--
-- Idempotent throughout. Backfill uses NOT NULL guard so a re-run
-- after the column is already NOT NULL is a no-op.
-- Rollback:
--   ALTER TABLE public.sdk_dataset_transactions DROP COLUMN IF EXISTS branch_id;

-- ──────────────────────────────────────────────────────────────────
-- 1. Add the column (NULLable initially)
-- ──────────────────────────────────────────────────────────────────

ALTER TABLE public.sdk_dataset_transactions
  ADD COLUMN IF NOT EXISTS branch_id uuid
    REFERENCES public.workspace_branches(id);


-- ──────────────────────────────────────────────────────────────────
-- 2. Backfill: every legacy txn → main of its workspace
-- ──────────────────────────────────────────────────────────────────

UPDATE public.sdk_dataset_transactions t
   SET branch_id = wb.id
  FROM public.workspace_branches wb
 WHERE wb.workspace_id = t.workspace_id
   AND wb.is_default   = true
   AND t.branch_id IS NULL;


-- ──────────────────────────────────────────────────────────────────
-- 3. Promote to NOT NULL
-- ──────────────────────────────────────────────────────────────────
-- Defensive: if any txn somehow still lacks a branch_id (workspace
-- without main — should be impossible after 20260650's seed), fail
-- the migration loudly rather than silently leaving NULLs.

DO $$
DECLARE
  v_orphan_count integer;
BEGIN
  SELECT count(*) INTO v_orphan_count
    FROM public.sdk_dataset_transactions
   WHERE branch_id IS NULL;

  IF v_orphan_count > 0 THEN
    RAISE EXCEPTION
      'Migration 20260652: % sdk_dataset_transactions row(s) could not '
      'be backfilled with a branch_id. Their workspaces are missing '
      'a default branch — re-run 20260650 first.',
      v_orphan_count;
  END IF;
END $$;

ALTER TABLE public.sdk_dataset_transactions
  ALTER COLUMN branch_id SET NOT NULL;


-- ──────────────────────────────────────────────────────────────────
-- 4. Index — branch + status is the read pattern of:
--   "what's the head txn on this branch right now?"
-- ──────────────────────────────────────────────────────────────────

CREATE INDEX IF NOT EXISTS idx_sdk_dataset_transactions_branch_status
  ON public.sdk_dataset_transactions(branch_id, status);

CREATE INDEX IF NOT EXISTS idx_sdk_dataset_transactions_branch_committed
  ON public.sdk_dataset_transactions(branch_id, dataset_id, committed_at DESC)
  WHERE status = 'committed';


NOTIFY pgrst, 'reload schema';
