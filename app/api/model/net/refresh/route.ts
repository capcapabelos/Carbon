// app/api/model/net/refresh/route.ts
// v5.0: Native Supabase — no Neo4j sync. Evaluates warm triggers only.

import { NextRequest, NextResponse } from 'next/server';
import { getAllPendingSummaries, getPendingSummary } from '@/lib/canvas/helper/mutation-ledger';
import { evaluate } from '@/lib/canvas/helper/warm-triggers';
import { requirePermission } from '@/lib/graphs/auth';

// ============================================================================
// POST — Evaluate warm path (no Neo4j sync)
// ============================================================================

export async function POST(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId } = ctx;

  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { objectTypeId } = body;

  try {
    if (objectTypeId) {
      const summary = await getPendingSummary(userId, objectTypeId);
      const decision = evaluate(summary, { userViewing: true });
      return NextResponse.json({
        objectTypeId,
        fired: decision.shouldFire,
        reason: decision.reason,
        pendingMutations: summary.totalMutations,
      });
    }

    const summaries = await getAllPendingSummaries(userId);

    if (summaries.length === 0) {
      return NextResponse.json({ fired: 0, total: 0, message: 'no_pending_mutations' });
    }

    let fired = 0;
    const results: Array<{ objectTypeId: string; fired: boolean; reason: string; pending: number }> = [];

    for (const summary of summaries) {
      const decision = evaluate(summary, { userViewing: true });
      if (decision.shouldFire) fired++;
      results.push({
        objectTypeId: summary.objectTypeId,
        fired: decision.shouldFire,
        reason: decision.reason,
        pending: summary.totalMutations,
      });
    }

    return NextResponse.json({ fired, total: summaries.length, types: results });

  } catch (err: any) {
    console.error('[net/refresh] Error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ============================================================================
// GET — Query pending mutation status (for UI badges/indicators)
// ============================================================================

export async function GET(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;
  const { userId } = ctx;

  const { searchParams } = new URL(request.url);
  const objectTypeId = searchParams.get('objectTypeId');

  try {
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
