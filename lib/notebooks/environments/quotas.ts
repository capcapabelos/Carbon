// lib/notebooks/environments/quotas.ts
//
// Phase 7.4 — workspace-level guardrails on the per-notebook env
// subsystem. Three quotas, enforced at the Hub's build / rollback /
// import endpoints before any DB write or env-builder dispatch:
//
//   1. concurrent builds — count of envs in IN_FLIGHT statuses
//      (queued / solving / building) for the workspace.
//   2. env disk MB    — sum of `env_size_bytes` across the
//      workspace's notebook_environments rows, in MB.
//   3. builds per hour — count of phase='queued' events from
//      `notebook_environment_build_events` in the last hour.
//
// The 3 limit columns on `workspaces` (quota_max_concurrent_builds,
// quota_max_env_disk_mb, quota_max_builds_per_hour) override these
// defaults per-workspace; NULL on a column means "use default". Once
// we have a tier system (free / pro / enterprise) those values get
// set at workspace creation time; for now everyone is on default.
//
// Why enforce here, not in the env-builder:
//   · The env-builder is one process; workspace quotas are a
//     fleet-wide concept. Even if we ran multiple env-builder
//     instances later, the Hub is the only common chokepoint.
//   · The Hub already has the workspace context loaded. Adding
//     another DB round-trip from env-builder for quota enforcement
//     would just duplicate state.

import supabaseAdmin from '@/lib/db/client';
import { IN_FLIGHT_STATUSES } from './types';

/**
 * Fallback values when the workspace row has NULL for a quota
 * column. Tuned for the current single-tier deployment; revisit
 * when we introduce paid tiers.
 *
 * Disk default 5 GB is generous for typical data-science envs
 * (a fully loaded pandas + sklearn + jupyter env is ~1.5 GB) but
 * still tight enough that one runaway workspace can't fill the
 * shared volume.
 *
 * 30 builds/hour is far above legitimate human cadence; the limit
 * exists to catch a runaway script triggering builds in a loop.
 */
export const DEFAULT_QUOTA_MAX_CONCURRENT_BUILDS = 1;
export const DEFAULT_QUOTA_MAX_ENV_DISK_MB = 5_000;
export const DEFAULT_QUOTA_MAX_BUILDS_PER_HOUR = 30;

export interface ResolvedQuotas {
  maxConcurrentBuilds: number;
  maxEnvDiskMb: number;
  maxBuildsPerHour: number;
}

interface WorkspaceQuotaRow {
  quota_max_concurrent_builds: number | null;
  quota_max_env_disk_mb: number | null;
  quota_max_builds_per_hour: number | null;
}

/**
 * Reads the workspace's quota row and resolves NULLs to defaults.
 * A missing workspace returns full defaults — the build flow will
 * fail at later checks (the notebook lookup) so we don't need to
 * fail here.
 */
export async function getResolvedQuotas(
  workspaceId: string,
): Promise<ResolvedQuotas> {
  const { data, error } = await supabaseAdmin
    .from('workspaces')
    .select(
      'quota_max_concurrent_builds,quota_max_env_disk_mb,quota_max_builds_per_hour',
    )
    .eq('id', workspaceId)
    .maybeSingle();

  if (error) {
    console.error(
      '[quotas] failed to read workspace row for',
      workspaceId,
      ':',
      error.message,
    );
  }

  const row = (data ?? null) as WorkspaceQuotaRow | null;
  return {
    maxConcurrentBuilds:
      row?.quota_max_concurrent_builds ?? DEFAULT_QUOTA_MAX_CONCURRENT_BUILDS,
    maxEnvDiskMb: row?.quota_max_env_disk_mb ?? DEFAULT_QUOTA_MAX_ENV_DISK_MB,
    maxBuildsPerHour:
      row?.quota_max_builds_per_hour ?? DEFAULT_QUOTA_MAX_BUILDS_PER_HOUR,
  };
}

/**
 * Counts in-flight env builds for a workspace. The natural query
 * is "rows where build_status IN IN_FLIGHT_STATUSES". Cheap because
 * IN_FLIGHT rows are O(active builds) — typically 0 or 1.
 */
export async function countInFlightBuilds(
  workspaceId: string,
): Promise<number> {
  const { count, error } = await supabaseAdmin
    .from('notebook_environments')
    .select('id', { count: 'exact', head: true })
    .eq('workspace_id', workspaceId)
    .in('build_status', Array.from(IN_FLIGHT_STATUSES));

  if (error) {
    console.error(
      '[quotas] in-flight count failed for',
      workspaceId,
      ':',
      error.message,
    );
    // On read failure, fail open — the user's build proceeds. The
    // alternative (fail closed) would brick the entire workspace
    // on a transient Supabase blip.
    return 0;
  }
  return count ?? 0;
}

