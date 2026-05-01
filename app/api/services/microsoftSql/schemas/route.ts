// ═══════════════════════════════════════════════════════════════════
// GET /api/services/microsoftSql/schemas
//   ?credentialId=...&database=...
//
// Query params:
//   · credentialId — required
//   · database     — required (DB name, validated por isValidSqlIdentifier)
//
// Returns las schemas user (dbo, Sales, Inventory, etc.). Default
// filtra schemas de sistema (sys, INFORMATION_SCHEMA, db_*, guest, mdb_).
//
// Used por el wizard locator chain como step 2 (después del database
// picker; parent: database).
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { listSchemas } from '@/lib/services/microsoftSql/schema';

export async function GET(req: NextRequest) {
  return withRLSContext(() => handle(req));
}

async function handle(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const sp = req.nextUrl.searchParams;
  const credentialId = sp.get('credentialId');
  const database     = sp.get('database');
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

  const loaded = await loadServiceCredentials(credentialId, 'microsoftsql');
  if (!loaded.ok) {
    return NextResponse.json(
      { success: false, error: loaded.error },
      { status: loaded.status },
    );
  }

  try {
    const schemas = await listSchemas(loaded.credentials, database);
    return NextResponse.json({ success: true, schemas });
  } catch (e: any) {
    // Distinguish injection-guard rejections (400) from upstream failures (502).
    const msg = e?.message ?? 'Unknown error';
    const isValidationError = msg.includes('invalid database name');
    return NextResponse.json(
      { success: false, error: msg },
      { status: isValidationError ? 400 : 502 },
    );
  }
}
