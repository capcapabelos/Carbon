// lib/ml/api-error.ts
//
// Map MLError.code → HTTP status + canonical body so every
// /api/sdk/v1/ml/* and /api/ml/* route handles errors uniformly:
//
//   try { ... } catch (err) { return mlErrorResponse(err); }
//
// Mirrors lib/branches/api-error.ts. The Python SDK's
// _ml/errors.py::raise_from_response reads the `error` field from
// the body to instantiate the correct Python exception class.

import { NextResponse } from 'next/server';

import { MLError } from './errors';
import type { MLErrorCode } from './types';

const STATUS_BY_CODE: Record<MLErrorCode, number> = {
  // Resource not found
  MODEL_NOT_FOUND:            404,
  VERSION_NOT_FOUND:          404,
  RUN_NOT_FOUND:              404,
  EXPERIMENT_NOT_FOUND:       404,
  DATASET_NOT_FOUND:          404,
  BRANCH_NOT_FOUND:           404,

  // Validation — caller-side input errors
  MODEL_NAME_INVALID:         400,
  INVALID_INPUT:              400,

  // Conflict — uniqueness / state violation
  MODEL_NAME_TAKEN:           409,
  MODEL_NOT_ACTIVE:           409,
  VERSION_NOT_PUBLISHED:      409,
  VERSION_HAS_ALIASES:        409,

  // Auth / tenancy
  WORKSPACE_MISMATCH:         403,

  // Artifact-specific
  ARTIFACT_TOO_LARGE:         413,
  ARTIFACT_CHECKSUM_MISMATCH: 422,
  ARTIFACT_UPLOAD_FAILED:     502,

  // Server
  INTERNAL_ERROR:             500,
};

export function statusForMLCode(code: MLErrorCode): number {
  return STATUS_BY_CODE[code] ?? 500;
}

export function mlErrorResponse(err: unknown): NextResponse {
  if (err instanceof MLError) {
    const body: Record<string, unknown> = {
      error: err.code,
      message: err.message,
    };
    if (err.details) body.details = err.details;
    return NextResponse.json(body, { status: statusForMLCode(err.code) });
  }
  // Defensive fallback — never let a non-MLError leak details.
  // eslint-disable-next-line no-console
  console.error('[ml] non-MLError surfaced to API layer:', err);
  const message = err instanceof Error ? err.message : 'unknown';
  return NextResponse.json(
    { error: 'INTERNAL_ERROR', message },
    { status: 500 },
  );
}
