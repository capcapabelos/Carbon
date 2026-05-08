// lib/sdk/error.ts
//
// Canonical error response for /api/sdk/*. Every SDK handler returns
// errors via `sdkError(code, message)` so the wire shape stays
// stable across endpoints — the Python SDK matches on `error` (the
// machine-readable code), and the message field is for humans.
//
// Side-effect: drops the SdkErrorCode into the active request
// context so withSdkInstrumentation can write it into
// sdk_request_metrics without re-parsing the response body.

import { NextResponse } from 'next/server';

import { setSdkRequestContext } from './instrumentation';
import {
  type SdkErrorCode,
  type SdkErrorResponse,
  SDK_ERROR_STATUS,
} from './types';

export function sdkError(
  code: SdkErrorCode,
  message: string,
  init?: { status?: number; details?: Record<string, unknown> },
): NextResponse {
  const status = init?.status ?? SDK_ERROR_STATUS[code] ?? 500;
  const body: SdkErrorResponse & Record<string, unknown> = {
    error: code,
    message,
    ...(init?.details ?? {}),
  };
  // Tag the request context so the instrumentation wrapper writes
  // the canonical error_code into telemetry. No-op outside a
  // wrapped handler.
  setSdkRequestContext('errorCode', code);
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store, max-age=0' },
  });
}

// ─────────────────────────────────────────────────────────────────
// PostgreSQL RPC error translation
// ─────────────────────────────────────────────────────────────────
//
// The transaction RPCs (sdk_append_dataset_rows /
// sdk_commit_dataset_transaction / sdk_abort_dataset_transaction)
// surface domain errors via `RAISE EXCEPTION USING MESSAGE = '<CODE>: <detail>'`.
// Map those messages back to the SDK's typed error codes so the
// route handler doesn't need to repeat the same `if (msg.startsWith)`
// dance.

const RPC_PREFIX_TO_CODE: Array<[string, SdkErrorCode]> = [
  ['TRANSACTION_CLOSED', 'TRANSACTION_CLOSED'],
  ['TRANSACTION_NOT_FOUND', 'TRANSACTION_NOT_FOUND'],
  ['DATASET_NOT_FOUND', 'DATASET_NOT_FOUND'],
  ['SCHEMA_MISMATCH', 'SCHEMA_MISMATCH'],
  ['WORKSPACE_MISMATCH', 'WORKSPACE_MISMATCH'],
  ['STALE_BASE', 'STALE_BASE'],
  ['INVALID_INPUT', 'INVALID_INPUT'],
];

export function sdkRpcError(err: { message?: string | null } | null): NextResponse {
  const msg = err?.message ?? 'RPC call failed';
  for (const [prefix, code] of RPC_PREFIX_TO_CODE) {
    if (msg.startsWith(prefix)) return sdkError(code, msg);
  }
  return sdkError('INTERNAL_ERROR', msg);
}
