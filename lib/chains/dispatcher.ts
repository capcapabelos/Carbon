// ═══════════════════════════════════════════════════════════════════
// lib/chains/dispatcher.ts
//
// Fase 6.5 — Matching engine del dispatcher.
//
// Responsabilidad
// ───────────────
// Dado un `OntologyEvent`, resolver qué triggers del workspace deben
// dispararse. Pure-ish function: DB query (read-only) + JSONata eval.
// NO escribe, NO enqueuea — eso es responsabilidad del worker.
//
// Flujo de matching
// ─────────────────
// 1. Query triggers activos del workspace con trigger_event = event.eventType
//    (usa índice parcial `idx_action_types_triggers_by_event` de Fase 6.2).
// 2. Por cada candidate:
//    a. Filter hard: objectTypeId (null = wildcard)
//    b. Filter soft: conditions[] JSONata — todas truthy.
//    c. Resolve paramMapping via JSONata per-key.
//    d. Si status='valid' y no fue filtrado → DispatcherMatch.
// 3. Retorna lista + counts de filtered/failed.
//
// Zero-throw. Errores de eval se contabilizan + loggean, nunca crashean.
// ═══════════════════════════════════════════════════════════════════

import { supabaseAdmin } from '@/lib/db/client';
import { logger as pino } from '@/lib/logger';
import { compile, evaluate } from '@/lib/transformations';
import { isEnabled } from '@/lib/config/feature-flags';
import type { OntologyEvent, DispatcherMatch } from './types';

const dispLogger = pino.child({ component: 'chains-dispatcher' });

// ── Trigger row shape ──────────────────────────────────────────────

interface TriggerRow {
  id:              string;
  trigger_config:  {
    event:  string;
    filter?: { objectTypeId?: string | null; conditions?: string[] };
    target: { actionTypeId: string; paramMapping?: Record<string, string> };
    options?: { maxFanoutPerEvent?: number; dedupeWindowMs?: number };
  };
}

export interface MatchResult {
  matches:       DispatcherMatch[];
  candidates:    number;    // triggers activos para el event type
  filteredOut:   number;    // descartados por objectTypeId o conditions falsy
  evalErrors:    number;    // eval crashed/timeout → skipped (fail-closed)
}

// ────────────────────────────────────────────────────────────────────
// PUBLIC API
// ────────────────────────────────────────────────────────────────────

/**
 * Matchea un evento contra triggers activos del workspace + resuelve
 * paramMapping. NO valida loop-guard ni enqueue — eso es work del
 * dispatcher worker.
 */
export async function matchEvent(event: OntologyEvent): Promise<MatchResult> {
  const result: MatchResult = {
    matches: [], candidates: 0, filteredOut: 0, evalErrors: 0,
  };

  // Fase 7.1 — kill-switch: si triggers están disabled, no queremos ni
  // pagar la query. El dispatcher ack'ará igualmente los events (ver
  // chain-dispatcher-worker).
  if (!(await isEnabled('triggers_enabled'))) {
    return result;
  }

  // ── 1. Query triggers activos por event type ────────────────────
  const { data, error } = await supabaseAdmin
    .from('action_types')
    .select('id, trigger_config')
    .eq('workspace_id', event.workspaceId)
    .eq('kind', 'trigger')
    .eq('status', 'active')
    .eq('trigger_event', event.eventType);

  if (error) {
    dispLogger.error(
      { err: error.message, workspaceId: event.workspaceId, eventType: event.eventType },
      'dispatcher: trigger query failed',
    );
    return result;
  }

  const triggers = (data ?? []) as unknown as TriggerRow[];
  result.candidates = triggers.length;
  if (triggers.length === 0) return result;

  // ── 2. Build context for JSONata eval ───────────────────────────
  const triggerContext = buildTriggerContext(event);

  // ── 3. Per trigger: filter + eval + resolve params ──────────────
  for (const trigger of triggers) {
    const cfg    = trigger.trigger_config ?? {} as TriggerRow['trigger_config'];
    const filter = cfg.filter ?? {};
    const target = cfg.target;
    if (!target?.actionTypeId) {
      // Config inválida — skip silencioso (pre-guard por el validator en save).
      result.evalErrors += 1;
      continue;
    }

    // 3.a. objectTypeId hard filter.
    if (filter.objectTypeId && event.objectTypeId !== filter.objectTypeId) {
      result.filteredOut += 1;
      continue;
    }

    // 3.b. conditions[] soft filter — todas truthy.
    const conditions = Array.isArray(filter.conditions) ? filter.conditions : [];
    const condOutcome = await evaluateConditions(conditions, triggerContext);
    if (condOutcome.status === 'error') {
      result.evalErrors += 1;
      continue;
    }
    if (!condOutcome.allPassed) {
      result.filteredOut += 1;
      continue;
    }

    // 3.c. paramMapping resolution (JSONata per-key).
    const paramMapping = target.paramMapping ?? {};
    const resolvedOutcome = await resolveParamMapping(paramMapping, triggerContext);
    if (resolvedOutcome.status === 'error') {
      result.evalErrors += 1;
      continue;
    }

    // 3.d. match válido.
    result.matches.push({
      triggerId:         trigger.id,
      targetActionTypeId: target.actionTypeId,
      resolvedParams:    resolvedOutcome.params,
      conditionsPassed:  condOutcome.passed,
      conditionsTotal:   conditions.length,
    });
  }

  return result;
}

