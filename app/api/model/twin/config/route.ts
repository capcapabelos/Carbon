// app/api/model/twin/config/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { createClient } from '@supabase/supabase-js';

function sb() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
}

export const dynamic = 'force-dynamic';

export async function GET() {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { data } = await sb().from('twin_view_config').select('config').eq('user_id', userId).single();
  return NextResponse.json({ config: data?.config ?? null });
}

export async function POST(req: NextRequest) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { config } = await req.json();
  await sb().from('twin_view_config').upsert({ user_id: userId, config, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
  return NextResponse.json({ ok: true });
}