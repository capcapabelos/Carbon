// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/mapping-resolver.ts
//
// Shared resolver for the ontological mapping shape produced by the
// wizard's Mapping step (CreateObjectMapping, ModifyObjectMapping,
// LinkBackingMapping). All three persist a row's value strategy in
// the same `ModifyMapping` discriminated union — extracting the
// resolution into a single helper keeps link-handler and
// object-handler from duplicating the dispatch.
//
// The matching client-side type is `ModifyMapping` in
// components/.../mapping/types.ts. We mirror it here as `RowMapping`
// because the executor lives below the React layer and shouldn't
// import from `components/`.
// ═══════════════════════════════════════════════════════════════════

import type { ExecuteRequest } from '../types';

// ── Types ──────────────────────────────────────────────────────────

export type RowMappingKind =
  | 'parameter'
  | 'static'
  | 'unique_id'
  | 'current_user'
  | 'property_ref';

export interface RowMapping {
  kind: RowMappingKind;
  parameterName?: string;
  /** When the parameter is backed by a specific source column. Falsy → look up by parameterName. */
  parameterSourceColumn?: string;
  staticValue?: string;
  refPropertyColumn?: string;
  /** Authoring-time identifier (1, 2, 3, ...). Runtime generates a fresh UUID instead. */
  uniqueIdNumber?: number;
}

// ── Public API ─────────────────────────────────────────────────────

/**
 * Resolve a single mapped value at execution time.
 *
 * Returns `undefined` for unresolved values so callers can decide
 * whether to skip the property (modify patches) or fail (required
 * inputs). Never returns `null` from a `parameter` lookup that hit a
 * present-but-null parameter — that's a legitimate "explicit null".
 */
export function resolveMapping(
  mapping: RowMapping | undefined,
  request: ExecuteRequest,
  userId: string,
): any {
  if (!mapping) return undefined;

  switch (mapping.kind) {
    case 'parameter': {
      const key = mapping.parameterSourceColumn ?? mapping.parameterName;
      if (!key) return undefined;
      const params = request.parameters ?? {};
      return params[key];
    }
    case 'static':
      return mapping.staticValue ?? null;
    case 'unique_id':
      // Runtime-generated UUID — the wizard's `uniqueIdNumber` was
      // only an authoring-time identifier, not the value to write.
      return cryptoRandomUuid();
    case 'current_user':
      return userId;
    case 'property_ref':
      // Not surfaced in the wizard yet. Skip silently so rows that
      // slipped through don't break execution.
      return undefined;
    default:
      return undefined;
  }
}

// ── Helpers ────────────────────────────────────────────────────────

export function cryptoRandomUuid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return (crypto as any).randomUUID();
  }
  // RFC 4122 v4 fallback (only hit in non-modern runtimes).
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}
