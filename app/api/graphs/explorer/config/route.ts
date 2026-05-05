// app/api/graphs/explorer/config/route.ts
/**
 * GET  /api/graphs/explorer/config
 * PUT  /api/graphs/explorer/config              — Upsert canvas state.
 *
 * Single row per user in `explorer_config`. The PUT body is the full
 * canvas snapshot (nodes, edges, positions, styles) — the client
 * debounces writes so this is called at most every ~2s.
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

const NO_CACHE = { 'Cache-Control': 'no-store' };

// ── GET — load ─────────────────────────────────────────────────

export async function GET(_req: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  const { data, error } = await supabaseRLS
    .from('explorer_config')
    .select('nodes, edges, positions, label_styles, rel_styles, updated_at')
    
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

  // Extract layout preferences stored under __meta__ inside positions
  const rawPositions = (data.positions ?? {}) as Record<string, unknown>;
  const meta = (rawPositions.__meta__ ?? {}) as Record<string, unknown>;
  // Return positions without the __meta__ key
  const { __meta__: _discard, ...cleanPositions } = rawPositions;

  return NextResponse.json(
    {
      nodes: data.nodes ?? {},
      edges: data.edges ?? {},
      positions: cleanPositions,
      labelStyles: data.label_styles ?? {},
      relStyles: data.rel_styles ?? {},
      layout: meta.layout ?? null,
      hierarchicalDir: meta.hierarchicalDir ?? null,
      nodeSizeMode: meta.nodeSizeMode ?? 'constant',
      nodeSizeProperty: meta.nodeSizeProperty ?? '',
      nodeSizeRange: meta.nodeSizeRange ?? [20, 60],
      scaleEdgesByDegree: meta.scaleEdgesByDegree ?? true,
      hiddenLabels: meta.hiddenLabels ?? [],
      collapsedLabels: meta.collapsedLabels ?? [],
      savedViews: meta.savedViews ?? [],
      updatedAt: data.updated_at,
    },
    { headers: NO_CACHE },
  );
}

// ── PUT — upsert ───────────────────────────────────────────────

export async function PUT(req: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  const body = await req.json();
  const { 
    nodes, edges, positions, labelStyles, relStyles, layout, hierarchicalDir,
    nodeSizeMode, nodeSizeProperty, nodeSizeRange, scaleEdgesByDegree,
    hiddenLabels, collapsedLabels, savedViews
  } = body;

  // Embed layout preferences inside positions JSONB under __meta__
  const positionsWithMeta = {
    ...(positions ?? {}),
    __meta__: {
      layout: layout ?? 'forceDirected',
      hierarchicalDir: hierarchicalDir ?? 'down',
      nodeSizeMode: nodeSizeMode ?? 'constant',
      nodeSizeProperty: nodeSizeProperty ?? '',
      nodeSizeRange: nodeSizeRange ?? [20, 60],
      scaleEdgesByDegree: scaleEdgesByDegree ?? true,
      hiddenLabels: hiddenLabels ?? [],
      collapsedLabels: collapsedLabels ?? [],
      savedViews: savedViews ?? [],
    },
  };

  const { error } = await supabaseRLS
    .from('explorer_config')
    .upsert(
      {
        workspace_id: workspaceId,
        created_by: userId,
        nodes: nodes ?? {},
        edges: edges ?? {},
        positions: positionsWithMeta,
        label_styles: labelStyles ?? {},
        rel_styles: relStyles ?? {},
      },
      { onConflict: 'created_by' },
    );

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
