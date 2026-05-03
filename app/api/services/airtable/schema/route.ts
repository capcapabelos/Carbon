// ═══════════════════════════════════════════════════════════════════
// GET /api/services/airtable/schema?credentialId=...&baseId=...&tableId=...
//
// Returns the field schema of an Airtable table translated to our
// TemplateField shape (with nativeType pointing at the Airtable native
// types registry).  The action modal merges these dynamic fields with
// the static endpoint fields.
//
// Query params:
//   · credentialId — required, the credential to authenticate with
//   · baseId       — required, the base that holds the table
//   · tableId      — required, either the Airtable table id (tblXXX)
//                    or its display name
//   · direction    — optional, 'input' | 'output' (default: 'input').
//                    When 'input', read-only field types are filtered
//                    out of the result (Airtable rejects them in a
//                    write body).  When 'output', all types pass.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import {
  getTableSchema,
  airtableFieldsToTemplateFields,
} from '@/lib/services/airtable/schema';
import type { TemplateField } from '@/components/workspace/tabs/modelmanager/actiontypes/templates/types';

export async function GET(req: NextRequest) {
  return withRLSContext(() => handle(req));
}

async function handle(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const credentialId = req.nextUrl.searchParams.get('credentialId');
  const baseId       = req.nextUrl.searchParams.get('baseId');
  const tableId      = req.nextUrl.searchParams.get('tableId');
  const rawDir       = req.nextUrl.searchParams.get('direction');
  const direction: TemplateField['direction'] =
    rawDir === 'output' ? 'output' :
    rawDir === 'bidirectional' ? 'bidirectional' :
    'input';

  if (!credentialId) {
    return NextResponse.json(
      { success: false, error: 'credentialId query param is required' },
      { status: 400 },
    );
  }
  if (!baseId || !tableId) {
    return NextResponse.json(
      { success: false, error: 'baseId and tableId query params are required' },
      { status: 400 },
    );
  }

  const loaded = await loadServiceCredentials(credentialId, 'airtable');
  if (!loaded.ok) {
    return NextResponse.json(
      { success: false, error: loaded.error },
      { status: loaded.status },
    );
  }

  try {
    const raw = await getTableSchema(loaded.credentials, baseId, tableId);
    const fields = airtableFieldsToTemplateFields(raw, { direction });
    return NextResponse.json({ success: true, fields, rawFields: raw });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message ?? 'Unknown error' },
      { status: 502 },
    );
  }
}
