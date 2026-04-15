// app/api/graphs/enhance/route.ts
// ════════════════════════════════════════════════════════════════════
// POST /api/graphs/enhance
//
// Orchestrates: fetch datasets → generateGraphFromSchema → AI enhance.
// Returns the enriched { nodes, edges, stats } ready for patchGraph.
//
// Body: { userId, credentialId }
// ════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import {
  generateGraphFromSchema,
  type DatasetForGenerator,
} from '@/lib/graphs/generate-from-schema';
import {
  enhanceGraphWithAI,
  applyAiEnhancement,
} from '@/lib/graphs/enhance-with-ai';
import { requirePermission } from '@/lib/graphs/auth';

export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;

    const body = await req.json();
    const { credentialId } = body as { credentialId?: string };

    if (!credentialId) {
      return NextResponse.json(
        { error: 'bad_request', message: 'credentialId is required' },
        { status: 400 },
      );
    }

    // ── 1. Fetch datasets (same as handleGenerateFromSchema) ────
    const dsUrl = new URL('/api/datasets', req.nextUrl.origin);
    dsUrl.searchParams.set('userId', userId);
    dsUrl.searchParams.set('credentialId', credentialId);
    const dsRes = await fetch(dsUrl.toString(), { cache: 'no-store' });
    if (!dsRes.ok) {
      const err = await dsRes.json().catch(() => ({}));
      return NextResponse.json(
        { error: err?.error || `Datasets fetch failed: HTTP ${dsRes.status}` },
        { status: 502 },
      );
    }
    const dsData = await dsRes.json();
    const datasets = (dsData?.datasets || []) as DatasetForGenerator[];

    // ── 2. Generate base graph (deterministic, pure) ────────────
    const baseGraph = generateGraphFromSchema({ datasets });

    // ── 3. AI enhancement (single Sonnet call) ──────────────────
    let enhanced = baseGraph;
    try {
      const patch = await enhanceGraphWithAI(datasets, baseGraph);
      enhanced = applyAiEnhancement(baseGraph, patch);
    } catch (err) {
      // Graceful degradation: AI failure → return base graph.
      console.warn('[/api/graphs/enhance] AI enhancement failed, using base graph:', err);
    }

    return NextResponse.json({
      nodes: enhanced.nodes,
      edges: enhanced.edges,
      stats: enhanced.stats,
    });
  } catch (err) {
    console.error('[/api/graphs/enhance]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Internal error' },
      { status: 500 },
    );
  }
}
