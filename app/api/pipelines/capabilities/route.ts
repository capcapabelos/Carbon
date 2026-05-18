// app/api/pipelines/capabilities/route.ts
//
// GET /api/pipelines/capabilities
//   → { postgis, pgcrypto, pgVersion }
//
// Phase 5 — exposes the runtime DB capability snapshot so the
// pipeline picker UI can dim transforms whose dependency is missing.
// The probe is cached server-side (5 min TTL) so this endpoint is
// effectively a free lookup after the first call.
//
// Auth: same as the rest of the pipelines API — view permission
// scoped to the calling user's workspace.

import { NextResponse } from 'next/server';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { getRuntimeCapabilities } from '@/lib/pipelines/runtime';

export async function GET() {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;
    try {
      const caps = await getRuntimeCapabilities();
      return NextResponse.json({
        postgis:   caps.postgis,
        pgcrypto:  caps.pgcrypto,
        pgVersion: caps.pgVersion,
      });
    } catch (err: any) {
      // Probe failure → log + return a conservative "all-false"
      // payload so the UI defaults to disabling capability-gated
      // transforms rather than letting them blow up at runtime.
      console.error('[pipelines/capabilities] probe failed:', err?.message ?? err);
      return NextResponse.json(
        { postgis: false, pgcrypto: false, pgVersion: 0, error: 'probe_failed' },
        { status: 503 },
      );
    }
  });
}
