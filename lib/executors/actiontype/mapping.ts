// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/mapping.ts
//
// Pure-ish transforms — given a LoadedActionType and a runtime context,
// produce the parameters to send to the service executor (input)
// and unpack the service response into OT-shaped items (output).
//
// Fase 5.5 — `computed` strategy ahora evalúa REAL contra el engine
// JSONata sandboxed. Las funciones son async. Optionally aceptan un
// `ExpressionCollector` para trazar cada eval hacia expression_trace.
// ═══════════════════════════════════════════════════════════════════

import type {
  ActionTypeContext,
  Contract,
  LoadedActionType,
  MappingRowRuntime,
  ResolvedInputParams,
  ResolvedOutputItem,
} from './types';
import {
  compile,
  evaluate,
  buildInputContext,
  buildOutputContext,
} from '@/lib/transformations';
import { contractBehavior } from './contract';
import type { ExpressionCollector } from './expression-collector';

// ============================================================================
// INPUT MAPPING — OT upstream item + mapping rows → service parameters
// ============================================================================

export interface InputMappingOpts {
  /** Collector de traces (Fase 5.5). Si no se pasa, no se traza. */
  collector?: ExpressionCollector;
}

/**
 * Resuelve los parámetros hacia el service executor.
 *
 * Async en Fase 5.5 — las expressions `computed` corren contra el
 * engine JSONata sandboxed con timeout de 100ms por eval.
 *
 * Fase 8.3 — contract-aware:
 *   · contract='stepped'     → expone `$step.<nodeId>.output.<field>`
 *   · contract='ontological' → expone `$upstream.<field>` (legacy)
 * Las strategies `direct`/`transformed` presuponen upstream OT y se
 * skipean silenciosamente en contratos stepped.
 *
 * Fase 8.7 — `governed` short-circuit: el wrapper no transforma. Los
 * params vienen del node instance del canvas; pasan tal cual en
 * rawParams. Cualquier `mapping.rows` accidental se ignora — el
 * behavior matrix es la autoridad.
 */
export async function applyInputMapping(
  loaded: LoadedActionType,
  rawParams: Record<string, any>,
  ctx: ActionTypeContext,
  opts: InputMappingOpts = {},
): Promise<ResolvedInputParams> {
  const behavior = contractBehavior(loaded.contract);

  // Short-circuit: contratos sin input mapping pasan rawParams directos.
  // Hoy aplica a `governed` (params del canvas node) y a contratos que
  // no requieran transformación del wrapper.
  if (!behavior.requiresInputMapping) {
    return { params: { ...rawParams }, unresolved: [] };
  }

  const params: Record<string, any> = { ...rawParams };
  const unresolved: string[] = [];

  const inputRows: MappingRowRuntime[] = (loaded.config.mapping?.rows || [])
    .filter(r => r.field.direction === 'input' || r.field.direction === 'bidirectional');

  const mappingSource = behavior.mappingSource;

  for (const row of inputRows) {
    const resolved = await resolveInputValue(row, ctx, mappingSource, opts.collector);
    if (resolved === undefined) {
      unresolved.push(row.field.key);
      continue;
    }
    params[row.field.key] = resolved;
  }

  return { params, unresolved };
}

async function resolveInputValue(
  row: MappingRowRuntime,
  ctx: ActionTypeContext,
  mappingSource: 'ontological' | 'stepped' | 'node',
  collector?: ExpressionCollector,
): Promise<any> {
  const m = row.mapping;
  switch (m.strategy) {
    case 'unmapped':
      return undefined;

    case 'direct': {
      // `direct` presupone upstream OT — solo aplica al namespace ontológico.
      if (mappingSource !== 'ontological') return undefined;
      const item = ctx.upstreamItem;
      if (!item) return undefined;
      return lookupDotPath(item, m.propertyColumn);
    }

    case 'static':
      return m.value;

    case 'contextual':
      if (m.source === 'current_user')      return ctx.userId;
      if (m.source === 'current_workspace') return ctx.workspaceId;
      if (m.source === 'current_date')      return new Date().toISOString();
      return undefined;

    case 'transformed': {
      // Idem `direct` — presupone upstream OT.
      if (mappingSource !== 'ontological') return undefined;
      const item = ctx.upstreamItem;
      if (!item) return undefined;
      const raw = lookupDotPath(item, m.propertyColumn);
      return applyTransform(raw, m.transform);
    }

    case 'computed': {
      // Fase 5.5 — eval REAL contra JSONata sandboxed.
      const expression = String(m.expression ?? '').trim();
      if (!expression) return undefined;

      const compiled = compile({ expression, scope: 'input' });
      if (compiled.status === 'broken' || !compiled._compiled) {
        collector?.record({
          rowId:        row.id,
          scope:        'input',
          expression,
          status:       'error',
          evaluationMs: 0,
          outputType:   'unknown',
          coerced:      false,
          error:        compiled.error ?? 'compile failed',
        });
        return undefined;
      }

      // Rotación del eje de mapping. El contract decide qué namespace se
      // expone al eval:
      //   ontological → upstream (legacy)
      //   stepped     → step (nodeId-indexed outputs previos)
      //   node        → defensive: no aplica (governed short-circuita arriba)
      if (mappingSource === 'node') return undefined;
      const context = mappingSource === 'stepped'
        ? buildInputContext({
            stepOutputs: ctx.stepOutputs ?? {},
            params:      {},
            user:        ctx.userId ? { id: ctx.userId } : undefined,
            workspace:   ctx.workspaceId ? { id: ctx.workspaceId } : undefined,
          })
        : buildInputContext({
            upstream:    ctx.upstreamItem ?? null,
            params:      {},
            user:        ctx.userId ? { id: ctx.userId } : undefined,
            workspace:   ctx.workspaceId ? { id: ctx.workspaceId } : undefined,
          });

      const result = await evaluate({
        compiled: compiled._compiled,
        context,
      });

      collector?.recordFromResult(row.id, 'input', expression, result);
      return result.status === 'success' ? result.value : undefined;
    }
  }
}

