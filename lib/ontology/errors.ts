// lib/ontology/errors.ts
//
// Tagged error hierarchy for the SDK ↔ ontology service layer.
// Mirrors the pattern in lib/branches/errors.ts so the API layer
// catches a typed code and the api-error mapper turns it into HTTP.
//
// The codes here also flow back to the UI as `error: <CODE>` in the
// response body — the SDK / UI components match on these literal
// strings.

import type { OntologyErrorCode } from './types';

export class OntologyError extends Error {
  readonly code: OntologyErrorCode;
  readonly cause: unknown;
  /** Optional structured detail surfaced as `details` in the
   *  response body. Used by 409s that carry actionable data
   *  (e.g. CARDINALITY_VIOLATION includes the conflicting entity
   *   names). */
  readonly details: Record<string, unknown> | null;

  constructor(
    code: OntologyErrorCode,
    message: string,
    options: { cause?: unknown; details?: Record<string, unknown> } = {},
  ) {
    super(message);
    this.name = 'OntologyError';
    this.code = code;
    this.cause = options.cause;
    this.details = options.details ?? null;
  }
}

// ─────────────────────────────────────────────────────────────────
// PostgREST → OntologyError translator
// ─────────────────────────────────────────────────────────────────
//
// The RPCs in 20260701 raise typed errors via
// `RAISE EXCEPTION USING MESSAGE = '<CODE>: <detail>'`. PostgREST
// surfaces these in the `error.message` field of the supabase-js
// response. This helper picks the right OntologyError without each
// handler having to rewrite the same string-match dance.

const RPC_PREFIX_TO_CODE: Array<[string, OntologyErrorCode]> = [
  ['INVALID_INPUT',               'INVALID_INPUT'],
  ['OBJECT_TYPE_NOT_FOUND',       'OBJECT_TYPE_NOT_FOUND'],
  ['OBJECT_TYPE_NOT_ACTIVE',      'OBJECT_TYPE_NOT_ACTIVE'],
  ['LINK_TYPE_NOT_FOUND',         'LINK_TYPE_NOT_FOUND'],
  ['LINK_TYPE_NOT_ACTIVE',        'LINK_TYPE_NOT_ACTIVE'],
  ['OBJECT_NOT_FOUND',            'OBJECT_NOT_FOUND'],
  ['OBJECT_NOT_ACTIVE',           'OBJECT_NOT_ACTIVE'],
  ['LINK_NOT_FOUND',              'LINK_NOT_FOUND'],
  ['WORKSPACE_MISMATCH',          'WORKSPACE_MISMATCH'],
  ['CARDINALITY_VIOLATION',       'CARDINALITY_VIOLATION'],
];

/** Translate a Supabase RPC error into a typed OntologyError. */
export function translateRpcError(err: { message?: string | null } | null): OntologyError {
  const msg = err?.message ?? 'RPC call failed';
  for (const [prefix, code] of RPC_PREFIX_TO_CODE) {
    if (msg.startsWith(prefix)) {
      // Strip the "CODE: " prefix from the displayed message — the
      // code itself is already in `error.code` and showing it twice
      // is noise.
      const detail = msg.slice(prefix.length).replace(/^:\s*/, '');
      return new OntologyError(code, detail || msg, { cause: err });
    }
  }
  return new OntologyError('INTERNAL_ERROR', msg, { cause: err });
}
