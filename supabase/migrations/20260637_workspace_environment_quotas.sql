-- ═══════════════════════════════════════════════════════════════════
-- 20260637_workspace_environment_quotas.sql
--
-- Phase 7.4 — workspace-level guardrails for the per-notebook env
-- subsystem. Three quota dimensions, each enforced at the Hub's
-- build / rollback / import endpoints with 429 + structured body
-- when the workspace would exceed its limit:
--
--   · quota_max_concurrent_builds  — count of envs in IN_FLIGHT
--     statuses (queued / solving / building) for this workspace.
--     Caps how many simultaneous solves a noisy workspace can fire
--     off — which today is already gated to 1-per-workspace inside
--     the env-builder, but that limit is process-local; if a
--     second env-builder gets added later the Hub-side cap still
--     holds the line.
--
--   · quota_max_env_disk_mb        — sum of `env_size_bytes` across
--     the workspace's notebook_environments rows, in MB. Caps total
--     disk consumed by built envs. Critical for shared-volume
--     deployments where one workspace shouldn't be able to fill
--     the disk for everyone else.
--
--   · quota_max_builds_per_hour    — count of phase='queued' events
--     in the last hour from notebook_environment_build_events.
--     Catches the failure mode of a runaway script hammering the
--     env-builder. Even if each build takes seconds, no human
--     operator should be triggering 30+ builds an hour.
--
-- All three columns are NULLABLE: NULL means "use the Hub's coded
-- default". This lets us:
--   · Avoid touching every existing workspace row at migration time.
--   · Tune the defaults in code without running migrations.
--   · Override per-workspace via ad-hoc UPDATEs once we have a
--     billing/tier model (Phase 8+).
--
-- The Hub-side defaults live in
-- `lib/notebooks/environments/quotas.ts` so they're co-located with
-- the enforcement code:
--   max_concurrent_builds = 1
--   max_env_disk_mb       = 5000   (~5 GB)
--   max_builds_per_hour   = 30
--
-- Plus: `notebook_environments.env_size_bytes` — the env-builder
-- writes the on-disk byte count of `.env/` after every successful
-- build. The disk-quota check sums this column for the workspace.
-- NULL means "build hasn't completed yet OR pre-7.4 build, treat
-- as zero in aggregates" (the env-builder backfills on next build).
--
-- Prerequisites:
--   - public.workspaces (exists from earlier in the chain)
--   - public.notebook_environments (20260630)
--
-- Rollback:
--   ALTER TABLE public.workspaces
--     DROP COLUMN IF EXISTS quota_max_concurrent_builds,
--     DROP COLUMN IF EXISTS quota_max_env_disk_mb,
--     DROP COLUMN IF EXISTS quota_max_builds_per_hour;
--   ALTER TABLE public.notebook_environments
--     DROP COLUMN IF EXISTS env_size_bytes;
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. Workspace quotas
-- ──────────────────────────────────────────────────────────────────

ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS quota_max_concurrent_builds int,
  ADD COLUMN IF NOT EXISTS quota_max_env_disk_mb int,
  ADD COLUMN IF NOT EXISTS quota_max_builds_per_hour int;

-- Sanity bounds. NULL passes (default), any non-NULL value must be
-- a positive integer — zero would brick all builds, negative is
-- nonsense. Defense against a misclick in admin tooling.
ALTER TABLE public.workspaces
  DROP CONSTRAINT IF EXISTS workspaces_quota_max_concurrent_builds_check;
ALTER TABLE public.workspaces
  ADD CONSTRAINT workspaces_quota_max_concurrent_builds_check
  CHECK (quota_max_concurrent_builds IS NULL OR quota_max_concurrent_builds > 0);

ALTER TABLE public.workspaces
  DROP CONSTRAINT IF EXISTS workspaces_quota_max_env_disk_mb_check;
ALTER TABLE public.workspaces
  ADD CONSTRAINT workspaces_quota_max_env_disk_mb_check
  CHECK (quota_max_env_disk_mb IS NULL OR quota_max_env_disk_mb > 0);

ALTER TABLE public.workspaces
  DROP CONSTRAINT IF EXISTS workspaces_quota_max_builds_per_hour_check;
ALTER TABLE public.workspaces
  ADD CONSTRAINT workspaces_quota_max_builds_per_hour_check
  CHECK (quota_max_builds_per_hour IS NULL OR quota_max_builds_per_hour > 0);


-- ──────────────────────────────────────────────────────────────────
-- 2. Per-environment size tracking
-- ──────────────────────────────────────────────────────────────────

ALTER TABLE public.notebook_environments
  ADD COLUMN IF NOT EXISTS env_size_bytes bigint;

ALTER TABLE public.notebook_environments
  DROP CONSTRAINT IF EXISTS notebook_environments_env_size_bytes_check;
ALTER TABLE public.notebook_environments
  ADD CONSTRAINT notebook_environments_env_size_bytes_check
  CHECK (env_size_bytes IS NULL OR env_size_bytes >= 0);


NOTIFY pgrst, 'reload schema';


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- + 3 nullable quota columns on `workspaces`. NULL = use Hub defaults.
-- + 1 nullable size column on `notebook_environments`. NULL = unknown
--   (pre-7.4 builds OR build still in flight). Backfilled on next
--   successful build by the env-builder.
-- + No backfill of existing rows — by design. New columns take
--   effect at next build / next quota check.
-- + No new indexes. Quota queries are point-lookups (workspaces row
--   by id) and aggregations bounded by workspace_id (already indexed
--   on notebook_environments). Cost is acceptable at our scale.
-- ═══════════════════════════════════════════════════════════════════