// ============================================================================
// OUTPUT MAPPING — service response → OT-shaped items
// ============================================================================

export interface OutputMappingOpts {
  collector?: ExpressionCollector;
  /** Context extras — userId + workspaceId + response original. */
  userId?:      string;
  workspaceId?: string;
  response?:    any;
}

/**
 * Desempaqueta la respuesta del servicio en zero-or-more items con
 * shape de la OT. Fase 5.5 — async para soportar computed expressions.
 */
export async function applyOutputMapping(
  loaded: LoadedActionType,
  response: any,
  opts: OutputMappingOpts = {},
): Promise<ResolvedOutputItem[]> {
  const rows: MappingRowRuntime[] = (loaded.config.mapping.rows || [])
    .filter(r => r.field.direction === 'output' || r.field.direction === 'bidirectional');

  if (rows.length === 0) return [];

  const items = normalizeResponseToArray(response);
  const pkCol = loaded.ot?.primaryKeyColumn ?? null;
  const knownCols = new Set(loaded.ot?.properties.map(p => p.columnName) ?? []);

  const results: ResolvedOutputItem[] = [];

  for (let idx = 0; idx < items.length; idx++) {
    const raw = items[idx];
    const properties: Record<string, any> = {};
    let identity: { column: string; value: any } | null = null;

    for (const row of rows) {
      const m = row.mapping;

      // Direct & transformed — síncronos, path lookup.
      if (m.strategy === 'direct' || m.strategy === 'transformed') {
        if (!knownCols.has(m.propertyColumn)) continue;

        const rawValue = lookupDotPath(raw, row.field.key);
        const value = m.strategy === 'transformed'
          ? applyTransform(rawValue, m.transform)
          : applyTransform(rawValue, row.field.transformHint || '');

        if (value === undefined) continue;
        properties[m.propertyColumn] = value;
        if (pkCol && m.propertyColumn === pkCol && value !== null && value !== '') {
          identity = { column: pkCol, value };
        }
        continue;
      }

      // Computed — async eval contra engine sandboxed.
      if (m.strategy === 'computed') {
        const expression = String(m.expression ?? '').trim();
        if (!expression) continue;

        const targetCol =
          typeof (m as any).propertyColumn === 'string' && (m as any).propertyColumn
            ? (m as any).propertyColumn as string
            : row.field.key;
        if (!knownCols.has(targetCol)) continue;

        const compiled = compile({ expression, scope: 'output' });
        if (compiled.status === 'broken' || !compiled._compiled) {
          opts.collector?.record({
            rowId:        row.id,
            scope:        'output',
            expression,
            status:       'error',
            evaluationMs: 0,
            outputType:   'unknown',
            coerced:      false,
            error:        compiled.error ?? 'compile failed',
          });
          continue;
        }

        const context = buildOutputContext({
          item:      raw,
          index:     idx,
          response:  opts.response ?? null,
          user:      opts.userId ? { id: opts.userId } : undefined,
          workspace: opts.workspaceId ? { id: opts.workspaceId } : undefined,
        });

        const result = await evaluate({ compiled: compiled._compiled, context });
        opts.collector?.recordFromResult(row.id, 'output', expression, result);

        if (result.status !== 'success' || result.value === undefined) continue;
        properties[targetCol] = result.value;
        if (pkCol && targetCol === pkCol && result.value !== null && result.value !== '') {
          identity = { column: pkCol, value: result.value };
        }
      }
    }

    results.push({ properties, identity, raw });
  }

  return results;
}

// ============================================================================
// HELPERS
// ============================================================================

/**
 * Lookup `a.b.c` style paths inside a plain object.
 * Returns undefined if any segment is missing.
 */
function lookupDotPath(obj: any, path: string): any {
  if (!obj || !path) return undefined;
  if (!path.includes('.')) return obj[path];
  let cur = obj;
  for (const part of path.split('.')) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[part];
  }
  return cur;
}

/**
 * Apply a named transform to a value.  Keep the list tiny and explicit
 * — no DSL, no expressions.  When a transform name is unknown, the
 * raw value flows through unchanged.
 */
function applyTransform(value: any, transformName: string): any {
  if (value == null || !transformName) return value;
  switch (transformName) {
    case 'iso8601_to_datetime':
      return typeof value === 'string' ? value : String(value);
    case 'to_string':
      return value == null ? value : String(value);
    case 'to_number': {
      const n = Number(value);
      return Number.isNaN(n) ? value : n;
    }
    case 'to_boolean':
      return value === true || value === 'true' || value === 1 || value === '1';
    case 'json_parse':
      try { return typeof value === 'string' ? JSON.parse(value) : value; }
      catch { return value; }
    case 'json_stringify':
      return typeof value === 'string' ? value : JSON.stringify(value);
    default:
      return value;
  }
}

function normalizeResponseToArray(response: any): any[] {
  if (response == null) return [];
  if (Array.isArray(response)) return response;
  if (typeof response === 'object') {
    if (Array.isArray(response.data))    return response.data;
    if (Array.isArray(response.items))   return response.items;
    if (Array.isArray(response.records)) return response.records;
    return [response];
  }
  return [];
}
