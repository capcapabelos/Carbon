// lib/branches/api-error.ts
//
// Map BranchError.code → HTTP status + canonical body so every
// /api/notebooks/:id/branches/* route handles errors uniformly:
//
//   try { ... } catch (err) { return branchErrorResponse(err); }

import { NextResponse } from 'next/server';

import { BranchError } from './errors';
import type { BranchErrorCode } from './types';

const STATUS_BY_CODE: Record<BranchErrorCode, number> = {
  // Resource not found
  BRANCH_NOT_FOUND:            404,
  NOTEBOOK_NOT_FOUND:          404,
  PR_NOT_FOUND:                404,
  PARENT_BRANCH_NOT_FOUND:     404,

  // Validation
  BRANCH_NAME_INVALID:         400,
  BRANCH_NAME_TAKEN:           409,
  INVALID_INPUT:               400,

  // State / authz
  BRANCH_PROTECTED:            403,
  BRANCH_NOT_ACTIVE:           409,
  BRANCH_HAS_OPEN_PRS:         409,
  BRANCH_HAS_ACTIVE_NOTEBOOKS: 409,
  WORKSPACE_MISMATCH:          403,
  PR_NOT_OPEN:                 409,
  PR_ALREADY_MERGED:           409,

  // Server
  INTERNAL_ERROR:              500,
  HUB_UNREACHABLE:             502,
};

export function statusForBranchCode(code: BranchErrorCode): number {
  return STATUS_BY_CODE[code] ?? 500;
}

export function branchErrorResponse(err: unknown): NextResponse {
  if (err instanceof BranchError) {
    const body: Record<string, unknown> = {
      error: err.code,
      message: err.message,
    };
    if (err.details) body.details = err.details;
    return NextResponse.json(body, { status: statusForBranchCode(err.code) });
  }
  // Defensive fallback — never let a non-BranchError leak details.
  // eslint-disable-next-line no-console
  console.error('[branches] non-BranchError surfaced to API layer:', err);
  const message = err instanceof Error ? err.message : 'unknown';
  return NextResponse.json(
    { error: 'INTERNAL_ERROR', message },
    { status: 500 },
  );
}
