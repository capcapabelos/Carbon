// ═══════════════════════════════════════════════════════════════════
// lib/chains/ontology-emitter.ts
//
// Fase 6.3 — High-level API para emitir eventos de mutación ontológica.
//
// Responsabilidad
// ───────────────
// Único call-site que el write path de ontología (ot-sync.ts + directo
// via API routes) invoca tras cada upsert/update/delete exitoso.
// Centraliza:
//   · Construcción del `OntologyEvent` con chain context opcional.
//   · Llamada a `event-bus.emitEvent` (best-effort, never-throws).
//   · Emisión del canonical phase `ontology.changed` si hay obsContext.
//
// Contract
// ────────
// emitOntologyChange(input) → Promise<{emitted, streamId?, error?}>
//   · Nunca throws.
//   · Si Redis está caído → {emitted:false}, write path continúa OK.
//   · Si obsContext ausente → skip logEvent, emit event igualmente.
// ═══════════════════════════════════════════════════════════════════

import { emitEvent, type EmitResult } from './event-bus';
import { logEvent } from '@/lib/observability';
import type { ExecutionContext } from '@/lib/observability';
import { logger as pino } from '@/lib/logger';
import { isEnabled } from '@/lib/config/feature-flags';
import type { OntologyEvent, OntologyEventType } from './types';

const emitterLogger = pino.child({ component: 'chains-ontology-emitter' });

// ────────────────────────────────────────────────────────────────────
// INPUT
// ────────────────────────────────────────────────────────────────────

export interface EmitOntologyChangeInput {
  eventType:       OntologyEventType;
  workspaceId:     string;
  objectTypeId:    string | null;
  objectId:        string | null;
  primaryKey:      string | null;
  changedColumns?: string[];
  /** Shape resultante (cap ~256KB). Si omitted, event carga sin properties. */
  properties?:     Record<string, any>;

  // ── Chain context opcional (null cuando es root / API directa) ──
  actionTypeId?:        string | null;
  /** Clerk userId que disparó la mutación — propagado a triggers downstream. */
  executedBy?:          string | null;
  upstreamExecutionId?: string | null;
  rootExecutionId?:     string | null;
  rootTraceId?:         string | null;
  /** Profundidad del upstream (0 si root). El child será depth+1. */
  depth?:               number;

  // ── Observabilidad opcional ─────────────────────────────────────
  /** Si se pasa, emite canonical phase `ontology.changed`. */
  obsContext?: ExecutionContext;
}

// ────────────────────────────────────────────────────────────────────
// PUBLIC API
// ────────────────────────────────────────────────────────────────────

/**
 * Publica un evento de mutación ontológica al Redis Stream del workspace.
 * Best-effort — nunca throws, nunca bloquea el write path.
 */
export async function emitOntologyChange(
  input: EmitOntologyChangeInput,
): Promise<EmitResult> {
  // Fase 7.1 — si el feature flag chains_enabled está OFF, no emitimos
  // al bus. El write path NO se interrumpe: retornamos {emitted:false}
  // como si Redis hubiera fallado (contract-compatible con callers).
  if (!(await isEnabled('chains_enabled'))) {
    return { emitted: false, error: 'chains_disabled' };
  }

  const event: OntologyEvent = {
    eventType:           input.eventType,
    workspaceId:         input.workspaceId,
    objectTypeId:        input.objectTypeId,
    objectId:            input.objectId,
    primaryKey:          input.primaryKey,
    changedColumns:      input.changedColumns,
    properties:          input.properties,
    actionTypeId:        input.actionTypeId        ?? null,
    executedBy:          input.executedBy          ?? null,
    upstreamExecutionId: input.upstreamExecutionId ?? null,
    rootExecutionId:     input.rootExecutionId     ?? null,
    rootTraceId:         input.rootTraceId         ?? null,
    depth:               typeof input.depth === 'number' ? input.depth : 0,
    emittedAt:           new Date().toISOString(),
  };

  const result = await emitEvent(event);

  // Observability — ontology.changed phase (info, no-critical).
  if (input.obsContext) {
    try {
      await logEvent(
        input.obsContext,
        'ontology.changed',
        'info',
        {
          eventType:           event.eventType,
          objectTypeId:        event.objectTypeId,
          objectId:            event.objectId,
          primaryKey:          event.primaryKey,
          changedColumnsCount: Array.isArray(event.changedColumns) ? event.changedColumns.length : 0,
          actionTypeId:        event.actionTypeId,
          depth:               event.depth,
          emitted:             result.emitted,
          streamId:            result.streamId,
        },
      );
    } catch (err: any) {
      emitterLogger.warn(
        { err: err?.message },
        'ontology-emitter: logEvent failed — swallowed',
      );
    }
  }

  return result;
}

// ────────────────────────────────────────────────────────────────────
// CONVENIENCE — bulk emit para múltiples rows
// ────────────────────────────────────────────────────────────────────

/**
 * Emite en secuencia (no Promise.all — para preservar orden + evitar
 * saturar el stream con bursts grandes). Uso típico: tras un bulk
 * upsert de N items, emitir un evento per item.
 *
 * Retorna el número de emits exitosos.
 */
export async function emitOntologyChanges(
  inputs: EmitOntologyChangeInput[],
): Promise<{ emitted: number; failed: number }> {
  let emitted = 0;
  let failed  = 0;
  for (const input of inputs) {
    const r = await emitOntologyChange(input);
    if (r.emitted) emitted += 1;
    else           failed  += 1;
  }
  return { emitted, failed };
}
