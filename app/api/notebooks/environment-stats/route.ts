// app/api/notebooks/environment-stats/route.ts
//
// GET /api/notebooks/environment-stats
//   query: ?since=<ISO timestamp>  (default: 7 days ago)
//          ?days=<int>             (alt to since: last N days, max 90)
//   → 200 { stats: EnvironmentBuildStats }
//
// Phase 7.1 — workspace-level aggregate over the build events table.
// Surfaces the "how is the build pipeline doing right now?" view:
// success rate, p50/p95 build duration, max queue depth, failure
// breakdown by error code.
//
// Workspace is taken from the session (requirePermission resolves it).
// Path is workspace-implicit by design — there is exactly one set of
// stats per session, and we don't want to leak workspace IDs into URLs.
//
// Permission: 'view'. The numbers are observability metadata; anyone
// who can see notebooks can see the build pipeline's health.

import { NextRequest, NextResponse } from 'next/server';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { getWorkspaceBuildStats } from '@/lib/notebooks/environments/events';

export async function GET(request: NextRequest) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const url = new URL(request.url);
    const sinceParam = url.searchParams.get('since');
    const daysParam = url.searchParams.get('days');

    let since: Date | undefined;
    if (sinceParam) {
      const parsed = new Date(sinceParam);
      if (!Number.isNaN(parsed.getTime())) since = parsed;
    } else if (daysParam) {
      const n = Number(daysParam);
      if (Number.isFinite(n) && n > 0) {
        const days = Math.min(Math.floor(n), 90);
        since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
      }
    }

    const stats = await getWorkspaceBuildStats({
      workspaceId: ctx.workspaceId,
      since,
    });
    return NextResponse.json(
      { stats },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } },
    );
  });
}
