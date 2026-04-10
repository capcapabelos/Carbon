// app/api/model/objects/sync-status/route.ts
// ═══════════════════════════════════════════════════════════════════
// GET /api/model/objects/sync-status?objectTypeId={id}
// ═══════════════════════════════════════════════════════════════════
//
// Returns the current state of a background dataset → objects sync.
// The UI polls this after PUT /api/model (resource: 'datasets') so the
// user can see progress on million-row datasets without blocking the
// request that triggered the sync.

import { NextRequest, NextResponse } from 'next/server';
import { getSyncStatus } from '../sync-status';

export async function GET(request: NextRequest) {
  const objectTypeId = request.nextUrl.searchParams.get('objectTypeId');
  if (!objectTypeId) {
    return NextResponse.json({ error: 'objectTypeId is required' }, { status: 400 });
  }

  const status = await getSyncStatus(objectTypeId);
  if (!status) {
    return NextResponse.json({ state: 'idle' });
  }

  return NextResponse.json(status);
}
