// ═══════════════════════════════════════════════════════════════════
// lib/chains/chain-context.ts
//
// Fase 6.3 — Helpers para propagación de chain context.
//
// ChainContext cruza boundaries via BullMQ payload como plain params
// (JSON-serializable). Helpers aquí:
//   · extractChainContext(request)      — lee __upstream/__root/__depth
//                                         del request.parameters del wrapper.
//   · buildChildChainContext(seed)      — compone el context del hijo
//                                         a partir de la fila upstream.
//   · fetchChainSeed(upstreamId)        — SELECT mínimo para obtener
//                                         root + depth del upstream.
//   · mergeChainContextIntoParams(params, ctx) — inyecta al enqueue.
//
// Convención de naming
// ────────────────────
// Los params "internos" del wrapper usan prefijo `__` para evitar
// colisión con params reales del servicio. Consistente con Fase 0+
// (`__obsContext`, `__idempotencyUserKey`, etc.).
// ═══════════════════════════════════════════════════════════════════

import { supabaseAdmin } from '@/lib/db/client';
import { logger as pino } from '@/lib/logger';
import type { ChainContext, ChainSeed } from './types';

const ctxLogger = pino.child({ component: 'chains-context' });

// ── Param keys reservados ───────────────────────────────────────────

export const CHAIN_PARAM_UPSTREAM    = '__upstreamExecutionId';
export const CHAIN_PARAM_ROOT        = '__rootExecutionId';
export const CHAIN_PARAM_ROOT_TRACE  = '__rootTraceId';
export const CHAIN_PARAM_DEPTH       = '__chainDepth';

// ────────────────────────────────────────────────────────────────────
// EXTRACT
// ────────────────────────────────────────────────────────────────────

/**
 * Lee chain context de `request.parameters`. Retorna null si esta
 * ejecución es un root (no viene de una chain upstream).
 */
export function extractChainContext(
  parameters: Record<string, any> | undefined,
): ChainContext | null {
  if (!parameters) return null;

  const upstream = parameters[CHAIN_PARAM_UPSTREAM];
  if (typeof upstream !== 'string' || upstream.length === 0) return null;

  const root      = parameters[CHAIN_PARAM_ROOT];
  const rootTrace = parameters[CHAIN_PARAM_ROOT_TRACE];
  const depth     = parameters[CHAIN_PARAM_DEPTH];

  return {
    upstreamExecutionId: upstream,
    rootExecutionId:     typeof root      === 'string' ? root      : upstream,
    rootTraceId:         typeof rootTrace === 'string' ? rootTrace : '',
    depth:               typeof depth     === 'number' && Number.isFinite(depth) ? depth : 1,
  };
}

// ────────────────────────────────────────────────────────────────────
// BUILD CHILD CONTEXT
// ────────────────────────────────────────────────────────────────────

/**
 * A partir del seed del upstream, compone el context del hijo:
 *   · upstreamExecutionId = parent.id
 *   · rootExecutionId     = parent.rootExecutionId (preservado)
 *   · rootTraceId         = parent.rootTraceId    (preservado)
 *   · depth               = parent.depth + 1
 */
export function buildChildChainContext(seed: ChainSeed): ChainContext {
  return {
    upstreamExecutionId: seed.id,
    rootExecutionId:     seed.rootExecutionId,
    rootTraceId:         seed.rootTraceId ?? '',
    depth:               seed.depth + 1,
  };
}

// ────────────────────────────────────────────────────────────────────
// FETCH SEED
// ────────────────────────────────────────────────────────────────────

/**
 * SELECT mínimo de la fila upstream para construir el child context.
 * Retorna null si el row no existe (edge case: FK soft-deleted).
 */
export async function fetchChainSeed(
  upstreamExecutionId: string,
): Promise<ChainSeed | null> {
  if (!upstreamExecutionId) return null;

  try {
    const { data, error } = await supabaseAdmin
      .from('action_type_executions')
      .select('id, action_type_id, workspace_id, root_execution_id, root_trace_id, depth')
      .eq('id', upstreamExecutionId)
      .maybeSingle();

    if (error) {
      ctxLogger.warn(
        { err: error.message, upstreamExecutionId },
        'chain-context: fetchChainSeed failed',
      );
      return null;
    }
    if (!data) return null;

    return {
      id:              data.id as string,
      actionTypeId:    (data as any).action_type_id as string,
      workspaceId:     (data as any).workspace_id   as string,
      rootExecutionId: (data as any).root_execution_id as string,
      rootTraceId:     (data as any).root_trace_id ?? null,
      depth:           Number((data as any).depth ?? 0),
    };
  } catch (err: any) {
    ctxLogger.warn({ err: err?.message }, 'chain-context: fetchChainSeed threw');
    return null;
  }
}

// ────────────────────────────────────────────────────────────────────
// MERGE INTO PARAMS
// ────────────────────────────────────────────────────────────────────

/**
 * Inyecta el ChainContext en el objeto params que se enviará al
 * wrapper (BullMQ payload). Mutación controlada + shallow clone.
 */
export function mergeChainContextIntoParams(
  params: Record<string, any>,
  ctx:    ChainContext,
): Record<string, any> {
  return {
    ...params,
    [CHAIN_PARAM_UPSTREAM]:   ctx.upstreamExecutionId,
    [CHAIN_PARAM_ROOT]:       ctx.rootExecutionId,
    [CHAIN_PARAM_ROOT_TRACE]: ctx.rootTraceId,
    [CHAIN_PARAM_DEPTH]:      ctx.depth,
  };
}
