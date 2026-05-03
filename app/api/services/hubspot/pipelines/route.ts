// ═══════════════════════════════════════════════════════════════════
// GET /api/services/hubspot/pipelines?credentialId=...&objectType=deal|ticket
//
// Returns los pipelines + stages del HubSpot portal para un objectType.
// Solo deal y ticket tienen pipelines en HubSpot CRM v3.
//
// Used por el wizard locator picker cuando el user pickea deal/ticket —
// el `pipeline` y `stage` (sus enum values) sirven como source para el
// validateBody slot Fase 11.5 (warn cuando outbound binding declara
// `dealstage` static fuera del pipeline).
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { getPipelines } from '@/lib/services/hubspot/schema';

export async function GET(req: NextRequest) {
  return withRLSContext(() => handle(req));
}

async function handle(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const credentialId = req.nextUrl.searchParams.get('credentialId');
  const objectType   = req.nextUrl.searchParams.get('objectType');
  if (!credentialId) {
    return NextResponse.json(
      { success: false, error: 'credentialId query param is required' },
      { status: 400 },
    );
  }
  if (!objectType) {
    return NextResponse.json(
      { success: false, error: 'objectType query param is required' },
      { status: 400 },
    );
  }
  if (objectType !== 'deal' && objectType !== 'ticket') {
    return NextResponse.json(
      { success: false, error: `objectType must be 'deal' or 'ticket', got '${objectType}'` },
      { status: 400 },
    );
  }

  const loaded = await loadServiceCredentials(credentialId, 'hubspot');
  if (!loaded.ok) {
    return NextResponse.json(
      { success: false, error: loaded.error },
      { status: loaded.status },
    );
  }

  try {
    const pipelines = await getPipelines(loaded.credentials, objectType);
    return NextResponse.json({ success: true, pipelines });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message ?? 'Unknown error' },
      { status: 502 },
    );
  }
}
