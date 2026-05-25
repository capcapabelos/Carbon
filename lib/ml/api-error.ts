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
import { RegistryError } from './registry/errors';
import type { MLErrorCode } from './types';

const STATUS_BY_CODE: Record<MLErrorCode, number> = {
  // Resource not found
  MODEL_NOT_FOUND:            404,
  VERSION_NOT_FOUND:          404,
  ALIAS_NOT_FOUND:            404,
  RUN_NOT_FOUND:              404,
  EXPERIMENT_NOT_FOUND:       404,
  DATASET_NOT_FOUND:          404,
  BRANCH_NOT_FOUND:           404,
  ADAPTER_SOURCE_NOT_FOUND:   404,

  // Validation — caller-side input errors
  MODEL_NAME_INVALID:         400,
  INVALID_INPUT:              400,

  // Conflict — uniqueness / state violation
  MODEL_NAME_TAKEN:           409,
  MODEL_NOT_ACTIVE:           409,
  VERSION_NOT_PUBLISHED:      409,
  VERSION_NOT_READY:          409,
  VERSION_ARCHIVED:           409,
  VERSION_HAS_ALIASES:        409,

  // Auth / tenancy
  WORKSPACE_MISMATCH:         403,

  // Artifact-specific
  ARTIFACT_TOO_LARGE:         413,
  ARTIFACT_CHECKSUM_MISMATCH: 422,
  ARTIFACT_UPLOAD_FAILED:     502,

  // Deploy lifecycle. 503 ("service unavailable") communicates that the
  // request would have worked against a healthy deployment, just not this
  // one right now — distinct from 500 (we broke) and 409 (state violation).
  DEPLOY_FAILED:              500,
  DEPLOY_FAILED_PROBE:        500,
  DEPLOY_DISABLED:            503,
  DEPLOY_NOT_READY:           503,
  RUNNER_UNAVAILABLE:         503,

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
  // RegistryError flows from the registry service layer (lib/ml/registry).
  // Its vocab overlaps with MLErrorCode for the shared shapes (MODEL_NOT_FOUND,
  // VERSION_NOT_FOUND, ALIAS_NOT_FOUND, …) so we surface those directly. Codes
  // outside the MLErrorCode union are mapped through DEPLOY_FAILED so the SDK
  // sees a stable code rather than a leak.
  if (err instanceof RegistryError) {
    const mapped = mapRegistryCodeToMLCode(err.code);
    return NextResponse.json(
      { error: mapped, message: err.message },
      { status: statusForMLCode(mapped) },
    );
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


/**
 * Translate a RegistryError code into the SDK-facing MLErrorCode. The
 * registry layer has more granular codes (insert/update/lookup failures
 * etc.) — we collapse server-side noise into DEPLOY_FAILED so the SDK
 * can branch on a stable vocabulary.
 */
function mapRegistryCodeToMLCode(code: string): MLErrorCode {
  switch (code) {
    case 'MODEL_NOT_FOUND':       return 'MODEL_NOT_FOUND';
    case 'MODEL_NAME_TAKEN':      return 'MODEL_NAME_TAKEN';
    case 'VERSION_NOT_FOUND':     return 'VERSION_NOT_FOUND';
    case 'ALIAS_NOT_FOUND':       return 'ALIAS_NOT_FOUND';
    case 'ALIAS_INVALID':         return 'INVALID_INPUT';
    case 'RUN_NOT_FOUND':         return 'RUN_NOT_FOUND';
    case 'INSUFFICIENT_ROLE':     return 'WORKSPACE_MISMATCH';
    case 'DEPLOY_FAILED':         return 'DEPLOY_FAILED';
    case 'DEPLOY_DISABLED':       return 'DEPLOY_DISABLED';
    case 'DEPLOY_NOT_READY':      return 'DEPLOY_NOT_READY';
    case 'DEPLOY_PROBE_FAILED':   return 'DEPLOY_FAILED_PROBE';
    case 'DEPLOY_LOOKUP_FAILED':  return 'DEPLOY_FAILED';
    case 'ADAPTER_SOURCE_INVALID':return 'INVALID_INPUT';
    case 'EXTERNAL_CONFIG_INVALID':return 'INVALID_INPUT';
    default:                      return 'INTERNAL_ERROR';
  }
}
