// ═══════════════════════════════════════════════════════════════════
// GET /api/services/googleBigQuery/projects?credentialId=...
//
// Returns the list of GCP projects accessible via la OAuth2 credential.
// Used por el Step 2 del wizard (locator picker — Fase 9.5) como root
// del chain `project → dataset → table → location`.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { listProjects } from '@/lib/services/googleBigQuery/schema';

export async function GET(req: NextRequest) {
  return withRLSContext(() => handle(req));
}

async function handle(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const credentialId = req.nextUrl.searchParams.get('credentialId');
  if (!credentialId) {
    return NextResponse.json(
      { success: false, error: 'credentialId query param is required' },
      { status: 400 },
    );
  }

  const loaded = await loadServiceCredentials(credentialId, 'googlebigquery');
  if (!loaded.ok) {
    return NextResponse.json(
      { success: false, error: loaded.error },
      { status: loaded.status },
    );
  }

  try {
    const projects = await listProjects(loaded.credentials);
    return NextResponse.json({ success: true, projects });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message ?? 'Unknown error' },
      { status: 502 },
    );
  }
}
