// lib/notebooks/cellSnapshots.ts
//
// Service layer for notebook_cell_snapshots — the storage substrate
// behind Phase 4's cell-level PR diff.
//
// Three responsibilities:
//   • captureSnapshot()  — read the .ipynb from the user's JupyterHub
//                          server, persist a snapshot row keyed by
//                          (notebook, branch, captured_at).
//   • getLatestSnapshot() — pull the most recent snapshot for a given
//                          (notebook, branch); used by the diff path.
//   • diffCells()         — pure function over two snapshots' cells
//                          arrays. Returns added/removed/modified/
//                          unchanged entries. The endpoint calls
//                          this; SQL stays out of the diff algorithm.
//
// The `.ipynb` is shared across branches at the JupyterHub filesystem
// layer — there is no per-branch copy. A snapshot therefore captures
// "the notebook content as it stood at this moment, while the user
// was on this branch". The PR open hook auto-captures both head and
// base so the cell-diff has data to compare; manual triggers and
// (future) save-hook captures keep snapshots fresh as the user edits.

import type { SupabaseClient } from '@supabase/supabase-js';

import { readUserNotebookFile } from './jupyterContents';
import {
  HubError,
  HubNotFoundError,
} from './jupyterContents.errors';

// ─────────────────────────────────────────────────────────────────
// Cell + snapshot types
// ─────────────────────────────────────────────────────────────────

/** Subset of an nbformat cell we care about for diffing. */
export interface NotebookCell {
  /** nbformat 4.5+ stable id. Older formats lack this — we fall back
   *  to position-based diff in that case. */
  id?: string;
  cell_type: 'code' | 'markdown' | 'raw';
  /** nbformat source is either a single string or a list of strings.
   *  We normalise to a single string at parse time. */
  source: string;
  /** Preserved verbatim so restore-from-snapshot is lossless. */
  metadata?: Record<string, unknown>;
  /** Only present on code cells. Outputs are intentionally NOT diffed —
   *  they're noise (run order, timestamps). UI hides them. */
  outputs?: unknown[];
  execution_count?: number | null;
}

export interface NotebookSnapshotRow {
  id: string;
  notebookId: string;
  branchId: string;
  nbformat: number;
  nbformatMinor: number;
  cells: NotebookCell[];
  notebookMetadata: Record<string, unknown> | null;
  capturedAt: string;
  capturedBy: string | null;
  trigger: SnapshotTrigger;
  cellCount: number;
  totalSourceChars: number;
}

export type SnapshotTrigger =
  | 'manual'
  | 'pr_open'
  | 'checkout'
  | 'save_hook'
  | 'merge';

// ─────────────────────────────────────────────────────────────────
// Cell parser
// ─────────────────────────────────────────────────────────────────

interface RawCell {
  id?: string;
  cell_type?: string;
  source?: string | string[];
  metadata?: Record<string, unknown>;
  outputs?: unknown[];
  execution_count?: number | null;
}

/** Normalise raw .ipynb cells into the diff-friendly shape.
 *  Drops cells whose `cell_type` is unsupported (we only handle
 *  code/markdown/raw — anything else lands as 'raw' for safety). */
function normaliseCells(raw: unknown): NotebookCell[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((c) => normaliseCell(c as RawCell));
}

function normaliseCell(raw: RawCell): NotebookCell {
  const kind = raw.cell_type === 'code' || raw.cell_type === 'markdown'
    ? raw.cell_type
    : 'raw';
  const source = Array.isArray(raw.source) ? raw.source.join('') : (raw.source ?? '');

  const cell: NotebookCell = {
    cell_type: kind,
    source,
  };
  if (typeof raw.id === 'string' && raw.id.length > 0) {
    cell.id = raw.id;
  }
  if (raw.metadata && typeof raw.metadata === 'object') {
    cell.metadata = raw.metadata;
  }
  if (kind === 'code') {
    if (Array.isArray(raw.outputs)) cell.outputs = raw.outputs;
    if (raw.execution_count !== undefined) cell.execution_count = raw.execution_count ?? null;
  }
  return cell;
}

// ─────────────────────────────────────────────────────────────────
// Capture
// ─────────────────────────────────────────────────────────────────

export class CellSnapshotError extends Error {
  constructor(
    public readonly code:
      | 'NOTEBOOK_FILE_NOT_FOUND'
      | 'NOTEBOOK_FILE_UNREACHABLE'
      | 'NOTEBOOK_FILE_INVALID'
      | 'SNAPSHOT_PERSIST_FAILED',
    message: string,
    public readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'CellSnapshotError';
  }
}

