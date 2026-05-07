// lib/notebooks/environments/events.ts
//
// Phase 7.1 — read side of the env build telemetry.
//
// The env-builder writes events; the Hub reads them via service-role
// for both the per-notebook drill-down (timeline of one notebook's
// builds) and the workspace-level aggregate (success rate, p50/p95,
// queue depth). Aggregation is computed in TypeScript over a bounded
// window — for the volumes we expect (a few dozen builds/day per
// workspace, low hundreds in extreme cases) the alternative of
// PostgreSQL percentile_cont + a pl/pgsql function buys us nothing
// while adding migration complexity.
//
// Auth pattern: API endpoints check the user's permission for the
// notebook (or workspace) and then call into here with the resolved
// IDs. The DB read uses service-role so RLS doesn't get in the way —
// the workspace_id we pass in IS the trust anchor.

import supabaseAdmin from '@/lib/db/client';
import type {
  BuildEventPhase,
  EnvironmentBuildStats,
  NotebookEnvironmentBuildEvent,
} from './types';

interface BuildEventRow {
  id: string;
  notebook_id: string;
  workspace_id: string;
  job_id: string;
  phase: BuildEventPhase;
  duration_ms: number | null;
  error_code: string | null;
  extra: Record<string, unknown> | null;
  emitted_at: string;
}

function rowToEvent(row: BuildEventRow): NotebookEnvironmentBuildEvent {
  return {
    id: String(row.id),
    notebookId: String(row.notebook_id),
    workspaceId: String(row.workspace_id),
    jobId: String(row.job_id),
    phase: row.phase,
    durationMs: row.duration_ms ?? null,
    errorCode: row.error_code ?? null,
    extra: row.extra ?? null,
    emittedAt: String(row.emitted_at),
  };
}

/**
 * Returns the timeline of build events for a notebook, newest first.
 * `limit` defaults to 200 — enough to cover ~50 builds (4 events
 * each) which is a reasonable drill-down depth.
 *
 * Workspace-scoped: the (notebook_id, workspace_id) tuple is the
 * trust boundary; an attacker who guessed a notebook UUID still
 * needs the right workspace_id. The API layer establishes that.
 */
export async function listBuildEvents(input: {
  notebookId: string;
  workspaceId: string;
  limit?: number;
  /** Optional filter: only events for this single job_id. Useful for
   *  the per-build drill-down ("show me the 4 events for the build
   *  that just failed"). */
  jobId?: string;
}): Promise<NotebookEnvironmentBuildEvent[]> {
  let q = supabaseAdmin
    .from('notebook_environment_build_events')
    .select('*')
    .eq('notebook_id', input.notebookId)
    .eq('workspace_id', input.workspaceId);
  if (input.jobId) q = q.eq('job_id', input.jobId);
  const { data, error } = await q
    .order('emitted_at', { ascending: false })
    .limit(input.limit ?? 200);

  if (error) {
    console.error(
      '[notebook_environment_build_events] list failed for',
      input.notebookId,
      ':',
      error.message,
    );
    return [];
  }
  return (data ?? []).map((r) => rowToEvent(r as BuildEventRow));
}

/**
 * Computes workspace-level build stats over a rolling window.
 *
 * Window default: last 7 days. Override with `since` for shorter
 * (last 24h) or longer (last 30d) views.
 *
 * Implementation: pull terminal events (phase='ready' OR 'failed')
 * for the workspace + reduce in JS. Avoids a percentile_cont SQL
 * function and the corresponding migration; for the volumes
 * involved this is a fixed ~50-200ms cost vs the network round-trip.
 *
 * The `maxQueueDepth` field comes from a separate query against
 * phase='queued' events — that's where we recorded queue_depth in
 * extra.queue_depth at submit time.
 */
export async function getWorkspaceBuildStats(input: {
  workspaceId: string;
  since?: Date;
}): Promise<EnvironmentBuildStats> {
  const windowEnd = new Date();
  const windowStart =
    input.since ??
    new Date(windowEnd.getTime() - 7 * 24 * 60 * 60 * 1000);

  // Terminal events in the window — these have duration_ms.
  const { data: terminals, error: terminalsErr } = await supabaseAdmin
    .from('notebook_environment_build_events')
    .select('phase,duration_ms,error_code')
    .eq('workspace_id', input.workspaceId)
    .in('phase', ['ready', 'failed'])
    .gte('emitted_at', windowStart.toISOString())
    .lte('emitted_at', windowEnd.toISOString());

  if (terminalsErr) {
    console.error(
      '[notebook_environment_build_events] stats terminals failed:',
      terminalsErr.message,
    );
  }

  // Queued events in the window — captures queue depth at submit time.
  const { data: queueds, error: queuedsErr } = await supabaseAdmin
    .from('notebook_environment_build_events')
    .select('extra')
    .eq('workspace_id', input.workspaceId)
    .eq('phase', 'queued')
    .gte('emitted_at', windowStart.toISOString())
    .lte('emitted_at', windowEnd.toISOString());

  if (queuedsErr) {
    console.error(
      '[notebook_environment_build_events] stats queueds failed:',
      queuedsErr.message,
    );
  }

  const rows = (terminals ?? []) as Array<{
    phase: BuildEventPhase;
    duration_ms: number | null;
    error_code: string | null;
  }>;

  let successful = 0;
  let failed = 0;
  const failuresByCode: Record<string, number> = {};
  const durations: number[] = [];

  for (const r of rows) {
    if (r.phase === 'ready') {
      successful += 1;
    } else if (r.phase === 'failed') {
      failed += 1;
      const code = r.error_code ?? 'unknown';
      failuresByCode[code] = (failuresByCode[code] ?? 0) + 1;
    }
    if (typeof r.duration_ms === 'number') {
      durations.push(r.duration_ms);
    }
  }

  const total = successful + failed;
  const successRate = total > 0 ? successful / total : null;

  durations.sort((a, b) => a - b);
  const p50 = percentile(durations, 0.5);
  const p95 = percentile(durations, 0.95);

  let maxQueueDepth = 0;
  for (const r of (queueds ?? []) as Array<{
    extra: Record<string, unknown> | null;
  }>) {
    const v = r.extra && typeof r.extra === 'object' ? r.extra.queue_depth : null;
    if (typeof v === 'number' && v > maxQueueDepth) maxQueueDepth = v;
  }

  return {
    windowStart: windowStart.toISOString(),
    windowEnd: windowEnd.toISOString(),
    totalBuilds: total,
    successfulBuilds: successful,
    failedBuilds: failed,
    successRate,
    p50DurationMs: p50,
    p95DurationMs: p95,
    maxQueueDepth,
    failuresByCode,
  };
}

/**
 * Linear-interpolation percentile over a pre-sorted, ascending array.
 * Returns null on empty input. We don't need ties handling beyond
 * what default sorting provides; the volumes are small enough that
 * the difference between methods is statistically irrelevant.
 */
function percentile(sortedAsc: number[], p: number): number | null {
  if (sortedAsc.length === 0) return null;
  if (sortedAsc.length === 1) return sortedAsc[0];
  const idx = (sortedAsc.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sortedAsc[lo];
  const frac = idx - lo;
  return Math.round(sortedAsc[lo] * (1 - frac) + sortedAsc[hi] * frac);
}
