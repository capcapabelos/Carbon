// app/api/graphs/explorer/config/route.ts
/**
 * GET  /api/graphs/explorer/config?userId=...  — Load canvas state.
 * PUT  /api/graphs/explorer/config              — Upsert canvas state.
 *
 * Single row per user in `explorer_config`. The PUT body is the full
 * canvas snapshot (nodes, edges, positions, styles) — the client
 * debounces writes so this is called at most every ~2s.
 */

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

const NO_CACHE = { 'Cache-Control': 'no-store' };

// ── GET — load ─────────────────────────────────────────────────

export async function GET(req: NextRequest) {
  const userId = req.nextUrl.searchParams.get('userId');

  if (!userId) {
    return NextResponse.json({ error: 'userId is required' }, { status: 400 });
  }

  const { data, error } = await supabaseAdmin
    .from('explorer_config')
    .select('nodes, edges, positions, label_styles, rel_styles, updated_at')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // No row yet — fresh canvas
  if (!data) {
    return NextResponse.json(
      { nodes: {}, edges: {}, positions: {}, labelStyles: {}, relStyles: {} },
      { headers: NO_CACHE },
    );
  }

  return NextResponse.json(
    {
      nodes: data.nodes ?? {},
      edges: data.edges ?? {},
      positions: data.positions ?? {},
      labelStyles: data.label_styles ?? {},
      relStyles: data.rel_styles ?? {},
      updatedAt: data.updated_at,
    },
    { headers: NO_CACHE },
  );
}

// ── PUT — upsert ───────────────────────────────────────────────

export async function PUT(req: NextRequest) {
  const body = await req.json();
  const { userId, nodes, edges, positions, labelStyles, relStyles } = body;

  if (!userId) {
    return NextResponse.json({ error: 'userId is required' }, { status: 400 });
  }

  const { error } = await supabaseAdmin
    .from('explorer_config')
    .upsert(
      {
        user_id: userId,
        nodes: nodes ?? {},
        edges: edges ?? {},
        positions: positions ?? {},
        label_styles: labelStyles ?? {},
        rel_styles: relStyles ?? {},
      },
      { onConflict: 'user_id' },
    );

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
