// ═══════════════════════════════════════════════════════════════════
// app/api/actiontypes/chains/[rootId]/route.ts
//
// Fase 6.8 — GET tree de una execution chain.
//
// `:rootId` es el UUID de `action_type_executions.root_execution_id`.
// Usa el índice parcial `idx_action_type_executions_root_chain`
// (migración 20260527) → query O(chain_size) con B-tree scan.
//
// Response shape
// ──────────────
// {
//   root:       ExecutionSummary,
//   nodes:      ExecutionSummary[],   // incluye root, ordered by depth/created_at
//   edges:      { from: string; to: string; }[],   // DAG edges via upstream_execution_id
//   actionTypes: Record<id, ActionTypeMeta>,        // metadata para render real-canvas
//   totalNodes: N,
//   maxDepth:   N,
//   summary: {
//     succeeded: N, failed: N, denied: N,
//     totalDurationMs: N,
//     rootStartedAt:   ISO,
//     latestActivity:  ISO,
//     byActionType: [{actionTypeId, count}],
//     byDepth:      [{depth, count}],
//   }
// }
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ rootId: string }> },
) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const { rootId } = await params;
  if (!rootId) {
    return NextResponse.json({ error: 'bad_request', message: 'rootId required' }, { status: 400 });
  }

  try {
    // ── 1. Fetch todas las executions de la cadena ──────────────────
    const { data: rows, error } = await supabaseRLS
      .from('action_type_executions')
      .select(`
        id, workspace_id, action_type_id, target_object_type_id,
        executed_by, service, resource, operation,
        succeeded, error, error_code,
        items_produced, objects_upserted, objects_updated, objects_skipped,
        error_count, duration_ms,
        trace_id, root_trace_id,
        upstream_execution_id, root_execution_id, depth,
        action_type_version_number,
        created_at
      `)
      .eq('root_execution_id', rootId)
      .order('depth',      { ascending: true })
      .order('created_at', { ascending: true });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const nodes = rows ?? [];
    if (nodes.length === 0) {
      return NextResponse.json({ error: 'chain_not_found' }, { status: 404 });
    }

    // ── 2. Root = fila cuya id == rootExecutionId ──────────────────
    const root = nodes.find(n => (n as any).id === rootId) ?? nodes[0];

    // ── 3. Edges (upstream_execution_id → id) ──────────────────────
    const edges: Array<{ from: string; to: string }> = [];
    for (const n of nodes) {
      const up = (n as any).upstream_execution_id as string | null;
      if (up) edges.push({ from: up, to: (n as any).id });
    }

    // ── 4. Summary / aggregates ────────────────────────────────────
    let succeeded = 0, failed = 0, denied = 0, totalDurationMs = 0;
    let rootStartedAt: string | null = (root as any).created_at ?? null;
    let latestActivity: string | null = null;
    const byActionType = new Map<string, number>();
    const byDepth      = new Map<number, number>();
    let maxDepth = 0;

    for (const n of nodes as any[]) {
      if (n.error_code === 'PERMISSION_DENIED') denied += 1;
      else if (n.succeeded) succeeded += 1;
      else failed += 1;

      totalDurationMs += Number(n.duration_ms ?? 0);
      if (!rootStartedAt || n.created_at < rootStartedAt) rootStartedAt = n.created_at;
      if (!latestActivity || n.created_at > latestActivity) latestActivity = n.created_at;

      const atId = n.action_type_id as string;
      byActionType.set(atId, (byActionType.get(atId) ?? 0) + 1);

      const d = Number(n.depth ?? 0);
      byDepth.set(d, (byDepth.get(d) ?? 0) + 1);
      if (d > maxDepth) maxDepth = d;
    }

    // ── 5. Action-type metadata map ────────────────────────────────
    // Single batched fetch for icon/color/name/kind/contract of every
    // distinct action_type referenced in the chain. Allows the canvas
    // to render each execution with the *real* action-type identity
    // instead of a generic circle.
    const distinctActionTypeIds = Array.from(
      new Set((nodes as any[]).map(n => n.action_type_id).filter(Boolean)),
    );
    const actionTypes: Record<string, {
      id: string; name: string; icon: string | null; color: string | null;
      kind: string; contract: string | null; operation: string;
    }> = {};
    if (distinctActionTypeIds.length > 0) {
      const { data: atRows } = await supabaseRLS
        .from('action_types')
        .select('id, name, icon, color, kind, contract, operation')
        .in('id', distinctActionTypeIds);
      for (const r of atRows ?? []) {
        actionTypes[(r as any).id] = {
          id:       (r as any).id,
          name:     (r as any).name,
          icon:     (r as any).icon,
          color:    (r as any).color,
          kind:     (r as any).kind,
          contract: (r as any).contract,
          operation:(r as any).operation,
        };
      }
    }

    return NextResponse.json({
      root:  shapeSummary(root),
      nodes: nodes.map(shapeSummary),
      edges,
      actionTypes,
      totalNodes: nodes.length,
      maxDepth,
      summary: {
        succeeded, failed, denied,
        totalDurationMs,
        rootStartedAt,
        latestActivity,
        byActionType: Array.from(byActionType.entries())
          .sort((a, b) => b[1] - a[1])
          .map(([actionTypeId, count]) => ({ actionTypeId, count })),
        byDepth: Array.from(byDepth.entries())
          .sort((a, b) => a[0] - b[0])
          .map(([depth, count]) => ({ depth, count })),
      },
    });
  } catch (err: any) {
    console.error('[chains] GET tree error:', err);
    return NextResponse.json(
      { error: 'internal_error', message: err?.message || 'Internal error' },
      { status: 500 },
    );
  }
}

// ── Helpers ─────────────────────────────────────────────────────────

function shapeSummary(r: any) {
  return {
    id:                   r.id,
    actionTypeId:         r.action_type_id,
    targetObjectTypeId:   r.target_object_type_id,
    executedBy:           r.executed_by,
    service:              r.service,
    resource:             r.resource,
    operation:            r.operation,
    succeeded:            r.succeeded,
    error:                r.error,
    errorCode:            r.error_code,
    itemsProduced:        r.items_produced,
    objectsUpserted:      r.objects_upserted,
    objectsUpdated:       r.objects_updated,
    objectsSkipped:       r.objects_skipped,
    errorCount:           r.error_count,
    durationMs:           r.duration_ms,
    traceId:              r.trace_id,
    rootTraceId:          r.root_trace_id,
    upstreamExecutionId:  r.upstream_execution_id,
    rootExecutionId:      r.root_execution_id,
    depth:                r.depth,
    actionTypeVersion:    r.action_type_version_number,
    createdAt:            r.created_at,
  };
}
