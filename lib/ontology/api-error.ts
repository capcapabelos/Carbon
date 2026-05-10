// lib/ontology/api-error.ts
//
// Map OntologyError.code → HTTP status + canonical body so every
// /api/sdk/v1/{objects,links,object-types,link-types}/* route
// handles errors uniformly:
//
//   try { ... } catch (err) { return ontologyErrorResponse(err); }

import { NextResponse } from 'next/server';

import { OntologyError } from './errors';
import type { OntologyErrorCode } from './types';

const STATUS_BY_CODE: Record<OntologyErrorCode, number> = {
  // Input
  INVALID_INPUT:               400,
  INVALID_PROPERTIES:          400,
  PROPERTY_DEPRECATED:         400,

  // Resources
  OBJECT_TYPE_NOT_FOUND:       404,
  LINK_TYPE_NOT_FOUND:         404,
  OBJECT_NOT_FOUND:            404,
  OBJECT_NOT_ACTIVE:           409,
  LINK_NOT_FOUND:              404,

  // State
  OBJECT_TYPE_NOT_ACTIVE:      409,
  LINK_TYPE_NOT_ACTIVE:        409,

  // Authz / mismatch
  WORKSPACE_MISMATCH:          403,

  // Integrity
  CARDINALITY_VIOLATION:       409,

  // Server
  INTERNAL_ERROR:              500,
};

export function statusForOntologyCode(code: OntologyErrorCode): number {
  return STATUS_BY_CODE[code] ?? 500;
}

export function ontologyErrorResponse(err: unknown): NextResponse {
  if (err instanceof OntologyError) {
    const body: Record<string, unknown> = {
      error: err.code,
      message: err.message,
    };
    if (err.details) body.details = err.details;
    return NextResponse.json(body, { status: statusForOntologyCode(err.code) });
  }
  // Defensive fallback — never let a non-OntologyError leak details.
  // eslint-disable-next-line no-console
  console.error('[ontology] non-OntologyError surfaced to API layer:', err);
  return NextResponse.json(
    { error: 'INTERNAL_ERROR', message: 'An internal error occurred' },
    { status: 500 },
  );
}
