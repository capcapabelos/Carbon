// lib/notebooks/index.ts
//
// Public surface of the notebooks service. API routes import from here.

export type { Notebook, NotebookState, KernelSpec } from './types';

export {
  NotebookError,
  NotebookNotFoundError,
  NotebookNameTakenError,
  NotebookPathTakenError,
  NameInvalidError,
  KernelInvalidError,
} from './errors';

export type { NotebookErrorCode } from './errors';

export {
  notebookErrorResponse,
  statusForNotebookCode,
} from './api-error';

export {
  createNotebook,
  getNotebookById,
  listNotebooks,
  updateNotebook,
  archiveNotebook,
  unarchiveNotebook,
  deleteNotebook,
} from './queries';

export type {
  CreateNotebookInput,
  ListNotebooksInput,
  UpdateNotebookInput,
} from './queries';

export {
  validateNotebookName,
  validateKernelSpec,
  pathForNotebookId,
} from './validate';
