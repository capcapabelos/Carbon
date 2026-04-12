// app/api/graphs/import/route.ts
/**
 * POST /api/graphs/import
 *
 * Enqueues a graph import job. Called when the user clicks "Run" in the
 * RunImportModal after the schema has been validated successfully.
 *
 * Body: { userId, graphId, graphName, catalogId }
 * Returns: { jobId }
 */

import { NextRequest, NextResponse } from 'next/server';
import { enqueueGraphImport } from '@/lib/workers/graph-import-worker';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { userId, graphId, graphName, catalogId } = body;

    if (!userId || !graphId || !graphName || !catalogId) {
      return NextResponse.json(
        { error: 'Missing required fields: userId, graphId, graphName, catalogId' },
        { status: 400 },
      );
    }

    const jobId = await enqueueGraphImport({
      userId,
      graphId,
      graphName,
      catalogId,
    });

    return NextResponse.json({ jobId });
  } catch (err: any) {
    console.error('[api/graphs/import] Error:', err);
    return NextResponse.json(
      { error: err?.message || 'Failed to enqueue import job' },
      { status: 500 },
    );
  }
}
