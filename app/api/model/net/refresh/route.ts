// app/api/model/net/refresh/route.ts
/**
 * Net Refresh API — Trigger warm path when user views their twin
 *
 * POST /api/model/net/refresh
 *   Body: { userId, objectTypeId? }
 *
 *   - If objectTypeId provided: evaluate warm path for that single type
 *   - If omitted: evaluate ALL object types with pending mutations
 *
 *   Returns immediately. The warm path runs in background.
 *   The user sees hot-path data (structurally correct) while AI enriches.
 *
 * GET /api/model/net/refresh?userId=X
 *   → Returns pending mutation counts (for UI indicators)
 */

import { NextRequest, NextResponse } from 'next/server';
import { netSync } from '@/lib/canvas/helper/sync-triggers';
import { getAllPendingSummaries, getPendingSummary } from '@/lib/canvas/helper/mutation-ledger';
import { evaluate } from '@/lib/canvas/helper/warm-triggers';

// ============================================================================
// POST — Trigger warm path (fire-and-forget from frontend)
// ============================================================================

export async function POST(request: NextRequest) {
  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { userId, objectTypeId } = body;
  if (!userId) {
    return NextResponse.json({ error: 'userId required' }, { status: 400 });
  }

  try {
    // ── Single type refresh ──
    if (objectTypeId) {
      const result = await netSync.userViewingTwin(userId, objectTypeId);
      return NextResponse.json({
        objectTypeId,
        ...result,
      });
    }

    // ── All types: evaluate every type with pending mutations ──
    const summaries = await getAllPendingSummaries(userId);

    if (summaries.length === 0) {
      return NextResponse.json({
        fired: 0,
        total: 0,
        message: 'no_pending_mutations',
      });
    }

    let fired = 0;
    const results: Array<{ objectTypeId: string; fired: boolean; reason: string; pending: number }> = [];

    for (const summary of summaries) {
      const result = await netSync.userViewingTwin(userId, summary.objectTypeId);
      if (result.fired) fired++;
      results.push({
        objectTypeId: summary.objectTypeId,
        fired: result.fired,
        reason: result.reason,
        pending: result.pendingMutations,
      });
    }

    return NextResponse.json({
      fired,
      total: summaries.length,
      types: results,
    });

  } catch (err: any) {
    console.error('[net/refresh] Error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ============================================================================
// GET — Query pending mutation status (for UI badges/indicators)
// ============================================================================

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const userId = searchParams.get('userId');
  const objectTypeId = searchParams.get('objectTypeId');

  if (!userId) {
    return NextResponse.json({ error: 'userId required' }, { status: 400 });
  }

  try {
    // Single type
    if (objectTypeId) {
      const summary = await getPendingSummary(userId, objectTypeId);
      const decision = evaluate(summary, { userViewing: false });

      return NextResponse.json({
        objectTypeId,
        pendingMutations: summary.totalMutations,
        mutationTypes: [...summary.mutationTypes],
        wouldFire: decision.shouldFire,
        reason: decision.reason,
        oldestMutationAt: summary.oldestMutationAt,
      });
    }

    // All types
    const summaries = await getAllPendingSummaries(userId);

    return NextResponse.json({
      types: summaries.map(s => ({
        objectTypeId: s.objectTypeId,
        pendingMutations: s.totalMutations,
        mutationTypes: [...s.mutationTypes],
        oldestMutationAt: s.oldestMutationAt,
      })),
      totalPending: summaries.reduce((sum, s) => sum + s.totalMutations, 0),
    });

  } catch (err: any) {
    console.error('[net/refresh] GET error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}