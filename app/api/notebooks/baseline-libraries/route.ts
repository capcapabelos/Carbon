// app/api/notebooks/baseline-libraries/route.ts
//
// GET /api/notebooks/baseline-libraries
//   → 200 { libraries: BaselineLibrary[] }
//
// Phase 5 rebuild — proxies the baseline-libraries.json manifest
// from the Hub's storely-platform service. The Libraries panel
// falls back to this list when a notebook has no per-notebook
// lock yet, so the user always sees a real, operational set of
// packages instead of "No libraries yet".
//
// The underlying file is generated at JupyterHub Docker build time
// via `pip list --format=json` and is immutable for the lifetime
// of the Hub deployment. Cache aggressively at the edge (1h) — a
// stale snapshot lasting up to an hour after a Hub redeploy is
// fine; it's just a UI hint of what the kernel has loaded.
//
// Auth: 'view' permission. The list is name+version pairs only;
// no sensitive data, but we still gate behind workspace membership
// since the rest of /api/notebooks/* does the same — keeps the
// surface area uniform.

import { NextResponse } from 'next/server';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { fetchBaselineLibraries } from '@/lib/notebooks/jupyterContents';

export async function GET() {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const libraries = await fetchBaselineLibraries();
    return NextResponse.json(
      { libraries },
      {
        headers: {
          // 1h CDN cache + 1h browser cache. The list rotates only
          // on Hub redeploys; an hour of staleness is invisible UX.
          'Cache-Control':
            'public, max-age=3600, s-maxage=3600, stale-while-revalidate=600',
        },
      },
    );
  });
}
