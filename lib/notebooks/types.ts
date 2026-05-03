// lib/notebooks/types.ts
//
// Domain types for notebooks. The DB row shape (snake_case columns) is
// translated to camelCase via rowToNotebook in queries.ts. Callers and
// API routes should only ever see these camelCase types.

export type NotebookState = 'active' | 'archived';

export type KernelSpec = 'python3'; // future: 'ir' | 'julia'

export interface Notebook {
  id: string;
  workspaceId: string;
  projectId: string;
  fileId: string;
  name: string;
  description: string | null;

  path: string;
  kernelSpec: KernelSpec;

  state: NotebookState;
  lastOpenedAt: string | null;
  lastExecutedAt: string | null;

  cellCount: number;
  sizeBytes: number;
  fingerprint: string | null;

  tags: string[];
  metadata: Record<string, unknown>;

  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}