interface CaptureInput {
  notebookId: string;
  branchId: string;
  /** Clerk user id of the actor — used to address the user's named
   *  server when reading the .ipynb. */
  actorClerkId: string;
  /** Path of the .ipynb relative to the user's notebook_dir. */
  notebookPath: string;
  trigger: SnapshotTrigger;
}

/** Read the .ipynb, parse cells, and write a snapshot row.
 *
 *  Service-role write: the route already enforced workspace
 *  membership before calling here. Passing the supabase client in
 *  lets callers reuse their own session (RLS or admin) without
 *  hardcoding a global. */
export async function captureSnapshot(
  supabase: SupabaseClient,
  input: CaptureInput,
): Promise<NotebookSnapshotRow> {
  // 1. Read the .ipynb from the user's named server.
  let raw: string;
  try {
    raw = await readUserNotebookFile({
      clerkUserId: input.actorClerkId,
      notebookId: input.notebookId,
      path: input.notebookPath,
    });
  } catch (err) {
    if (err instanceof HubNotFoundError) {
      throw new CellSnapshotError(
        'NOTEBOOK_FILE_NOT_FOUND',
        `Notebook file '${input.notebookPath}' was not found on the user's JupyterHub server. Open the notebook at least once to create it.`,
        err,
      );
    }
    if (err instanceof HubError) {
      throw new CellSnapshotError(
        'NOTEBOOK_FILE_UNREACHABLE',
        `JupyterHub did not return the notebook file: ${err.message}`,
        err,
      );
    }
    throw err;
  }

  // 2. Parse JSON and extract nbformat fields.
  let parsed: {
    nbformat?: number;
    nbformat_minor?: number;
    cells?: unknown;
    metadata?: Record<string, unknown>;
  };
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new CellSnapshotError(
      'NOTEBOOK_FILE_INVALID',
      'Notebook file is not valid JSON. The .ipynb may be corrupted.',
      err,
    );
  }

  const cells = normaliseCells(parsed.cells);
  const cellCount = cells.length;
  const totalSourceChars = cells.reduce((sum, c) => sum + c.source.length, 0);

  // 3. Persist. The cells array goes straight into jsonb; the DB
  //    doesn't validate shape (we already did).
  const { data, error } = await supabase
    .from('notebook_cell_snapshots')
    .insert({
      notebook_id:       input.notebookId,
      branch_id:         input.branchId,
      nbformat:          parsed.nbformat ?? 4,
      nbformat_minor:    parsed.nbformat_minor ?? 5,
      cells,
      notebook_metadata: parsed.metadata ?? null,
      captured_by:       input.actorClerkId,
      trigger:           input.trigger,
      cell_count:        cellCount,
      total_source_chars: totalSourceChars,
    })
    .select('*')
    .single();

  if (error || !data) {
    throw new CellSnapshotError(
      'SNAPSHOT_PERSIST_FAILED',
      `Failed to persist cell snapshot: ${error?.message ?? 'unknown error'}`,
      error,
    );
  }

  return rowToDTO(data as Record<string, unknown>);
}

// ─────────────────────────────────────────────────────────────────
// Lookup
// ─────────────────────────────────────────────────────────────────

/** Returns the most recent snapshot for a (notebook, branch), or
 *  null if none exists. Calls the latest_notebook_cell_snapshot RPC
 *  (SECURITY DEFINER, bypasses RLS); the caller MUST enforce
 *  tenancy beforehand. */
export async function getLatestSnapshot(
  supabase: SupabaseClient,
  notebookId: string,
  branchId: string,
): Promise<NotebookSnapshotRow | null> {
  const { data, error } = await supabase
    .rpc('latest_notebook_cell_snapshot', {
      p_notebook_id: notebookId,
      p_branch_id:   branchId,
    })
    .maybeSingle();

  if (error) {
    throw new CellSnapshotError(
      'SNAPSHOT_PERSIST_FAILED',
      `latest_notebook_cell_snapshot failed: ${error.message}`,
      error,
    );
  }
  if (!data) return null;
  return rowToDTO(data as Record<string, unknown>);
}

// ─────────────────────────────────────────────────────────────────
// Diff
// ─────────────────────────────────────────────────────────────────

/** A single cell entry in the diff result. `headIndex` / `baseIndex`
 *  are absolute positions in each side; when a cell is added it has
 *  no baseIndex; when removed, no headIndex. */
export interface CellDiffEntry {
  kind: 'added' | 'removed' | 'modified' | 'unchanged';
  /** Stable id when available (nbformat 4.5+), otherwise composite
   *  position id (`pos:N` where N is the index in whichever side
   *  the cell exists). */
  cellId: string;
  cellType: 'code' | 'markdown' | 'raw';
  headIndex: number | null;
  baseIndex: number | null;
  headSource: string | null;
  baseSource: string | null;
}

