// ═══════════════════════════════════════════════════════════════════
// lib/chains/loop-guard.ts
//
// Fase 6.3 — Anti-runaway protection para execution chains.
//
// Dos checks independientes:
//   · checkDepth(depth)           — sync, O(1). Compara contra MAX_CHAIN_DEPTH.
//   · detectCycle(root, targetAT) — async, 1 query SQL cacheable.
//     Detecta si `targetAT` ya apareció en la descendencia del mismo
//     `root_execution_id`. Si sí → ciclo, block.
//
// Nunca throws — errores DB se clasifican como `internal_error` con
// `allowed: false` (fail-closed: ante duda, no dispares).
//
// Soft vs hard caps
// ─────────────────
// MAX_CHAIN_DEPTH=10 es el soft cap aplicado acá. El schema tiene hard
// cap 50 vía CHECK constraint (migración 20260527). Si alguien bypasea
// este guard, la DB lo bloquea al INSERT.
// ═══════════════════════════════════════════════════════════════════

import { supabaseAdmin } from '@/lib/db/client';
import { logger as pino } from '@/lib/logger';
import type { LoopGuardResult } from './types';

const guardLogger = pino.child({ component: 'chains-loop-guard' });

// ── Caps ────────────────────────────────────────────────────────────

/** Soft cap aplicado en app-layer. Env override: `CHAIN_MAX_DEPTH`. */
export const MAX_CHAIN_DEPTH = (() => {
  const raw = process.env.CHAIN_MAX_DEPTH;
  const n = raw ? Number(raw) : 10;
  return Number.isFinite(n) && n > 0 && n <= 50 ? n : 10;
})();

// ────────────────────────────────────────────────────────────────────
// DEPTH CHECK
// ────────────────────────────────────────────────────────────────────

/**
 * Verifica que la profundidad propuesta del child esté dentro del cap.
 * El caller pasa `depth` = upstream.depth + 1 (la que tendrá el hijo
 * si se dispara).
 */
export function checkDepth(depth: number): LoopGuardResult {
  if (!Number.isFinite(depth) || depth < 0) {
    return {
      allowed: false,
      reason:  'internal_error',
      depth,
      message: 'Invalid depth value',
    };
  }
  if (depth > MAX_CHAIN_DEPTH) {
    return {
      allowed:  false,
      reason:   'max_depth',
      depth,
      maxDepth: MAX_CHAIN_DEPTH,
      message:  `Chain depth ${depth} exceeds cap ${MAX_CHAIN_DEPTH}`,
    };
  }
  return { allowed: true, depth, maxDepth: MAX_CHAIN_DEPTH };
}

// ────────────────────────────────────────────────────────────────────
// CYCLE DETECTION
// ────────────────────────────────────────────────────────────────────

/**
 * Consulta si `targetActionTypeId` ya apareció en la cadena rooted en
 * `rootExecutionId`. Si sí → el trigger causaría un ciclo y se
 * bloquea.
 *
 * Query O(ancestors) gracias al índice parcial
 * `idx_action_type_executions_root_chain`.
 *
 * Fail-closed: si la query falla, retornamos `allowed:false` con
 * `internal_error` — mejor un disparo perdido que un loop infinito.
 */
export async function detectCycle(
  rootExecutionId:    string,
  targetActionTypeId: string,
): Promise<LoopGuardResult> {
  if (!rootExecutionId || !targetActionTypeId) {
    return {
      allowed: false,
      reason:  'internal_error',
      message: 'rootExecutionId or targetActionTypeId missing',
    };
  }

  try {
    // Query O(log n) via índice. Solo necesitamos saber si existe
    // al menos uno; limit 1 + select minimal columns.
    const { data, error } = await supabaseAdmin
      .from('action_type_executions')
      .select('id')
      .eq('root_execution_id', rootExecutionId)
      .eq('action_type_id',    targetActionTypeId)
      .limit(5);   // hasta 5 para diagnostics; 1 sería suficiente

    if (error) {
      guardLogger.error(
        { err: error.message, rootExecutionId, targetActionTypeId },
        'loop-guard: cycle detection query failed — failing closed',
      );
      return {
        allowed: false,
        reason:  'internal_error',
        message: `DB error: ${error.message}`,
      };
    }

    if (data && data.length > 0) {
      return {
        allowed:   false,
        reason:    'cycle_detected',
        cycleWith: data.map(r => r.id),
        message:   `action_type ${targetActionTypeId} already appears ${data.length}× in chain rooted at ${rootExecutionId}`,
      };
    }

    return { allowed: true };
  } catch (err: any) {
    guardLogger.error(
      { err: err?.message },
      'loop-guard: cycle detection threw — failing closed',
    );
    return {
      allowed: false,
      reason:  'internal_error',
      message: err?.message ?? 'unknown error',
    };
  }
}

// ────────────────────────────────────────────────────────────────────
// COMBINED GUARD
// ────────────────────────────────────────────────────────────────────

/**
 * Combina depth + cycle en una sola call — la que el dispatcher usa
 * por defecto. Corta temprano en depth (barato) antes de hitting DB.
 */
export async function runLoopGuard(input: {
  depth:              number;    // profundidad que tendrá el child (upstream.depth + 1)
  rootExecutionId:    string;
  targetActionTypeId: string;
}): Promise<LoopGuardResult> {
  const depthCheck = checkDepth(input.depth);
  if (!depthCheck.allowed) return depthCheck;

  return detectCycle(input.rootExecutionId, input.targetActionTypeId);
}
