// lib/branches/errors.ts
//
// Tagged error hierarchy for the branches + PRs service layer.
// Mirrors the pattern in lib/notebooks/errors.ts so the API layer
// catches a typed code and the api-error mapper turns it into HTTP.
//
// The codes here also flow back to the UI as `error: <CODE>` in the
// response body — the BranchesView / PullRequestsView components
// match on these literal strings.

import type { BranchErrorCode } from './types';

export class BranchError extends Error {
  readonly code: BranchErrorCode;
  readonly cause: unknown;
  /** Optional structured detail surfaced as `details` in the
   *  response body. Used by 409s that carry actionable data
   *  (e.g. BRANCH_HAS_OPEN_PRS includes the PR numbers). */
  readonly details: Record<string, unknown> | null;

  constructor(
    code: BranchErrorCode,
    message: string,
    options: { cause?: unknown; details?: Record<string, unknown> } = {},
  ) {
    super(message);
    this.name = 'BranchError';
    this.code = code;
    this.cause = options.cause;
    this.details = options.details ?? null;
  }
}

// ─────────────────────────────────────────────────────────────────
// PostgREST → BranchError translator
// ─────────────────────────────────────────────────────────────────
//
// The RPCs in 20260655 raise typed errors via
// `RAISE EXCEPTION USING MESSAGE = '<CODE>: <detail>'`. PostgREST
// surfaces these in the `error.message` field of the supabase-js
// response. This helper picks the right BranchError subclass without
// each handler having to rewrite the same string-match dance.

const RPC_PREFIX_TO_CODE: Array<[string, BranchErrorCode]> = [
  ['BRANCH_NOT_FOUND',                'BRANCH_NOT_FOUND'],
  ['PARENT_BRANCH_NOT_FOUND',         'PARENT_BRANCH_NOT_FOUND'],
  ['BRANCH_NAME_TAKEN',               'BRANCH_NAME_TAKEN'],
  ['BRANCH_NAME_INVALID',             'BRANCH_NAME_INVALID'],
  ['BRANCH_PROTECTED',                'BRANCH_PROTECTED'],
  ['BRANCH_NOT_ACTIVE',               'BRANCH_NOT_ACTIVE'],
  ['BRANCH_HAS_OPEN_PRS',             'BRANCH_HAS_OPEN_PRS'],
  ['BRANCH_HAS_ACTIVE_NOTEBOOKS',     'BRANCH_HAS_ACTIVE_NOTEBOOKS'],
  ['WORKSPACE_MISMATCH',              'WORKSPACE_MISMATCH'],
  ['PR_NOT_FOUND',                    'PR_NOT_FOUND'],
  ['PR_NOT_OPEN',                     'PR_NOT_OPEN'],
  ['PR_ALREADY_MERGED',               'PR_ALREADY_MERGED'],
  ['INVALID_INPUT',                   'INVALID_INPUT'],
];

/** Translate a Supabase RPC error into a typed BranchError. */
export function translateRpcError(err: { message?: string | null } | null): BranchError {
  const msg = err?.message ?? 'RPC call failed';
  for (const [prefix, code] of RPC_PREFIX_TO_CODE) {
    if (msg.startsWith(prefix)) {
      // Strip the "CODE: " prefix from the displayed message — the
      // code itself is already in `error.code` and showing it twice
      // is noise.
      const detail = msg.slice(prefix.length).replace(/^:\s*/, '');
      return new BranchError(code, detail || msg, { cause: err });
    }
  }
  return new BranchError('INTERNAL_ERROR', msg, { cause: err });
}
