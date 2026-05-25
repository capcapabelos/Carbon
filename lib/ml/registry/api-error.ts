// lib/ml/registry/api-error.ts
//
// Map RegistryError.code → HTTP status + canonical body shape, so every
// /api/ml/models route handles errors the same way:
//
//   try { ... } catch (err) { return registryErrorResponse(err) }
//
// Anything that isn't a RegistryError is bubbled up as 500 with a
// generic message; callers should still log the underlying exception.

import { NextResponse } from 'next/server';
import { RegistryError, type RegistryErrorCode } from './errors';

const STATUS_BY_CODE: Record<RegistryErrorCode, number> = {
  // 404 — resource not visible / does not exist
  MODEL_NOT_FOUND:        404,
  VERSION_NOT_FOUND:      404,
  ALIAS_NOT_FOUND:        404,
  TAG_NOT_FOUND:          404,
  RUN_NOT_FOUND:          404,
  SNAPSHOT_NOT_FOUND:     404,
  MODEL_ARTIFACT_MISSING: 404,

  // 409 — uniqueness conflict
  MODEL_NAME_TAKEN: 409,

  // 403 — RBAC failure
  INSUFFICIENT_ROLE: 403,

  // 400 — caller-side validation / inputs that the system can't accept
  STAGE_INVALID:               400,
  ALIAS_INVALID:               400,
  TAG_INVALID:                 400,
  EXTERNAL_CONFIG_INVALID:     400,
  ADAPTER_SOURCE_INVALID:      400,
  SIGNATURE_INFERENCE_FAILED:  400,
  RUN_NOT_ELIGIBLE:            400,

  // 500 — server-side failures (DB, storage, race exhaustion)
  MODEL_INSERT_FAILED:           500,
  MODEL_UPDATE_FAILED:           500,
  MODEL_LOOKUP_FAILED:           500,
  MODEL_LIST_FAILED:             500,
  VERSION_INSERT_FAILED:         500,
  VERSION_UPDATE_FAILED:         500,
  VERSION_LOOKUP_FAILED:         500,
  VERSION_LIST_FAILED:           500,
  VERSION_RACE_EXHAUSTED:        500,
  STAGE_TRANSITION_FAILED:       500,
  STAGE_AUDIT_FAILED:            500,
  ALIAS_UPSERT_FAILED:           500,
  ALIAS_DELETE_FAILED:           500,
  ALIAS_LIST_FAILED:             500,
  ALIAS_RESOLVE_FAILED:          500,
  RUN_LOOKUP_FAILED:             500,
  SNAPSHOT_LOOKUP_FAILED:        500,
  MODEL_ARTIFACT_LOOKUP_FAILED:  500,
  ARTIFACT_COPY_FAILED:          500,
  STAGING_LOOKUP_FAILED:         500,
  CONFIG_MISSING:                500,
  TAG_UPSERT_FAILED:             500,
  TAG_DELETE_FAILED:             500,
  TAG_LIST_FAILED:               500,
  TAG_LOOKUP_FAILED:             500,

  // 503 — deployment lifecycle states that block /predict and the
  // deploy/health surface. 503 ("service unavailable") communicates
  // that the request would have succeeded against a healthy
  // deployment, just not this one right now.
  DEPLOY_FAILED:        500,  // RPC failed at the DB layer
  DEPLOY_PROBE_FAILED:  500,  // probe transport / runner failure
  DEPLOY_LOOKUP_FAILED: 500,  // SELECT on the alias row failed

  // These two are surfaced directly from /predict gating, never via
  // RegistryError throws — included for completeness so the type
  // exhaustiveness check passes.
  DEPLOY_DISABLED:      503,
  DEPLOY_NOT_READY:     503,
};

export function statusForRegistryCode(code: RegistryErrorCode): number {
  return STATUS_BY_CODE[code] ?? 500;
}

export function registryErrorResponse(err: unknown): NextResponse {
  if (err instanceof RegistryError) {
    return NextResponse.json(
      { error: err.code, message: err.message },
      { status: statusForRegistryCode(err.code) },
    );
  }
  const message = err instanceof Error ? err.message : 'unknown';
  return NextResponse.json(
    { error: 'internal_error', message },
    { status: 500 },
  );
}
