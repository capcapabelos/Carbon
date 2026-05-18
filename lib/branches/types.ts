// lib/branches/types.ts
//
// Wire-level types for the branches + pull-requests API surface.
// Mirrors the SQL schema introduced in 20260650 → 20260657 and is
// the canonical TypeScript contract handlers + UI components both
// import from. Drift between this file and the migrations should
// never happen — adding a new column means updating both.
//
// Naming convention: every shape suffixes with `DTO` so the
// difference between "row coming back from Supabase (snake_case)"
// and "object the API returns (camelCase)" is unambiguous in code.

// ─────────────────────────────────────────────────────────────────
// Branches
// ─────────────────────────────────────────────────────────────────

/** Lifecycle. Both 'merged' and 'archived' are terminal. */
export type BranchState = 'active' | 'merged' | 'archived';

/**
 * Public branch shape. Returned by every branches endpoint as the
 * canonical representation. Uses camelCase + ISO timestamps; the
 * row-to-DTO mapper in queries.ts handles the transform.
 */
export interface WorkspaceBranchDTO {
  id: string;
  workspaceId: string;
  name: string;
  description: string | null;
  parentBranchId: string | null;
  state: BranchState;
  isDefault: boolean;
  isProtected: boolean;
  /** Most-recent committed SDK transaction across any dataset on
   *  this branch. ``null`` for branches with no commits yet
   *  (lazy-COW: such branches inherit main's data without paying
   *  any storage cost). */
  headTransactionId: string | null;
  headCommittedAt: string | null;       // ISO 8601
  createdAt: string;                     // ISO 8601
  updatedAt: string;                     // ISO 8601
  createdBy: string | null;              // clerk user_id
  mergedAt: string | null;
  mergedBy: string | null;
  archivedAt: string | null;
  archivedBy: string | null;
}

/** Branch with denormalized counts for the detail endpoint. */
export interface WorkspaceBranchDetailDTO extends WorkspaceBranchDTO {
  stats: {
    /** Number of distinct datasets that have an override on this
     *  branch. 0 for never-touched branches. */
    datasetOverrideCount: number;
    /** Total rows across all overlays. Storage-cost indicator. */
    totalRowsInOverlays: number;
    /** Open PRs that reference this branch as head. */
    openPullRequestsAsHead: number;
    /** Open PRs that reference this branch as base. */
    openPullRequestsAsBase: number;
    /** Notebooks currently checked out on this branch. */
    activeNotebookCount: number;
  };
}

// ─────────────────────────────────────────────────────────────────
// Request bodies
// ─────────────────────────────────────────────────────────────────

export interface CreateBranchRequest {
  /** Name. Server validates against the same regex the SQL CHECK
   *  uses: ``^[A-Za-z0-9._/-]+$`` and length 1..200. */
  name: string;
  description?: string;
  /** Optional. Omit to fork from the workspace's default branch. */
  parentBranchId?: string;
}

export interface CheckoutBranchRequest {
  /** Default ``true``. When ``true``, the handler stops + removes
   *  the JupyterHub named server backing this notebook so the next
   *  user interaction triggers a fresh spawn that mints a kernel
   *  JWT pinned to the new branch. ``false`` is reserved for tests
   *  / advanced flows that defer the respawn. */
  respawnKernel?: boolean;
}

// ─────────────────────────────────────────────────────────────────
// Response shapes
// ─────────────────────────────────────────────────────────────────

export interface CreateBranchResponse {
  branch: WorkspaceBranchDTO;
}

export interface ListBranchesResponse {
  branches: WorkspaceBranchDTO[];
  /** The notebook's currently checked-out branch id. UI uses this
   *  to mark the row as "active" without a second round-trip. */
  currentBranchId: string;
  hasMore: boolean;
  pagination: { limit: number; offset: number };
}

export interface BranchDetailResponse {
  branch: WorkspaceBranchDetailDTO;
}

export interface ArchiveBranchResponse {
  branch: WorkspaceBranchDTO;
}

export interface CheckoutBranchResponse {
  notebook: { id: string; currentBranchId: string };
  /** ``true`` when the named server was stopped (and will respawn
   *  on next user interaction). ``false`` when the caller passed
   *  ``respawnKernel: false`` or when no server existed to stop. */
  respawned: boolean;
  /** ``true`` whenever ``respawned=true`` — the next call to mint
   *  a kernel JWT will use the new branch. Surfaced explicitly so
   *  the SDK can decide whether to invalidate cached tokens. */
  kernelTokenInvalidated: boolean;
}

