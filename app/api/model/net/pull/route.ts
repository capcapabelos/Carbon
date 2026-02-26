// app/api/model/net/pull/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { enqueueNetworkerJob } from '@/lib/workers/networker';

export async function POST(req: NextRequest) {
  try {
    const { objectTypeId, userId } = await req.json();

    if (!objectTypeId || !userId) {
      return NextResponse.json(
        { error: 'objectTypeId and userId are required' },
        { status: 400 },
      );
    }

    const jobId = await enqueueNetworkerJob({
      userId,
      objectTypeId,
      triggerType: 'initial',
      facets: null,
    });

    return NextResponse.json({ success: true, jobId });
  } catch (err: any) {
    console.error('[net/pull] Error:', err);
    return NextResponse.json(
      { error: err.message || 'Failed to enqueue net pull' },
      { status: 500 },
    );
  }
}