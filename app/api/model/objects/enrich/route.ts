// app/api/model/objects/enrich/route.ts
/**
 * Object Property Enrichment API
 *
 * POST /api/model/objects/enrich
 *   Body: { userId, objectTypeId, objectIds: string[] }
 *   → Enqueues an 'enrich-properties' job to clean up raw dataset properties
 *   → Returns jobId for polling via GET /api/model/objects/extract?jobId=xxx
 *
 * This is called by the frontend after bulk object creation to normalize
 * raw CSV column names into clean display-ready property names/values.
 */

import { NextRequest, NextResponse } from 'next/server';
import { enqueueEnrichment } from '@/lib/workers/object-population-worker';

export async function POST(request: NextRequest) {
  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { userId, objectTypeId, objectIds } = body;

  if (!userId || !objectTypeId) {
    return NextResponse.json({ error: 'userId and objectTypeId required' }, { status: 400 });
  }

  if (!Array.isArray(objectIds) || objectIds.length === 0) {
    return NextResponse.json({ error: 'objectIds array required' }, { status: 400 });
  }

  try {
    const jobId = await enqueueEnrichment({
      jobType: 'enrich-properties',
      userId,
      objectTypeId,
      objectIds,
    });

    return NextResponse.json({ jobId, objectCount: objectIds.length });
  } catch (err: any) {
    console.error('[Enrich API] Error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}