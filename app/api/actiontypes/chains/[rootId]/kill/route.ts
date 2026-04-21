// ═══════════════════════════════════════════════════════════════════
// app/api/actiontypes/chains/[rootId]/kill/route.ts
//
// Fase 6.8 — Kill-switch de una chain.
//
// Uso
// ───
// Cuando una cadena está fugada (runaway), mal configurada, o dispara
// writes no deseados, un admin puede cortarla:
//   · Marca inflight executions (duration_ms=0) como
//     `succeeded=false, error_code='CHAIN_KILLED'`, `error='killed via API'`.
//   · Drena jobs pendientes en la cola CHAIN_DISPATCH que apunten a
//     este root (best-effort — BullMQ no garantiza removal atómico).
//
// NO deshace:
//   · Writes a `objects` ya ocurridos (append-only semantics — usar
//     replay histórico si se necesita rollback).
//   · Events ya emitidos al Redis Stream (eventual trim vía MAXLEN).
//
// Admin-only. Idempotente — matar una chain ya killed es no-op.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { getChainDispatchQueue } from '@/lib/queues/definitions';

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ rootId: string }> },
) {
  const ctx = await requirePermission('admin');
  if (!ctx.ok) return ctx.response;

  const { rootId } = await params;
  if (!rootId) {
    return NextResponse.json({ error: 'bad_request', message: 'rootId required' }, { status: 400 });
  }

  const t0 = Date.now();

  try {
    // ── 1. Verificar que la chain existe + es del workspace ─────────
    const { data: probe, error: probeErr } = await supabaseRLS
      .from('action_type_executions')
      .select('id, workspace_id')
      .eq('root_execution_id', rootId)
      .limit(1)
      .maybeSingle();

    if (probeErr) return NextResponse.json({ error: probeErr.message }, { status: 500 });
    if (!probe)   return NextResponse.json({ error: 'chain_not_found' }, { status: 404 });
    if ((probe as any).workspace_id !== ctx.workspaceId) {
      return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    }

    // ── 2. Marcar inflight executions como killed ───────────────────
    //    Inflight = duration_ms=0 AND succeeded=false (upfront init default).
    //    NO sobreescribimos executions ya completadas — append-only audit.
    const { data: updated, error: upErr } = await supabaseRLS
      .from('action_type_executions')
      .update({
        succeeded:  false,
        error:      'Chain killed via API',
        error_code: 'CHAIN_KILLED',
      })
      .eq('root_execution_id', rootId)
      .eq('duration_ms', 0)
      .is('error_code', null)     // no pisar denials previos ni killed-already
      .select('id, depth, action_type_id, created_at');

    if (upErr) {
      return NextResponse.json({ error: upErr.message }, { status: 500 });
    }

    const killedRows = updated ?? [];

    // ── 3. Drenar jobs pendientes en CHAIN_DISPATCH ────────────────
    //    Best-effort — recorremos 'waiting' + 'delayed' y removemos
    //    los que apunten al rootId via payload.chainContext.rootExecutionId.
    let jobsRemoved = 0;
    let jobsScanned = 0;
    try {
      const queue = getChainDispatchQueue();
      const [waiting, delayed] = await Promise.all([
        queue.getJobs(['waiting', 'paused'], 0, 1000, true),
        queue.getJobs(['delayed'],           0, 1000, true),
      ]);
      const allPending = [...waiting, ...delayed];
      jobsScanned = allPending.length;
      for (const job of allPending) {
        const root = (job.data as any)?.chainContext?.rootExecutionId;
        if (root === rootId) {
          try {
            await job.remove();
            jobsRemoved += 1;
          } catch {
            // race — worker already picked up job. OK.
          }
        }
      }
    } catch (err: any) {
      console.warn('[chains/kill] dispatch queue drain failed:', err?.message);
    }

    return NextResponse.json({
      rootExecutionId: rootId,
      killed: {
        executionsMarkedKilled: killedRows.length,
        dispatchJobsScanned:    jobsScanned,
        dispatchJobsRemoved:    jobsRemoved,
      },
      durationMs: Date.now() - t0,
      warning: 'Ontology writes already committed are NOT rolled back. Use historical replay if needed.',
    });
  } catch (err: any) {
    console.error('[chains/kill] POST error:', err);
    return NextResponse.json(
      { error: 'internal_error', message: err?.message || 'Internal error' },
      { status: 500 },
    );
  }
}
