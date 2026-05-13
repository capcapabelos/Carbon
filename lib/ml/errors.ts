// lib/ml/errors.ts
//
// Tagged error hierarchy for the ML SDK service layer.
// Mirrors the pattern in lib/branches/errors.ts so the API layer
// catches a typed code and the api-error mapper turns it into HTTP.
//
// The codes here also flow back to the Python SDK as `error: <CODE>`
// in the response body — the node.ml._ml.errors module matches on
// these literal strings to raise typed Python exceptions.

import type { MLErrorCode } from './types';

export class MLError extends Error {
  readonly code: MLErrorCode;
  readonly cause: unknown;
  /** Optional structured detail surfaced as `details` in the
   *  response body. Used by 409s that carry actionable data
   *  (e.g. VERSION_HAS_ALIASES includes the alias names). */
  readonly details: Record<string, unknown> | null;

  constructor(
    code: MLErrorCode,
    message: string,
    options: { cause?: unknown; details?: Record<string, unknown> } = {},
  ) {
    super(message);
    this.name = 'MLError';
    this.code = code;
    this.cause = options.cause;
    this.details = options.details ?? null;
  }
}

// ─────────────────────────────────────────────────────────────────
// PostgREST → MLError translator
// ─────────────────────────────────────────────────────────────────
//
// If/when RPCs are introduced (ml_register_version, ml_start_run,
// etc.), they would raise typed errors via
// `RAISE EXCEPTION USING MESSAGE = '<CODE>: <detail>'`. PostgREST
// surfaces these in the `error.message` field of the supabase-js
// response. This helper picks the right MLError code without each
// handler having to rewrite the same string-match dance.

const RPC_PREFIX_TO_CODE: Array<[string, MLErrorCode]> = [
  ['MODEL_NOT_FOUND',              'MODEL_NOT_FOUND'],
  ['MODEL_NOT_ACTIVE',             'MODEL_NOT_ACTIVE'],
  ['MODEL_NAME_INVALID',           'MODEL_NAME_INVALID'],
  ['MODEL_NAME_TAKEN',             'MODEL_NAME_TAKEN'],
  ['VERSION_NOT_FOUND',            'VERSION_NOT_FOUND'],
  ['VERSION_NOT_PUBLISHED',        'VERSION_NOT_PUBLISHED'],
  ['VERSION_HAS_ALIASES',          'VERSION_HAS_ALIASES'],
  ['RUN_NOT_FOUND',                'RUN_NOT_FOUND'],
  ['EXPERIMENT_NOT_FOUND',         'EXPERIMENT_NOT_FOUND'],
  ['DATASET_NOT_FOUND',            'DATASET_NOT_FOUND'],
  ['BRANCH_NOT_FOUND',             'BRANCH_NOT_FOUND'],
  ['INVALID_INPUT',                'INVALID_INPUT'],
];

/** Translate a Supabase RPC error into a typed MLError. */
export function translateRpcError(err: { message?: string | null } | null): MLError {
  const msg = err?.message ?? 'RPC call failed';
  for (const [prefix, code] of RPC_PREFIX_TO_CODE) {
    if (msg.startsWith(prefix)) {
      // Strip the "CODE: " prefix from the displayed message — the
      // code itself is already in `error.code` and showing it twice
      // is noise.
      const detail = msg.slice(prefix.length).replace(/^:\s*/, '');
      return new MLError(code, detail || msg, { cause: err });
    }
  }
  return new MLError('INTERNAL_ERROR', msg, { cause: err });
}