/** Diff two cell arrays. Strategy:
 *    • If every cell on BOTH sides has a stable id (nbformat 4.5+),
 *      we match by id — order-independent, robust to reordering.
 *    • If any cell is missing an id, we fall back to position-based
 *      matching: same index → compare sources; size difference →
 *      trailing cells added/removed. Less precise but always works.
 *
 *  Cell metadata + outputs are NOT considered. Two cells with
 *  identical source but different metadata diff as 'unchanged'.
 *  Outputs are excluded by design — they're machine state (timestamps,
 *  execution counts), not user intent. */
export function diffCells(
  head: NotebookCell[],
  base: NotebookCell[],
): CellDiffEntry[] {
  const headAllHaveIds = head.every((c) => typeof c.id === 'string' && c.id.length > 0);
  const baseAllHaveIds = base.every((c) => typeof c.id === 'string' && c.id.length > 0);

  if (headAllHaveIds && baseAllHaveIds) {
    return diffById(head, base);
  }
  return diffByPosition(head, base);
}

function diffById(head: NotebookCell[], base: NotebookCell[]): CellDiffEntry[] {
  const baseById = new Map<string, { cell: NotebookCell; index: number }>();
  base.forEach((c, i) => {
    if (c.id) baseById.set(c.id, { cell: c, index: i });
  });

  const seen = new Set<string>();
  const out: CellDiffEntry[] = [];

  head.forEach((hc, hIndex) => {
    if (!hc.id) return;
    seen.add(hc.id);
    const baseMatch = baseById.get(hc.id);
    if (!baseMatch) {
      out.push({
        kind: 'added',
        cellId: hc.id,
        cellType: hc.cell_type,
        headIndex: hIndex,
        baseIndex: null,
        headSource: hc.source,
        baseSource: null,
      });
      return;
    }
    const modified = hc.source !== baseMatch.cell.source;
    out.push({
      kind: modified ? 'modified' : 'unchanged',
      cellId: hc.id,
      cellType: hc.cell_type,
      headIndex: hIndex,
      baseIndex: baseMatch.index,
      headSource: hc.source,
      baseSource: baseMatch.cell.source,
    });
  });

  base.forEach((bc, bIndex) => {
    if (!bc.id || seen.has(bc.id)) return;
    out.push({
      kind: 'removed',
      cellId: bc.id,
      cellType: bc.cell_type,
      headIndex: null,
      baseIndex: bIndex,
      headSource: null,
      baseSource: bc.source,
    });
  });

  return out;
}

function diffByPosition(head: NotebookCell[], base: NotebookCell[]): CellDiffEntry[] {
  const out: CellDiffEntry[] = [];
  const maxLen = Math.max(head.length, base.length);

  for (let i = 0; i < maxLen; i++) {
    const hc = head[i];
    const bc = base[i];

    if (hc && !bc) {
      out.push({
        kind: 'added',
        cellId: hc.id ?? `pos:${i}`,
        cellType: hc.cell_type,
        headIndex: i,
        baseIndex: null,
        headSource: hc.source,
        baseSource: null,
      });
    } else if (!hc && bc) {
      out.push({
        kind: 'removed',
        cellId: bc.id ?? `pos:${i}`,
        cellType: bc.cell_type,
        headIndex: null,
        baseIndex: i,
        headSource: null,
        baseSource: bc.source,
      });
    } else if (hc && bc) {
      const modified = hc.source !== bc.source || hc.cell_type !== bc.cell_type;
      out.push({
        kind: modified ? 'modified' : 'unchanged',
        cellId: hc.id ?? bc.id ?? `pos:${i}`,
        cellType: hc.cell_type,
        headIndex: i,
        baseIndex: i,
        headSource: hc.source,
        baseSource: bc.source,
      });
    }
  }

  return out;
}

// ─────────────────────────────────────────────────────────────────
// Row → DTO mapper
// ─────────────────────────────────────────────────────────────────

function rowToDTO(r: Record<string, unknown>): NotebookSnapshotRow {
  return {
    id:                 String(r.id),
    notebookId:         String(r.notebook_id),
    branchId:           String(r.branch_id),
    nbformat:           Number(r.nbformat ?? 4),
    nbformatMinor:      Number(r.nbformat_minor ?? 5),
    cells:              Array.isArray(r.cells) ? (r.cells as NotebookCell[]) : [],
    notebookMetadata:   (r.notebook_metadata as Record<string, unknown> | null) ?? null,
    capturedAt:         String(r.captured_at),
    capturedBy:         (r.captured_by as string | null) ?? null,
    trigger:            (r.trigger as SnapshotTrigger) ?? 'manual',
    cellCount:          Number(r.cell_count ?? 0),
    totalSourceChars:   Number(r.total_source_chars ?? 0),
  };
}
