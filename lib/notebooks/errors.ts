// lib/notebooks/errors.ts
//
// Tagged error hierarchy for the notebooks service layer. Each error
// carries a `code` so the API layer maps to HTTP status without
// guessing on `instanceof`. Mirrors lib/ml/registry/errors.ts.

export type NotebookErrorCode =
  | 'NOTEBOOK_NOT_FOUND'
  | 'NOTEBOOK_NAME_TAKEN'
  | 'NOTEBOOK_PATH_TAKEN'
  | 'NOTEBOOK_INSERT_FAILED'
  | 'NOTEBOOK_LOOKUP_FAILED'
  | 'NOTEBOOK_LIST_FAILED'
  | 'NOTEBOOK_UPDATE_FAILED'
  | 'NOTEBOOK_DELETE_FAILED'
  | 'NOTEBOOK_DATASET_NOT_FOUND'
  | 'NOTEBOOK_DATASET_INSERT_FAILED'
  | 'NOTEBOOK_DATASET_LOOKUP_FAILED'
  | 'NOTEBOOK_DATASET_LIST_FAILED'
  | 'NOTEBOOK_DATASET_DELETE_FAILED'
  | 'DATASET_NOT_FOUND'
  | 'NAME_INVALID'
  | 'KERNEL_INVALID';

export class NotebookError extends Error {
  readonly code: NotebookErrorCode;
  readonly cause: unknown;

  constructor(code: NotebookErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = 'NotebookError';
    this.code = code;
    this.cause = cause;
  }
}

export class NotebookNotFoundError extends NotebookError {
  constructor(detail: string) {
    super('NOTEBOOK_NOT_FOUND', `notebook not found: ${detail}`);
  }
}

export class NotebookNameTakenError extends NotebookError {
  constructor(name: string) {
    super('NOTEBOOK_NAME_TAKEN', `notebook name already exists in workspace: ${name}`);
  }
}

export class NotebookPathTakenError extends NotebookError {
  constructor(path: string) {
    super('NOTEBOOK_PATH_TAKEN', `notebook path already exists in workspace: ${path}`);
  }
}

export class NameInvalidError extends NotebookError {
  constructor(reason: string) {
    super('NAME_INVALID', `invalid notebook name: ${reason}`);
  }
}

export class KernelInvalidError extends NotebookError {
  constructor(kernel: string) {
    super('KERNEL_INVALID', `invalid kernel spec: ${kernel}`);
  }
}

export class NotebookDatasetNotFoundError extends NotebookError {
  constructor(detail: string) {
    super('NOTEBOOK_DATASET_NOT_FOUND', `notebook_dataset not found: ${detail}`);
  }
}

export class DatasetNotFoundError extends NotebookError {
  constructor(detail: string) {
    super('DATASET_NOT_FOUND', `dataset not found: ${detail}`);
  }
}
