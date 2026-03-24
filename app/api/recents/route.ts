// app/api/recents/route.ts
// Persist workspace recents in Supabase — table: user_recents
//
// TABLE (run once in Supabase SQL editor):
// ──────────────────────────────────────────
// CREATE TABLE IF NOT EXISTS user_recents (
//   id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
//   user_id text NOT NULL,
//   key text NOT NULL,
//   data jsonb NOT NULL,
//   accessed_at timestamptz DEFAULT now(),
//   UNIQUE(user_id, key)
// );
// CREATE INDEX IF NOT EXISTS idx_user_recents_user
//   ON user_recents(user_id, accessed_at DESC);
// ──────────────────────────────────────────

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

const MAX_RECENTS = 30;

/** GET /api/recents?userId=X  →  { data: RecentItem[] } */
export async function GET(req: NextRequest) {
  const userId = new URL(req.url).searchParams.get('userId');
  if (!userId) return NextResponse.json({ error: 'userId required' }, { status: 400 });

  try {
    const { data, error } = await supabaseAdmin
      .from('user_recents')
      .select('key, data, accessed_at')
      .eq('user_id', userId)
      .order('accessed_at', { ascending: false })
      .limit(MAX_RECENTS);

    if (error) {
      console.error('[recents] GET error:', error.message);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // Reconstruct RecentItem[] from stored JSONB
    const recents = (data || []).map((row) => ({
      ...row.data,
      key: row.key,
      timestamp: new Date(row.accessed_at).getTime(),
    }));

    return NextResponse.json({ data: recents });
  } catch (err: any) {
    console.error('[recents] GET unexpected:', err);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}

/** POST /api/recents  body: { userId, item }  →  upsert */
export async function POST(req: NextRequest) {
  const { userId, item } = await req.json();
  if (!userId || !item?.key) {
    return NextResponse.json({ error: 'userId and item.key required' }, { status: 400 });
  }

  try {
    // Upsert: insert or update on conflict (user_id, key)
    const { error } = await supabaseAdmin
      .from('user_recents')
      .upsert(
        {
          user_id: userId,
          key: item.key,
          data: item,
          accessed_at: new Date().toISOString(),
        },
        { onConflict: 'user_id,key' },
      );

    if (error) {
      console.error('[recents] POST error:', error.message);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // Prune old entries beyond MAX_RECENTS
    const { data: all } = await supabaseAdmin
      .from('user_recents')
      .select('id')
      .eq('user_id', userId)
      .order('accessed_at', { ascending: false });

    if (all && all.length > MAX_RECENTS) {
      const toDelete = all.slice(MAX_RECENTS).map((r) => r.id);
      await supabaseAdmin.from('user_recents').delete().in('id', toDelete);
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error('[recents] POST unexpected:', err);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}
