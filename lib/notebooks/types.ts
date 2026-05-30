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

  /**
   * @deprecated Phase 3.4 (20260618). Pre-Phase-3 single-.ipynb path.
   * Each artifact now backs a JupyterHub named server with its own
   * filesystem; there is no single "path" for an artifact. Kept as a
   * read-only field for backwards compat with old rows.
   */
  path: string | null;

  /**
   * @deprecated Phase 3.4 (20260618). Pre-Phase-3 single-.ipynb kernel
   * hint. Kernel is per-file inside the named server now.
   */
  kernelSpec: KernelSpec | null;

  state: NotebookState;
  lastOpenedAt: string | null;

  /**
   * @deprecated Phase 3.4 (20260618). Pre-Phase-3 per-file timestamp.
   * Each .ipynb inside the artifact has its own execution timeline.
   */
  lastExecutedAt: string | null;

  /**
   * @deprecated Phase 3.4 (20260618). Pre-Phase-3 per-file count.
   * Reconciliation may sum across files inside the artifact later.
   */
  cellCount: number | null;

  /**
   * @deprecated Phase 3.4 (20260618). Pre-Phase-3 per-file size.
   * Reconciliation may aggregate dir size later.
   */
  sizeBytes: number | null;

  /**
   * @deprecated Phase 3.4 (20260618). Pre-Phase-3 per-file sha256.
   * Drift detection moves to per-file in reconciliation.
   */
  fingerprint: string | null;

  tags: string[];
  metadata: Record<string, unknown>;

  /**
   * Branch the notebook is currently checked out on. Always set
   * (NOT NULL since migration 20260653) — defaults to the
   * workspace's `main` branch. Changes via the checkout endpoint
   * (POST /api/notebooks/:id/branches/:branchId/checkout), which
   * also stops the named server so the next spawn mints a fresh
   * kernel JWT pinned to the new branch.
   */
  currentBranchId: string;

  /**
   * Adapter-state snapshot (migration 20260926). Both fields are
   * non-null together or null together — the DB CHECK constraint
   * enforces that invariant. Populated by AliasSidebar after it
   * materialises `<alias>_adapter.py` and by the publish endpoint
   * when a version lands with an uploaded adapter source.
   *
   * The Training Studio "Import from a notebook" picker reads these
   * three fields to gate selection without having to list the
   * named-server filesystem (which would require the Hub to be up).
   */
  adapterClass: string | null;
  adapterFileName: string | null;
  adapterLastVerifiedAt: string | null;
  /** Adapter kind. 'upload' = BaseAdapter (local artifact); 'external' =
   *  ExternalAdapter (hosted endpoint via guarded egress). null when no
   *  adapter is recorded; coalesces to 'upload' for legacy rows. */
  adapterKind: 'upload' | 'external' | null;

  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}
