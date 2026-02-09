// app/api/integrations/drive/disconnect/route.ts
/**
 * Drive Disconnect Route v2
 *
 * Full cleanup: data_signals + api_connections row.
 */

import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

export async function DELETE(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    let userId = searchParams.get('userId');

    if (!userId) {
      try { const body = await request.json(); userId = body.userId; } catch { /**/ }
    }

    if (!userId) {
      return NextResponse.json({ success: false, error: 'User ID is required' }, { status: 400 });
    }

    // 1. Cleanup data_signals
    let signalsDeleted = 0;
    try {
      const { data: signals } = await supabaseAdmin
        .from('data_signals').select('id')
        .eq('user_id', userId).like('source_id', `drive:${userId}:%`);

      if (signals && signals.length > 0) {
        for (let i = 0; i < signals.length; i += 100) {
          const batch = signals.slice(i, i + 100).map(s => s.id);
          await supabaseAdmin.from('data_signals').delete().in('id', batch);
        }
        signalsDeleted = signals.length;
        console.log(`[Drive Disconnect] Cleaned ${signalsDeleted} data_signals for ${userId}`);
      }
    } catch (err: any) {
      console.error('[Drive Disconnect] data_signals cleanup error:', err.message);
    }

    // 2. Delete api_connections row
    const { error: deleteError } = await supabaseAdmin
      .from('api_connections').delete()
      .eq('user_id', userId).eq('service_type', 'drive');

    if (deleteError) {
      console.error('[Drive Disconnect] Error deleting connection:', deleteError);
      return NextResponse.json({ success: false, error: deleteError.message }, { status: 500 });
    }

    console.log(`[Drive Disconnect] ✅ Disconnected for ${userId} (${signalsDeleted} signals cleaned)`);
    return NextResponse.json({ success: true, connected: false, cleanedUp: signalsDeleted });

  } catch (error) {
    console.error('[Drive Disconnect] Unexpected error:', error);
    return NextResponse.json({ success: false, error: 'Failed to disconnect' }, { status: 500 });
  }
}

export async function POST(request: Request) { return DELETE(request); }
export async function GET() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function PUT() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }