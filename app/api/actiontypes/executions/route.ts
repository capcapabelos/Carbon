// ═══════════════════════════════════════════════════════════════════
// app/api/actiontypes/executions/route.ts
// Read-only audit trail for action_type executions.
// Append-only at write — no POST/PUT/DELETE.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

// ============================================================================
// GET — list / single / stats
// ============================================================================
//
// Query params (combinable):
//   ?actionTypeId=uuid   → executions of this action type
//   ?objectTypeId=uuid   → executions targeting this OT
//   ?succeeded=true|false→ filter by outcome
//   ?limit=50            → default 50, max 200
//   ?cursor=ISO          → keyset pagination by created_at DESC
//   ?stats=true          → return aggregates instead of rows

export async function GET(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const { searchParams } = new URL(req.url);
  const actionTypeId = searchParams.get('actionTypeId');
  const objectTypeId = searchParams.get('objectTypeId');
  const succeededStr = searchParams.get('succeeded');
  const wantStats    = searchParams.get('stats') === 'true';
  const limit        = Math.min(200, Math.max(1, Number(searchParams.get('limit') || 50)));
  const cursor       = searchParams.get('cursor');

  try {
    if (wantStats) {
      return await handleStats(actionTypeId, objectTypeId);
    }

    let q = supabaseRLS
      .from('action_type_executions')
      .select('id, action_type_id, target_object_type_id, executed_by, execution_id, service, resource, operation, succeeded, error, error_code, denial_context, items_produced, objects_upserted, objects_updated, objects_skipped, error_count, duration_ms, trace_id, root_trace_id, upstream_execution_id, root_execution_id, depth, event_count, action_type_version_id, action_type_version_number, idempotency_key, canonical_payload_hash, idempotency_user_key, ttl_expires_at, report, created_at')
      .order('created_at', { ascending: false })
      .limit(limit);

    if (actionTypeId) q = q.eq('action_type_id', actionTypeId);
    if (objectTypeId) q = q.eq('target_object_type_id', objectTypeId);
    if (succeededStr) q = q.eq('succeeded', succeededStr === 'true');
    if (cursor)       q = q.lt('created_at', cursor);

    const { data, error } = await q;
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    // Fase 2 + 3.8 — counters per execution: un solo batch query cubre
    // los events `idempotency.hit` (Fase 2) y los de resiliencia
    // (Fase 3: retries, CB blocks, rate limits, exhausted, recovered).
    // Se reducen client-side por phase → contadores por ejecución.
    const rows = data || [];
    let enriched = rows as any[];
    if (rows.length > 0) {
      const execIds = rows.map(r => r.id);
      const TRACKED_PHASES = [
        'idempotency.hit',
        'delegate.retry_attempt',
        'worker.retry_attempt',
        'worker.retry_recovered',
        'circuit_breaker.blocked',
        'rate_limit.exceeded',
        'delegate.exhausted',
      ];
      const { data: relevantEvents } = await supabaseRLS
        .from('action_type_events')
        .select('execution_id, phase')
        .in('execution_id', execIds)
        .in('phase', TRACKED_PHASES);

      type Buckets = {
        hit_count:          number;
        retry_count:        number;
        cb_blocked_count:   number;
        rate_limited_count: number;
        recovered:          boolean;
        exhausted:          boolean;
      };
      const byExec: Record<string, Buckets> = {};
      const zero = (): Buckets => ({
        hit_count: 0, retry_count: 0, cb_blocked_count: 0,
        rate_limited_count: 0, recovered: false, exhausted: false,
      });

      for (const ev of relevantEvents ?? []) {
        const id    = (ev as any).execution_id as string;
        const phase = (ev as any).phase        as string;
        const b = byExec[id] ?? (byExec[id] = zero());
        switch (phase) {
          case 'idempotency.hit':           b.hit_count++; break;
          case 'delegate.retry_attempt':    b.retry_count++; break;
          case 'worker.retry_attempt':      b.retry_count++; break;
          case 'circuit_breaker.blocked':   b.cb_blocked_count++; break;
          case 'rate_limit.exceeded':       b.rate_limited_count++; break;
          case 'worker.retry_recovered':    b.recovered = true; break;
          case 'delegate.exhausted':        b.exhausted = true; break;
        }
      }

      enriched = rows.map(r => ({ ...r, ...(byExec[r.id] ?? zero()) }));
    }

    const nextCursor = enriched.length === limit ? enriched[enriched.length - 1].created_at : null;
    return NextResponse.json({ executions: enriched, nextCursor });
  } catch (err: any) {
    console.error('[ActionType Executions] GET error:', err);
    return NextResponse.json({ error: err?.message || 'Internal error' }, { status: 500 });
  }
}

// ── Aggregated stats ──────────────────────────────────────────────

