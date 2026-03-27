// app/api/model/net/pull/route.ts
// v4.0: Pull to Twin now goes directly to neo4j-sync (no Networker intermediary)

import { NextRequest, NextResponse } from 'next/server';
import { enqueueNeo4jSyncJob } from '@/lib/workers/neo4j-sync';

export async function POST(req: NextRequest) {
  try {
    const { objectTypeId, userId } = await req.json();

    if (!userId) {
      return NextResponse.json(
        { error: 'userId is required' },
        { status: 400 },
      );
    }

    const jobId = await enqueueNeo4jSyncJob({
      userId,
      triggerType: 'manual',
      objectTypeId: objectTypeId || undefined,
    });

    return NextResponse.json({ success: true, jobId });
  } catch (err: any) {
    console.error('[net/pull] Error:', err);
    return NextResponse.json(
      { error: err.message || 'Failed to enqueue twin sync' },
      { status: 500 },
    );
  }
}
