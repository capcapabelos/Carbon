-- ═══════════════════════════════════════════════════════════════════
-- 20261112_notebook_adapter_kind.sql
--
-- Records the adapter KIND ('upload' | 'external') alongside the existing
-- notebooks.adapter_class / adapter_file_name pointer (migration 20260926),
-- so the Training Studio "Import from a notebook" picker can route a
-- notebook to the correct import flow (upload-with-bytes vs external/runner)
-- without re-reading the named-server filesystem.
--
-- Additive + nullable. NULL on legacy adapter-bearing rows; readers coalesce
-- a NULL kind on a row that HAS an adapter to 'upload' (the historical
-- default) — centralized in lib/notebooks/queries.ts rowToNotebook. No
-- backfill. Independent of the both-or-neither notebooks_adapter_state
-- CHECK (this column is orthogonal to the class/file pointer).
--
-- Rollback:
--   ALTER TABLE public.notebooks DROP COLUMN IF EXISTS adapter_kind;
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE public.notebooks
  ADD COLUMN IF NOT EXISTS adapter_kind text
    CHECK (adapter_kind IS NULL OR adapter_kind IN ('upload', 'external'));
