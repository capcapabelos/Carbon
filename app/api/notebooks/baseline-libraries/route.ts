// app/api/notebooks/baseline-libraries/route.ts
//
// GET /api/notebooks/baseline-libraries
//   → 200 { libraries: BaselineLibrary[], updatedAt: string | null }
//
// Reads the singleton `node_baseline_libraries` row from Supabase.
// The Hub publishes this row on every container boot via
// `pip list --format=json` from /srv/venv (see jupyterhub_config.py).
//
// Routing through Supabase rather than the Hub directly is what
// makes this approach reliable — both ends already speak Supabase
// with the same service-role credentials that exist in every Vercel
// runtime by definition. No NEXT_PUBLIC_JUPYTER_HOST dependency,
// no CORS, no CHP auth detour.
//
// Auth: 'view' permission. The list is public (name+version pairs
// of pre-installed Python packages) but we still gate on workspace
// membership for uniformity with the rest of /api/notebooks/*.

import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

interface RawLibrary {
  name: unknown;
  version: unknown;
}

export async function GET() {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    // Singleton row, always id=1. service-role bypasses RLS.
    const { data, error } = await supabaseAdmin
      .from('node_baseline_libraries')
      .select('libraries, updated_at')
      .eq('id', 1)
      .maybeSingle();

    if (error) {
      console.error('[baseline-libraries] read failed:', error.message);
      return NextResponse.json(
        { libraries: [], updatedAt: null },
        { status: 200 },
      );
    }

    const raw = Array.isArray(data?.libraries) ? data.libraries : [];
    const libraries: { name: string; version: string }[] = [];
    for (const row of raw as RawLibrary[]) {
      if (!row || typeof row !== 'object') continue;
      if (typeof row.name !== 'string' || typeof row.version !== 'string') continue;
      libraries.push({ name: row.name, version: row.version });
    }

    return NextResponse.json(
      {
        libraries,
        updatedAt: typeof data?.updated_at === 'string' ? data.updated_at : null,
      },
      {
        headers: {
          // Cache 5 min at the edge — the Hub only changes the row on
          // image redeploys, and the data is small + same-origin so a
          // miss is cheap. Browser uses stale-while-revalidate for
          // instant rendering.
          'Cache-Control':
            'private, max-age=60, s-maxage=300, stale-while-revalidate=600',
        },
      },
    );
  });
}
