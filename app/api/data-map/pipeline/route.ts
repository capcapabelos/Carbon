// app/api/data-map/pipeline/route.ts
import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

export async function GET(request: Request) {
  try {
    const userId = request.headers.get('X-User-Id');
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const today = new Date(); today.setHours(0, 0, 0, 0);
    const { data: execs } = await supabaseAdmin.from('pipeline_state').select('id, signal_id, layer, status, started_at, completed_at, metadata').eq('user_id', userId).order('started_at', { ascending: false }).limit(100);

    const all = execs || [];
    const td = all.filter(e => e.started_at && new Date(e.started_at) >= today);
    const durs = td.filter(e => e.status === 'completed' && e.started_at && e.completed_at).map(e => new Date(e.completed_at!).getTime() - new Date(e.started_at).getTime()).filter(d => d > 0);

    return NextResponse.json({ success: true, data: {
      executions: all,
      health: {
        activeJobs: all.filter(e => e.status === 'processing').length,
        completedToday: td.filter(e => e.status === 'completed').length,
        failedToday: td.filter(e => e.status === 'failed').length,
        avgProcessingMs: durs.length > 0 ? Math.round(durs.reduce((a, b) => a + b, 0) / durs.length) : 0,
        lastActivity: all[0]?.started_at || '',
      },
    }});
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}