async function handleStats(actionTypeId: string | null, objectTypeId: string | null) {
  let q = supabaseRLS
    .from('action_type_executions')
    .select('id, succeeded, items_produced, objects_upserted, objects_updated, objects_skipped, error_count, duration_ms, error_code, denial_context, expression_trace, upstream_execution_id, root_execution_id, depth, created_at');

  if (actionTypeId) q = q.eq('action_type_id', actionTypeId);
  if (objectTypeId) q = q.eq('target_object_type_id', objectTypeId);

  const { data, error } = await q;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const rows = data || [];
  const total       = rows.length;
  const succeeded   = rows.filter(r => r.succeeded).length;
  const failed      = total - succeeded;
  const lastRun     = rows.reduce<string | null>((acc, r) =>
    !acc || r.created_at > acc ? r.created_at : acc, null);

  const sum = (k: keyof typeof rows[number]) =>
    rows.reduce((acc, r) => acc + ((r[k] as number) || 0), 0);

  const avgDuration = total > 0 ? Math.round(sum('duration_ms') / total) : 0;

  // Fase 4.8 — denials (PERMISSION_DENIED en error_code).
  const deniedRows      = rows.filter(r => (r as any).error_code === 'PERMISSION_DENIED');
  const denied          = deniedRows.length;
  const deniedRatePct   = total > 0 ? Math.round((denied / total) * 100) : 0;

  // Breakdown top reasons (desde denial_context.reason).
  const reasonCounts = new Map<string, number>();
  for (const r of deniedRows) {
    const reason = (r as any).denial_context?.reason as string | undefined;
    const key = reason || 'UNKNOWN';
    reasonCounts.set(key, (reasonCounts.get(key) ?? 0) + 1);
  }
  const topDeniedReasons = Array.from(reasonCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([reason, count]) => ({ reason, count }));

  // Fase 5.9 — expression aggregates (agg sobre expression_trace per-run).
  let exprEvalCount    = 0;
  let exprSuccessCount = 0;
  let exprErrorCount   = 0;
  let exprTimeoutCount = 0;
  let exprTotalMs      = 0;
  let exprRunsWithExpr = 0;
  for (const r of rows) {
    const trace = (r as any).expression_trace as Record<string, any> | null;
    if (!trace) continue;
    const ec = Number(trace.evalCount ?? 0);
    if (ec === 0) continue;
    exprRunsWithExpr += 1;
    exprEvalCount    += ec;
    exprSuccessCount += Number(trace.successCount ?? 0);
    exprErrorCount   += Number(trace.errorCount   ?? 0);
    exprTimeoutCount += Number(trace.timeoutCount ?? 0);
    exprTotalMs      += Number(trace.totalMs      ?? 0);
  }
  const exprAvgMsPerRun = exprRunsWithExpr > 0 ? Math.round(exprTotalMs / exprRunsWithExpr) : 0;

  return NextResponse.json({
    stats: {
      total,
      succeeded,
      failed,
      denied,
      deniedRatePct,
      topDeniedReasons,
      lastRun,
      totals: {
        itemsProduced:   sum('items_produced'),
        objectsUpserted: sum('objects_upserted'),
        objectsUpdated:  sum('objects_updated'),
        objectsSkipped:  sum('objects_skipped'),
        errors:          sum('error_count'),
      },
      avgDurationMs: avgDuration,
      // Fase 5.9 — expressions (solo si al menos un run tuvo exprs).
      expressions: exprRunsWithExpr > 0 ? {
        runsWithExpressions: exprRunsWithExpr,
        evalCount:           exprEvalCount,
        successCount:        exprSuccessCount,
        errorCount:          exprErrorCount,
        timeoutCount:        exprTimeoutCount,
        avgMsPerRun:         exprAvgMsPerRun,
      } : null,
      // Fase 6.10 — chains: señales de causality del action_type.
      chains: (() => {
        let roots = 0, links = 0, maxDepth = 0, depthSum = 0;
        const rootsById = new Map<string, { count: number; maxDepth: number }>();
        for (const r of rows as any[]) {
          const d  = Number(r.depth ?? 0);
          const up = r.upstream_execution_id as string | null;
          const root = r.root_execution_id as string | null;
          if (!up || d === 0) roots += 1;
          else { links += 1; depthSum += d; }
          if (d > maxDepth) maxDepth = d;
          if (root) {
            const s = rootsById.get(root) ?? { count: 0, maxDepth: 0 };
            s.count += 1;
            if (d > s.maxDepth) s.maxDepth = d;
            rootsById.set(root, s);
          }
        }
        const chainsWithLinks = Array.from(rootsById.values()).filter(v => v.count >= 2).length;
        if (roots === 0 && links === 0) return null;
        return {
          roots,
          links,
          chainsWithLinks,
          maxDepth,
          avgDepth: links > 0 ? Math.round((depthSum / links) * 100) / 100 : 0,
        };
      })(),
    },
  });
}