// ────────────────────────────────────────────────────────────────────
// HELPERS
// ────────────────────────────────────────────────────────────────────

/**
 * Context que ve el trigger author en JSONata:
 *   item, event, objectTypeId, objectId, primaryKey,
 *   user, workspace, now, upstream.
 * Frozen — el eval no puede mutar.
 */
function buildTriggerContext(event: OntologyEvent): Record<string, any> {
  return Object.freeze({
    event:         event.eventType,
    item:          event.properties ?? {},
    objectTypeId:  event.objectTypeId,
    objectId:      event.objectId,
    primaryKey:    event.primaryKey,
    user:          event.executedBy
      ? Object.freeze({ id: event.executedBy, role: null, email: null })
      : null,
    workspace:     Object.freeze({ id: event.workspaceId }),
    now:           event.emittedAt,
    upstream: Object.freeze({
      actionTypeId:    event.actionTypeId,
      executionId:     event.upstreamExecutionId,
      rootExecutionId: event.rootExecutionId,
      rootTraceId:     event.rootTraceId,
      depth:           event.depth,
    }),
  });
}

interface ConditionsOutcome {
  status:    'ok' | 'error';
  allPassed: boolean;
  passed:    number;      // cuantas truthy
  reason?:   string;
}

async function evaluateConditions(
  expressions: string[],
  context:     Record<string, any>,
): Promise<ConditionsOutcome> {
  if (expressions.length === 0) return { status: 'ok', allPassed: true, passed: 0 };

  let passed = 0;
  for (const expr of expressions) {
    const compiled = compile({ expression: expr, scope: 'condition' });
    if (compiled.status === 'broken' || !compiled._compiled) {
      dispLogger.warn(
        { expr, error: compiled.error },
        'dispatcher: condition compile failed — fail-closed',
      );
      return { status: 'error', allPassed: false, passed, reason: compiled.error };
    }
    const outcome = await evaluate({ compiled: compiled._compiled, context });
    if (outcome.status !== 'success') {
      dispLogger.warn(
        { expr, status: outcome.status, error: outcome.error },
        'dispatcher: condition eval non-success — fail-closed',
      );
      return { status: 'error', allPassed: false, passed, reason: outcome.error };
    }
    if (!truthy(outcome.value)) {
      return { status: 'ok', allPassed: false, passed };
    }
    passed += 1;
  }
  return { status: 'ok', allPassed: true, passed };
}

interface ParamMappingOutcome {
  status: 'ok' | 'error';
  params: Record<string, any>;
  reason?: string;
}

async function resolveParamMapping(
  mapping: Record<string, string>,
  context: Record<string, any>,
): Promise<ParamMappingOutcome> {
  const params: Record<string, any> = {};
  const entries = Object.entries(mapping);
  if (entries.length === 0) return { status: 'ok', params };

  for (const [key, expr] of entries) {
    if (typeof expr !== 'string' || !expr.trim()) continue;
    const compiled = compile({ expression: expr, scope: 'input' });
    if (compiled.status === 'broken' || !compiled._compiled) {
      dispLogger.warn(
        { key, expr, error: compiled.error },
        'dispatcher: paramMapping compile failed — skipping match',
      );
      return { status: 'error', params, reason: compiled.error };
    }
    const outcome = await evaluate({ compiled: compiled._compiled, context });
    if (outcome.status !== 'success') {
      dispLogger.warn(
        { key, expr, status: outcome.status, error: outcome.error },
        'dispatcher: paramMapping eval non-success — skipping match',
      );
      return { status: 'error', params, reason: outcome.error };
    }
    params[key] = outcome.value;
  }
  return { status: 'ok', params };
}

function truthy(v: unknown): boolean {
  if (v === null || v === undefined || v === false) return false;
  if (typeof v === 'number') return v !== 0 && !Number.isNaN(v);
  if (typeof v === 'string') return v.length > 0;
  if (Array.isArray(v))      return v.length > 0;
  return true;
}
