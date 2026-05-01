// ═══════════════════════════════════════════════════════════════════
// GET /api/services/microsoftSql/tables
//   ?credentialId=...&database=...&schema=...&tableTypes=...
//
// Query params:
//   · credentialId — required
//   · database     — required (validated SQL identifier)
//   · schema       — required (parametrized via @schema in query)
//   · tableTypes   — opt — comma-separated subset of 'BASE TABLE,VIEW'.
//                    Default: both. Pasar 'BASE TABLE' para excluir vistas.
//
// Returns BASE TABLEs y VIEWs del schema. Sort alfabético asc.
//
// Used por el wizard locator chain como step 3 (después de database +
// schema; parent: database+schema).
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { listTables, type ListTablesOptions } from '@/lib/services/microsoftSql/schema';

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

  const opts: ListTablesOptions = {};
  const tableTypesRaw = sp.get('tableTypes');
  if (tableTypesRaw) {
    const allowed: ReadonlyArray<'BASE TABLE' | 'VIEW'> = ['BASE TABLE', 'VIEW'];
    const parsed = tableTypesRaw
      .split(',')
      .map((t) => t.trim().toUpperCase())
      .filter((t): t is 'BASE TABLE' | 'VIEW' => allowed.includes(t as any));
    if (parsed.length > 0) opts.tableTypes = parsed;
  }

  const loaded = await loadServiceCredentials(credentialId, 'microsoftsql');
  if (!loaded.ok) {
    return NextResponse.json(
      { success: false, error: loaded.error },
      { status: loaded.status },
    );
  }

  try {
    const tables = await listTables(loaded.credentials, database, schema, opts);
    return NextResponse.json({ success: true, tables });
  } catch (e: any) {
    const msg = e?.message ?? 'Unknown error';
    const isValidationError = msg.includes('invalid database name');
    return NextResponse.json(
      { success: false, error: msg },
      { status: isValidationError ? 400 : 502 },
    );
  }
}
