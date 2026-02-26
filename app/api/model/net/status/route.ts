// app/api/model/net/status/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/db/client';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const objectTypeId = searchParams.get('objectTypeId');
  const userId = searchParams.get('userId');

  if (!objectTypeId || !userId) {
    return NextResponse.json(
      { error: 'objectTypeId and userId are required' },
      { status: 400 },
    );
  }

  try {
    const { data, error } = await supabaseAdmin
      .from('net')
      .select('id, status, generation, last_analyzed_at, last_error')
      .eq('user_id', userId)
      .eq('object_type_id', objectTypeId)
      .single();

    if (error && error.code === 'PGRST116') {
      return NextResponse.json({ exists: false, status: 'none' });
    }
    if (error) throw error;

    return NextResponse.json({
      exists: true,
      id: data.id,
      status: data.status,
      generation: data.generation,
      lastAnalyzedAt: data.last_analyzed_at,
      lastError: data.last_error,
    });
  } catch (err: any) {
    console.error('[net/status] Error:', err);
    return NextResponse.json(
      { error: err.message || 'Failed to check net status' },
      { status: 500 },
    );
  }
}