// ═══════════════════════════════════════════════════════════════════
// GET /api/services/microsoftSql/columns
//   ?credentialId=...&database=...&schema=...&table=...
//
// Returns el schema completo de una tabla SQL Server: columns +
// types T-SQL nativos + nullable + length/precision + identity column +
// primary key. 3 round-trips (INFORMATION_SCHEMA.COLUMNS +
// sys.identity_columns + KEY_COLUMN_USAGE).
//
// El UI adapter Fase 16.5 lo consume para poblar dropdowns + native
// type config con types pre-resolved + identity hint para Path A.
//
// Used por el wizard locator chain como step terminal (schema discovery).
// El response shape es `MssqlTableSchema`.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { getTableSchema } from '@/lib/services/microsoftSql/schema';

export async function GET(req: NextRequest) {
  return withRLSContext(() => handle(req));
}

async function handle(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const sp = req.nextUrl.searchParams;
  const credentialId = sp.get('credentialId');
  const database     = sp.get('database');
  const schema       = sp.get('schema');
  const table        = sp.get('table');

  if (!credentialId) {
    return NextResponse.json(
      { success: false, error: 'credentialId query param is required' },
      { status: 400 },
    );
  }
  if (!database) {
    return NextResponse.json(
      { success: false, error: 'database query param is required' },
      { status: 400 },
    );
  }
  if (!schema) {
    return NextResponse.json(
      { success: false, error: 'schema query param is required' },
      { status: 400 },
    );
  }
  if (!table) {
    return NextResponse.json(
      { success: false, error: 'table query param is required' },
      { status: 400 },
    );
  }

  const loaded = await loadServiceCredentials(credentialId, 'microsoftsql');
  if (!loaded.ok) {
    return NextResponse.json(
      { success: false, error: loaded.error },
      { status: loaded.status },
    );
  }

  try {
    const tableSchema = await getTableSchema(loaded.credentials, database, schema, table);
    return NextResponse.json({ success: true, schema: tableSchema });
  } catch (e: any) {
    const msg = e?.message ?? 'Unknown error';
    const isValidationError = msg.includes('invalid database name');
    return NextResponse.json(
      { success: false, error: msg },
      { status: isValidationError ? 400 : 502 },
    );
  }
}