/**
 * Sum of env_size_bytes across the workspace's notebook_environments
 * rows, returned in MB. NULL bytes (pre-7.4 builds or in-flight) are
 * treated as 0 — the next successful build will correct the row.
 */
export async function getWorkspaceEnvDiskUsageMb(
  workspaceId: string,
): Promise<number> {
  const { data, error } = await supabaseAdmin
    .from('notebook_environments')
    .select('env_size_bytes')
    .eq('workspace_id', workspaceId);

  if (error) {
    console.error(
      '[quotas] disk usage read failed for',
      workspaceId,
      ':',
      error.message,
    );
    return 0;
  }

  let totalBytes = 0;
  for (const row of (data ?? []) as Array<{ env_size_bytes: number | null }>) {
    if (typeof row.env_size_bytes === 'number') {
      totalBytes += row.env_size_bytes;
    }
  }
  return Math.round(totalBytes / (1024 * 1024));
}

/**
 * Count of build submissions in the last `windowMs` window. Reads
 * phase='queued' events from the Phase 7.1 telemetry table — every
 * build emits exactly one queued event at submit time, so the count
 * is a precise build-rate measurement.
 */
export async function countRecentBuildSubmissions(
  workspaceId: string,
  windowMs: number,
): Promise<number> {
  const since = new Date(Date.now() - windowMs).toISOString();
  const { count, error } = await supabaseAdmin
    .from('notebook_environment_build_events')
    .select('id', { count: 'exact', head: true })
    .eq('workspace_id', workspaceId)
    .eq('phase', 'queued')
    .gte('emitted_at', since);

  if (error) {
    console.error(
      '[quotas] recent submission count failed for',
      workspaceId,
      ':',
      error.message,
    );
    return 0;
  }
  return count ?? 0;
}

// ───────────────────────────────────────────────────────────────────
// Unified check
// ───────────────────────────────────────────────────────────────────

export type QuotaViolation =
  | {
      kind: 'max_concurrent_builds';
      current: number;
      limit: number;
    }
  | {
      kind: 'max_env_disk_mb';
      currentMb: number;
      limitMb: number;
    }
  | {
      kind: 'max_builds_per_hour';
      currentLastHour: number;
      limitPerHour: number;
    };

export interface QuotaCheckResult {
  ok: boolean;
  violation?: QuotaViolation;
  resolved: ResolvedQuotas;
}

/**
 * Runs the three quota checks in priority order: concurrency first
 * (cheapest, most user-visible), then build rate (cheap, catches
 * loops), then disk (slowest at scale). Returns the FIRST violation
 * found — we don't need to enumerate all violations because the user
 * fixes them one at a time.
 *
 * Resolved quotas are returned even on success so the caller can
 * include them in success responses for transparency.
 */
export async function checkBuildQuotas(input: {
  workspaceId: string;
}): Promise<QuotaCheckResult> {
  const resolved = await getResolvedQuotas(input.workspaceId);

  // ── 1. Concurrent builds ──
  const inFlight = await countInFlightBuilds(input.workspaceId);
  if (inFlight >= resolved.maxConcurrentBuilds) {
    return {
      ok: false,
      resolved,
      violation: {
        kind: 'max_concurrent_builds',
        current: inFlight,
        limit: resolved.maxConcurrentBuilds,
      },
    };
  }

  // ── 2. Build rate ──
  const lastHour = await countRecentBuildSubmissions(
    input.workspaceId,
    60 * 60 * 1000,
  );
  if (lastHour >= resolved.maxBuildsPerHour) {
    return {
      ok: false,
      resolved,
      violation: {
        kind: 'max_builds_per_hour',
        currentLastHour: lastHour,
        limitPerHour: resolved.maxBuildsPerHour,
      },
    };
  }

  // ── 3. Disk usage ──
  const diskMb = await getWorkspaceEnvDiskUsageMb(input.workspaceId);
  if (diskMb >= resolved.maxEnvDiskMb) {
    return {
      ok: false,
      resolved,
      violation: {
        kind: 'max_env_disk_mb',
        currentMb: diskMb,
        limitMb: resolved.maxEnvDiskMb,
      },
    };
  }

  return { ok: true, resolved };
}
