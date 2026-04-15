// services/kuzu-service/src/http/validate.ts
// ═══════════════════════════════════════════════════════════════════
// Tiny defensive validators. We intentionally avoid pulling in zod
// (extra dep, extra startup cost) — the wire shapes are small and
// stable, and a bad payload should fail loud at the boundary.
// ═══════════════════════════════════════════════════════════════════

import { badRequest } from './errors';
import type { HydrationScope } from '../types';

export function asObject(v: unknown, name: string): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) {
    throw badRequest(`${name} must be an object`);
  }
  return v as Record<string, unknown>;
}

export function asString(v: unknown, name: string, maxLen = 100_000): string {
  if (typeof v !== 'string' || v.trim() === '') {
    throw badRequest(`${name} must be a non-empty string`);
  }
  if (v.length > maxLen) {
    throw badRequest(`${name} exceeds max length of ${maxLen}`);
  }
  return v;
}

/** Defensive validation of a HydrationScope payload. Shape mirrors
 *  lib/graphs/query-types.ts on the Vercel side. */
export function asHydrationScope(v: unknown): HydrationScope {
  const obj = asObject(v, 'scope');
  if (!Array.isArray(obj.nodeScopes)) throw badRequest('scope.nodeScopes must be an array');
  if (!Array.isArray(obj.edgeScopes)) throw badRequest('scope.edgeScopes must be an array');

  const nodeScopes = obj.nodeScopes.map((n, i) => {
    const ns = asObject(n, `scope.nodeScopes[${i}]`);
    return {
      label: asString(ns.label, `scope.nodeScopes[${i}].label`, 256),
      datasetId: asString(ns.datasetId, `scope.nodeScopes[${i}].datasetId`, 64),
      idColumns: Array.isArray(ns.idColumns) ? (ns.idColumns as string[]) : [],
      properties: Array.isArray(ns.properties) ? (ns.properties as HydrationScope['nodeScopes'][number]['properties']) : [],
      filter: ns.filter
        ? {
            column: asString((ns.filter as Record<string, unknown>).column, `scope.nodeScopes[${i}].filter.column`, 256),
            value: String((ns.filter as Record<string, unknown>).value ?? ''),
          }
        : undefined,
    };
  });

  const edgeScopes = obj.edgeScopes.map((e, i) => {
    const es = asObject(e, `scope.edgeScopes[${i}]`);
    return {
      label: asString(es.label, `scope.edgeScopes[${i}].label`, 256),
      sourceLabel: asString(es.sourceLabel, `scope.edgeScopes[${i}].sourceLabel`, 256),
      targetLabel: asString(es.targetLabel, `scope.edgeScopes[${i}].targetLabel`, 256),
      datasetId: typeof es.datasetId === 'string' ? es.datasetId : null,
      fromColumn: typeof es.fromColumn === 'string' ? es.fromColumn : null,
      toColumn: typeof es.toColumn === 'string' ? es.toColumn : null,
    };
  });

  return { nodeScopes, edgeScopes };
}
