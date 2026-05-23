// lib/api-keys/api-error.ts
//
// Map ApiKeyError.code → HTTP status + canonical body. Mirror of
// lib/ml/registry/api-error.ts so route handlers can use the same
// shape:
//
//   try { ... } catch (err) { return apiKeysErrorResponse(err) }
//
// Anything that isn't an ApiKeyError surfaces as 500 with a generic
// message; callers still want to log the original exception.

import { NextResponse } from 'next/server';
import { ApiKeyError, type ApiKeyErrorCode } from './errors';

const STATUS_BY_CODE: Record<ApiKeyErrorCode, number> = {
  API_KEY_NOT_FOUND:      404,
  API_KEY_NAME_INVALID:   400,
  API_KEY_LIMIT_REACHED:  409,
  API_KEY_INSERT_FAILED:  500,
  API_KEY_UPDATE_FAILED:  500,
  API_KEY_LIST_FAILED:    500,
  API_KEY_LOOKUP_FAILED:  500,
};

export function statusForApiKeyCode(code: ApiKeyErrorCode): number {
  return STATUS_BY_CODE[code] ?? 500;
}

export function apiKeysErrorResponse(err: unknown): NextResponse {
  if (err instanceof ApiKeyError) {
    return NextResponse.json(
      { error: err.code, message: err.message },
      { status: statusForApiKeyCode(err.code) },
    );
  }
  const message = err instanceof Error ? err.message : 'unknown';
  return NextResponse.json(
    { error: 'internal_error', message },
    { status: 500 },
  );
}
