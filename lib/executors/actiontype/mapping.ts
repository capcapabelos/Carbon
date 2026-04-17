// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/mapping.ts
//
// Pure transforms — given a LoadedActionType and a runtime context,
// produce the parameters to send to the service executor (input)
// and unpack the service response into OT-shaped items (output).
//
// NO side effects.  NO I/O.  Fully testable in isolation.
// ═══════════════════════════════════════════════════════════════════

import type {
  ActionTypeContext,
  LoadedActionType,
  MappingRowRuntime,
  ResolvedInputParams,
  ResolvedOutputItem,
} from './types';

// ============================================================================
// INPUT MAPPING — OT upstream item + mapping rows → service parameters
// ============================================================================

/**
 * Resolve the parameters for the underlying service executor.
 *
 * Merge strategy:
 *   1. Start with whatever the user configured on the canvas node's form
 *      (rawParams — tableId, schema, filters, limit, ...).
 *   2. Overlay values resolved from input mapping rows.
 *
 * Mapping row wins on conflict: the action type's intent overrides any
 * stale raw value the user might have typed into the form.
 */
export function applyInputMapping(
  loaded: LoadedActionType,
  rawParams: Record<string, any>,
  ctx: ActionTypeContext,
): ResolvedInputParams {
  const params: Record<string, any> = { ...rawParams };
  const unresolved: string[] = [];

  const inputRows: MappingRowRuntime[] = (loaded.config.mapping.rows || [])
    .filter(r => r.field.direction === 'input' || r.field.direction === 'bidirectional');

  for (const row of inputRows) {
    const resolved = resolveInputValue(row, ctx);
    if (resolved === undefined) {
      unresolved.push(row.field.key);
      continue;
    }
    params[row.field.key] = resolved;
  }

  return { params, unresolved };
}

function resolveInputValue(row: MappingRowRuntime, ctx: ActionTypeContext): any {
  const m = row.mapping;
  switch (m.strategy) {
    case 'unmapped':
      return undefined;

    case 'direct': {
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
      const item = ctx.upstreamItem;
      if (!item) return undefined;
      const raw = lookupDotPath(item, m.propertyColumn);
      return applyTransform(raw, m.transform);
    }

    case 'computed':
      // Computed expressions are out of scope for the first pass.
      // We surface the expression literal so it's visible in reports.
      return `ƒ(${m.expression})`;
  }
}

// ============================================================================
// OUTPUT MAPPING — service response → OT-shaped items
// ============================================================================

/**
 * Unpack a service response into zero-or-more OT-shaped items.
 *
 * The response can be a single object or an array.  Each item is
 * processed independently — per-item errors are isolated upstream
 * by the caller (ot-sync).
 */
export function applyOutputMapping(
  loaded: LoadedActionType,
  response: any,
): ResolvedOutputItem[] {
  const rows: MappingRowRuntime[] = (loaded.config.mapping.rows || [])
    .filter(r => r.field.direction === 'output' || r.field.direction === 'bidirectional');

  if (rows.length === 0) return [];

  const items = normalizeResponseToArray(response);
  const pkCol = loaded.ot?.primaryKeyColumn ?? null;
  const knownCols = new Set(loaded.ot?.properties.map(p => p.columnName) ?? []);

  return items.map((raw): ResolvedOutputItem => {
    const properties: Record<string, any> = {};
    let identity: { column: string; value: any } | null = null;

    for (const row of rows) {
      const m = row.mapping;
      if (m.strategy !== 'direct' && m.strategy !== 'transformed') continue;

      // Skip mappings pointing to columns that were removed from the OT.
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
    }

    return { properties, identity, raw };
  });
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
      // Just pass through — Postgres accepts ISO-8601 strings directly.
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
    // Common wrappers: { data: [...] }, { items: [...] }, { records: [...] }
    if (Array.isArray(response.data))    return response.data;
    if (Array.isArray(response.items))   return response.items;
    if (Array.isArray(response.records)) return response.records;
    return [response];
  }
  return [];
}
