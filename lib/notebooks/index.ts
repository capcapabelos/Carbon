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
  NotebookDatasetNotFoundError,
  DatasetNotFoundError,
} from './errors';

export type { NotebookErrorCode } from './errors';

export {
  notebookErrorResponse,
  statusForNotebookCode,
} from './api-error';

export {
  createNotebook,
  findNotebookByName,
  getNotebookById,
  listNotebooks,
  updateNotebook,
  deleteNotebook,
} from './queries';

export type {
  CreateNotebookInput,
  ListNotebooksInput,
  UpdateNotebookInput,
} from './queries';

export {
  listNotebookDatasets,
  pullNotebookDataset,
  removeNotebookDataset,
  getNotebookDatasetById,
} from './notebookDatasets';

export type {
  NotebookDataset,
  NotebookDatasetState,
  PullNotebookDatasetInput,
} from './notebookDatasets';

export {
  validateNotebookName,
  validateKernelSpec,
  pathForNotebookId,
} from './validate';
