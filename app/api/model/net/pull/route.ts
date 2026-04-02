// app/api/model/net/pull/route.ts
// v5.0: Native Supabase — no Neo4j sync needed.
// Twin data is read directly from Supabase tables.
// This endpoint is kept for backward compatibility.

import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  try {
    const { userId } = await req.json();

    if (!userId) {
      return NextResponse.json({ error: 'userId is required' }, { status: 400 });
    }

    // No-op: Twin data is now served directly from Supabase.
    // No sync step is required.
    return NextResponse.json({ success: true, message: 'Twin data is served natively from Supabase. No sync needed.' });
  } catch (err: any) {
    console.error('[net/pull] Error:', err);
    return NextResponse.json({ error: err.message || 'Failed' }, { status: 500 });
  }
}
