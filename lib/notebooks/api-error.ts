// lib/notebooks/api-error.ts
//
// Map NotebookError.code → HTTP status + canonical body shape, so every
// /api/notebooks route handles errors the same way:
//
//   try { ... } catch (err) { return notebookErrorResponse(err) }

import { NextResponse } from 'next/server';
import { NotebookError, type NotebookErrorCode } from './errors';

const STATUS_BY_CODE: Record<NotebookErrorCode, number> = {
  NOTEBOOK_NOT_FOUND:             404,
  NOTEBOOK_NAME_TAKEN:            409,
  NOTEBOOK_PATH_TAKEN:             409,
  NAME_INVALID:                    400,
  KERNEL_INVALID:                  400,
  NOTEBOOK_INSERT_FAILED:          500,
  NOTEBOOK_LOOKUP_FAILED:          500,
  NOTEBOOK_LIST_FAILED:            500,
  NOTEBOOK_UPDATE_FAILED:          500,
  NOTEBOOK_DELETE_FAILED:          500,
  NOTEBOOK_DATASET_NOT_FOUND:      404,
  NOTEBOOK_DATASET_INSERT_FAILED:  500,
  NOTEBOOK_DATASET_LOOKUP_FAILED:  500,
  NOTEBOOK_DATASET_LIST_FAILED:    500,
  NOTEBOOK_DATASET_DELETE_FAILED:  500,
  DATASET_NOT_FOUND:               404,
};

export function statusForNotebookCode(code: NotebookErrorCode): number {
  return STATUS_BY_CODE[code] ?? 500;
}

export function notebookErrorResponse(err: unknown): NextResponse {
  if (err instanceof NotebookError) {
    return NextResponse.json(
      { error: err.code, message: err.message },
      { status: statusForNotebookCode(err.code) },
    );
  }
  const message = err instanceof Error ? err.message : 'unknown';
  return NextResponse.json(
    { error: 'internal_error', message },
    { status: 500 },
  );
}