// ─────────────────────────────────────────────────────────────────
// Pull requests
// ─────────────────────────────────────────────────────────────────

/** Lifecycle. Both 'merged' and 'closed' are terminal. */
export type PullRequestState = 'open' | 'merged' | 'closed';

/**
 * Public PR shape returned by every PR endpoint. The `number` field
 * is the per-workspace gap-free counter the UI surfaces as
 * "PR #142". The `id` is the UUID; both are useful — UI uses
 * `number` in URLs / chips, the API uses `id` internally.
 *
 * `headBranchName` and `baseBranchName` are denormalised so the
 * list endpoint doesn't force the UI into N+1 lookups for the
 * branch labels.
 */
export interface PullRequestDTO {
  id: string;
  workspaceId: string;
  number: number;
  title: string;
  description: string | null;
  state: PullRequestState;
  autoMerge: boolean;

  headBranchId: string;
  headBranchName: string;
  baseBranchId: string;
  baseBranchName: string;

  /** Snapshot timestamp captured at open(). Used by the diff RPC
   *  to compute "what diverged since this PR was opened". */
  headSnapshotAt: string;

  /** Terminal-state metadata. All null while state='open'. */
  mergedAt: string | null;
  mergedBy: string | null;
  /** UUIDs of the SDK transactions the merge produced on the base
   *  branch. One per dataset that was promoted. ``null`` for
   *  open / closed PRs. */
  mergeTransactionIds: string[] | null;
  closedAt: string | null;
  closedBy: string | null;
  closedReason: string | null;

  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Detail view extends PullRequestDTO with denormalised branch
 *  rows + a precomputed `mergeable` indicator the UI uses to
 *  enable / disable the Merge button. */
export interface PullRequestDetailDTO extends PullRequestDTO {
  headBranch: WorkspaceBranchDTO;
  baseBranch: WorkspaceBranchDTO;
  /** True iff state==open + both branches active. The UI shows a
   *  warning when false explaining why the merge is blocked. */
  mergeable: boolean;
  mergeBlockedReason: string | null;
}

/** Per-PR review thread entry. */
export interface PullRequestCommentDTO {
  id: string;
  pullRequestId: string;
  body: string;
  author: string;
  createdAt: string;
}

export interface CreatePullRequestCommentRequest {
  /** 1..8000 chars, validated server-side. The SQL CHECK enforces
   *  the same bounds — the route validates first to short-circuit
   *  the round-trip with a clean 400 instead of a 500 from the DB. */
  body: string;
}

export interface CreatePullRequestCommentResponse {
  comment: PullRequestCommentDTO;
}

export interface ListPullRequestCommentsResponse {
  comments: PullRequestCommentDTO[];
  hasMore: boolean;
  pagination: { limit: number; offset: number };
}

// ─────────────────────────────────────────────────────────────────
// Pull-request request bodies
// ─────────────────────────────────────────────────────────────────

export interface OpenPullRequestRequest {
  title: string;
  description?: string;
  headBranchId: string;
  baseBranchId: string;
  /** Reserved for the post-MVP auto-merge worker. Persisted today
   *  but no worker acts on it; merges remain manual via the merge
   *  endpoint (familia 3). */
  autoMerge?: boolean;
}

export interface ClosePullRequestRequest {
  reason?: string;
}

/** Empty today. Accepting a request shape keeps the wire stable when
 *  future fields land (e.g. `reopenedReason` for audit). */
export interface ReopenPullRequestRequest {
  /** Reserved. Currently ignored server-side. */
  reopenedReason?: string;
}

// ─────────────────────────────────────────────────────────────────
// Pull-request response shapes
// ─────────────────────────────────────────────────────────────────

export interface OpenPullRequestResponse {
  pullRequest: PullRequestDTO;
}

export interface ListPullRequestsResponse {
  pullRequests: PullRequestDTO[];
  /** Per-state counters across the workspace. Powers the Open/
   *  Closed tabs in PullRequestsView with their counter chips
   *  without a second round-trip per tab. */
  counts: {
    open:   number;
    merged: number;
    closed: number;
  };
  hasMore: boolean;
  pagination: { limit: number; offset: number };
}

export interface PullRequestDetailResponse {
  pullRequest: PullRequestDetailDTO;
}

export interface ClosePullRequestResponse {
  pullRequest: PullRequestDTO;
}

export interface ReopenPullRequestResponse {
  pullRequest: PullRequestDTO;
}

// ─────────────────────────────────────────────────────────────────
// PR diff
// ─────────────────────────────────────────────────────────────────

/**
 * Per-dataset diff entry returned by `compute_pr_diff`. One row per
 * dataset that either side touched. The UI renders one panel per
 * entry in PullRequestDiffView with row-count deltas + a schema
 * change indicator.
 *
 * Field rationale:
 *   · `headRowCount` / `baseRowCount` — what each side would see if
 *     the SDK queried the dataset right now. When a side has no
 *     overlay, the value falls back to the main branch row count
 *     (lazy-COW: branches inherit main until they commit).
 *   · `headHasOverride` / `baseHasOverride` — whether the side
 *     materialised an overlay. Useful in the UI to distinguish
 *     "branch wrote N rows" from "branch inherits N rows from main".
 *   · `schemaDiverged` — placeholder for H1+H2 (per-branch schema).
 *     Always false today; surfaced now so the UI can already render
 *     the warning indicator with no further wire change later.
 */
export interface DatasetDiffDTO {
  datasetId: string;
  datasetName: string;
  headRowCount: number;
  baseRowCount: number;
  headHasOverride: boolean;
  baseHasOverride: boolean;
  schemaDiverged: boolean;
}

export interface PullRequestDiffResponse {
  /** Convenience copy of the PR header so the UI doesn't need a
   *  second round-trip when navigating directly to the diff URL. */
  pullRequest: {
    id: string;
    number: number;
    state: PullRequestState;
    headBranchId: string;
    headBranchName: string;
    baseBranchId: string;
    baseBranchName: string;
  };
  /** One entry per dataset touched on either side. Empty array when
   *  the head branch has no commits yet (still a valid PR — just
   *  nothing to merge). */
  diff: DatasetDiffDTO[];
}

// ─────────────────────────────────────────────────────────────────
// PR cell diff — Phase 4.0
// ─────────────────────────────────────────────────────────────────

/**
 * One entry per cell in the diff between head and base snapshots.
 *
 *   • `added`     — exists on head, not on base.
 *   • `removed`   — exists on base, not on head.
 *   • `modified`  — exists on both, source differs.
 *   • `unchanged` — exists on both, source identical.
 *
 * Cells with stable nbformat 4.5+ ids are matched by id (order-
 * independent). Older notebooks fall back to position-based matching,
 * which can produce noisier diffs but always works.
 *
 * Outputs and execution counts are intentionally NOT diffed — they're
 * machine state, not user intent.
 */
export interface CellDiffEntryDTO {
  kind: 'added' | 'removed' | 'modified' | 'unchanged';
  /** Stable id when available, otherwise `pos:N`. */
  cellId: string;
  cellType: 'code' | 'markdown' | 'raw';
  /** Position in head; null when removed. */
  headIndex: number | null;
  /** Position in base; null when added. */
  baseIndex: number | null;
  /** Source from head; null when removed. */
  headSource: string | null;
  /** Source from base; null when added. */
  baseSource: string | null;
}

export interface PullRequestCellDiffResponse {
  /** Convenience copy of the PR header. */
  pullRequest: {
    id: string;
    number: number;
    state: PullRequestState;
    headBranchId: string;
    headBranchName: string;
    baseBranchId: string;
    baseBranchName: string;
  };
  /** ISO timestamp of the snapshot used for head, or null when the
   *  branch has never been snapshotted. */
  headSnapshotAt: string | null;
  /** Same shape for base. */
  baseSnapshotAt: string | null;
  /** True when at least one side has no snapshot yet — the UI surfaces
   *  guidance to capture one. */
  missingSnapshots: boolean;
  /** Diff entries. Empty when no changes OR when both snapshots are
   *  missing (use `missingSnapshots` to disambiguate). */
  diff: CellDiffEntryDTO[];
}

// ─────────────────────────────────────────────────────────────────
// Manual snapshot — Phase 4.0
// ─────────────────────────────────────────────────────────────────

export interface CaptureCellSnapshotRequest {
  /** Branch to attach the snapshot to. Required even though the
   *  notebook has a currentBranchId — explicit is safer than
   *  implicit when the user wants to snapshot a non-current branch. */
  branchId: string;
  /** Optional — defaults to 'manual'. The API also accepts 'pr_open',
   *  'checkout', 'save_hook', 'merge' for internal callers; for the
   *  manual UI button the default is fine. */
  trigger?: 'manual' | 'pr_open' | 'checkout' | 'save_hook' | 'merge';
}

export interface CaptureCellSnapshotResponse {
  snapshot: {
    id: string;
    notebookId: string;
    branchId: string;
    capturedAt: string;
    capturedBy: string | null;
    trigger: 'manual' | 'pr_open' | 'checkout' | 'save_hook' | 'merge';
    cellCount: number;
    totalSourceChars: number;
  };
}

// ─────────────────────────────────────────────────────────────────
// PR merge
// ─────────────────────────────────────────────────────────────────

/** Body is empty today. Reserved for future fields like
 *  `commitMessage` or `requireUpToDate`. Accepting an explicit
 *  request shape keeps the wire stable when those land. */
export interface MergePullRequestRequest {
  /** Reserved. Currently ignored server-side. */
  commitMessage?: string;
}

/**
 * Result of a successful merge. `pullRequest` carries the canonical
 * post-merge PR row (state='merged', merged_at, etc.); `summary` is
 * the structural breakdown from the RPC the UI can use for an
 * "applied to N datasets" toast.
 */
export interface MergePullRequestResponse {
  pullRequest: PullRequestDTO;
  summary: {
    /** Number of datasets that received commits as part of this
     *  merge. Zero is legal — a PR with no head overlay is a no-op
     *  merge that still flips the state to 'merged' for audit. */
    mergedDatasetCount: number;
    /** UUIDs of the SDK transactions the merge created on the base
     *  branch — one per dataset. Persisted on
     *  `pullRequest.mergeTransactionIds` too; surfaced here for
     *  immediate consumption without a second parse. */
    mergeTransactionIds: string[];
    /** True when the base branch was the workspace's default (main):
     *  the merge wrote to dataset_rows (canonical path). False when
     *  base was another branch: writes went to the overlay. */
    baseWasDefault: boolean;
  };
}

// ─────────────────────────────────────────────────────────────────
// Errors
// ─────────────────────────────────────────────────────────────────

/**
 * Stable error codes the API + UI both match on. Adding a new code
 * is a MINOR bump; renaming or removing one is a MAJOR.
 *
 * Categories:
 *   - Resource: BRANCH_NOT_FOUND, NOTEBOOK_NOT_FOUND, PR_NOT_FOUND
 *   - Validation: BRANCH_NAME_INVALID, BRANCH_NAME_TAKEN, INVALID_INPUT
 *   - Authorization / state: BRANCH_PROTECTED, BRANCH_NOT_ACTIVE,
 *     BRANCH_HAS_OPEN_PRS, BRANCH_HAS_ACTIVE_NOTEBOOKS, WORKSPACE_MISMATCH
 *   - Server-side: INTERNAL_ERROR, HUB_UNREACHABLE
 */
export type BranchErrorCode =
  // Resources
  | 'BRANCH_NOT_FOUND'
  | 'NOTEBOOK_NOT_FOUND'
  | 'PR_NOT_FOUND'
  | 'PARENT_BRANCH_NOT_FOUND'
  // Validation
  | 'BRANCH_NAME_INVALID'
  | 'BRANCH_NAME_TAKEN'
  | 'INVALID_INPUT'
  // State / authz
  | 'BRANCH_PROTECTED'
  | 'BRANCH_NOT_ACTIVE'
  | 'BRANCH_HAS_OPEN_PRS'
  | 'BRANCH_HAS_ACTIVE_NOTEBOOKS'
  | 'WORKSPACE_MISMATCH'
  | 'PR_NOT_OPEN'
  | 'PR_ALREADY_MERGED'
  // Server
  | 'INTERNAL_ERROR'
  | 'HUB_UNREACHABLE';
