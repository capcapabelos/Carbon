// lib/branches/queries.ts
//
// Read-side helpers for branches. Mutations go through RPCs in
// 20260655 (called directly from the route handlers); this module
// owns the SELECT path + the snake_case → DTO transformation so
// every handler returns the same canonical shape.
//
// The queries here use the RLS client (`supabaseRLS`) when available
// — workspace_branches has a SELECT policy gated on
// user_workspace_ids() so reads only return rows the caller can see.

import type { SupabaseClient } from '@supabase/supabase-js';

import { BranchError, translateRpcError } from './errors';
import type {
  BranchState,
  DatasetDiffDTO,
  PullRequestCommentDTO,
  PullRequestDTO,
  PullRequestState,
  WorkspaceBranchDTO,
  WorkspaceBranchDetailDTO,
} from './types';

// ─────────────────────────────────────────────────────────────────
// Row → DTO
// ─────────────────────────────────────────────────────────────────

/** Snake-cased shape coming back from `.select()` against
 *  workspace_branches. Mirrors migration 20260650. */
export interface WorkspaceBranchRow {
  id: string;
  workspace_id: string;
  name: string;
  description: string | null;
  parent_branch_id: string | null;
  state: BranchState;
  is_default: boolean;
  is_protected: boolean;
  head_transaction_id: string | null;
  head_committed_at: string | null;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  merged_at: string | null;
  merged_by: string | null;
  archived_at: string | null;
  archived_by: string | null;
}

export const BRANCH_COLS =
  'id, workspace_id, name, description, parent_branch_id, state, ' +
  'is_default, is_protected, head_transaction_id, head_committed_at, ' +
  'created_at, updated_at, created_by, ' +
  'merged_at, merged_by, archived_at, archived_by';

export function rowToBranch(r: WorkspaceBranchRow): WorkspaceBranchDTO {
  return {
    id:                  r.id,
    workspaceId:         r.workspace_id,
    name:                r.name,
    description:         r.description,
    parentBranchId:      r.parent_branch_id,
    state:               r.state,
    isDefault:           r.is_default,
    isProtected:         r.is_protected,
    headTransactionId:   r.head_transaction_id,
    headCommittedAt:     r.head_committed_at,
    createdAt:           r.created_at,
    updatedAt:           r.updated_at,
    createdBy:           r.created_by,
    mergedAt:            r.merged_at,
    mergedBy:            r.merged_by,
    archivedAt:          r.archived_at,
    archivedBy:          r.archived_by,
  };
}

// ─────────────────────────────────────────────────────────────────
// Single-row + list queries
// ─────────────────────────────────────────────────────────────────

/** Fetch one branch by id. Returns null when RLS hides it
 *  (caller maps to BRANCH_NOT_FOUND for the 404). */
export async function getBranchById(
  db: SupabaseClient,
  id: string,
): Promise<WorkspaceBranchDTO | null> {
  const { data, error } = await db
    .from('workspace_branches')
    .select(BRANCH_COLS)
    .eq('id', id)
    .maybeSingle<WorkspaceBranchRow>();

  if (error) {
    throw new BranchError('INTERNAL_ERROR', `branch lookup failed: ${error.message}`, { cause: error });
  }
  return data ? rowToBranch(data) : null;
}

export interface ListBranchesInput {
  workspaceId: string;
  state?: BranchState;
  search?: string;
  limit?: number;
  offset?: number;
}

export interface ListBranchesPage {
  branches: WorkspaceBranchDTO[];
  hasMore: boolean;
}

/** List branches in a workspace, paginated, with optional state and
 *  name-substring filters. Asks for one extra row beyond `limit` to
 *  compute `hasMore` without a second COUNT round-trip. */
export async function listBranches(
  db: SupabaseClient,
  input: ListBranchesInput,
): Promise<ListBranchesPage> {
  const limit = clampLimit(input.limit ?? 50);
  const offset = Math.max(input.offset ?? 0, 0);

  let q = db
    .from('workspace_branches')
    .select(BRANCH_COLS)
    .eq('workspace_id', input.workspaceId)
    .order('is_default', { ascending: false })   // main first
    .order('updated_at', { ascending: false })
    .range(offset, offset + limit);                // limit+1 rows

  if (input.state) q = q.eq('state', input.state);
  if (input.search && input.search.trim()) {
    // Case-insensitive substring match on name. ILIKE is portable
    // across Supabase tiers; pg_trgm could speed this up later.
    const escaped = input.search.trim().replace(/[%_]/g, (m) => `\\${m}`);
    q = q.ilike('name', `%${escaped}%`);
  }

  const { data, error } = await q.returns<WorkspaceBranchRow[]>();
  if (error) {
    throw new BranchError('INTERNAL_ERROR', `branch list failed: ${error.message}`, { cause: error });
  }

  const list = data ?? [];
  const hasMore = list.length > limit;
  const trimmed = hasMore ? list.slice(0, limit) : list;
  return { branches: trimmed.map(rowToBranch), hasMore };
}

// ─────────────────────────────────────────────────────────────────
// Detail (branch + stats) — used by the 1.3 endpoint
// ─────────────────────────────────────────────────────────────────

export async function getBranchDetail(
  db: SupabaseClient,
  branchId: string,
): Promise<WorkspaceBranchDetailDTO | null> {
  const branch = await getBranchById(db, branchId);
  if (!branch) return null;

  // Five aggregate queries, all small. Could fuse into one CTE
  // later; clarity wins for MVP.
  const [overrides, totals, openHead, openBase, activeNotebooks] = await Promise.all([
    db
      .from('dataset_branch_rows')
      .select('dataset_id', { count: 'exact', head: true })
      .eq('branch_id', branchId),
    db
      .from('dataset_branch_rows')
      .select('row_index', { count: 'exact', head: true })
      .eq('branch_id', branchId),
    db
      .from('pull_requests')
      .select('id', { count: 'exact', head: true })
      .eq('head_branch_id', branchId)
      .eq('state', 'open'),
    db
      .from('pull_requests')
      .select('id', { count: 'exact', head: true })
      .eq('base_branch_id', branchId)
      .eq('state', 'open'),
    db
      .from('notebooks')
      .select('id', { count: 'exact', head: true })
      .eq('current_branch_id', branchId)
      .eq('state', 'active'),
  ]);

  // overrides.count counts rows in dataset_branch_rows for this
  // branch (not distinct datasets) — we need distinct. Workaround:
  // a separate query returning distinct dataset_ids.
  const distinctOverrides = await db
    .from('dataset_branch_rows')
    .select('dataset_id')
    .eq('branch_id', branchId);
  const distinctIds = new Set<string>();
  for (const row of distinctOverrides.data ?? []) {
    distinctIds.add(String((row as { dataset_id: unknown }).dataset_id));
  }

  return {
    ...branch,
    stats: {
      datasetOverrideCount:    distinctIds.size,
      totalRowsInOverlays:     totals.count ?? 0,
      openPullRequestsAsHead:  openHead.count ?? 0,
      openPullRequestsAsBase:  openBase.count ?? 0,
      activeNotebookCount:     activeNotebooks.count ?? 0,
    },
  };
  // Mark `overrides` as intentionally unused — first count() call
  // fed the type pipeline + we use distinctIds for the canonical value.
  void overrides;
}

// ─────────────────────────────────────────────────────────────────
// Pull-request row → DTO
// ─────────────────────────────────────────────────────────────────
//
// The list query joins workspace_branches twice (head + base) so
// the response includes the branch names without an N+1. PostgREST
// supports the embed via `head_branch:workspace_branches!head_branch_id(name)`
// — the row shape below reflects that.

export interface PullRequestRow {
  id: string;
  workspace_id: string;
  number: number;
  title: string;
  description: string | null;
  state: PullRequestState;
  auto_merge: boolean;
  head_branch_id: string;
  base_branch_id: string;
  head_snapshot_at: string;
  merged_at: string | null;
  merged_by: string | null;
  merge_transaction_ids: string[] | null;
  closed_at: string | null;
  closed_by: string | null;
  closed_reason: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  // Joined embeds
  head_branch: { name: string } | null;
  base_branch: { name: string } | null;
}

/** PostgREST select string with both branch-name embeds. The
 *  `!head_branch_id` / `!base_branch_id` disambiguators are needed
 *  because workspace_branches is referenced twice from the same
 *  table. */
export const PR_COLS_WITH_BRANCH_NAMES =
  'id, workspace_id, number, title, description, state, auto_merge, ' +
  'head_branch_id, base_branch_id, head_snapshot_at, ' +
  'merged_at, merged_by, merge_transaction_ids, ' +
  'closed_at, closed_by, closed_reason, ' +
  'created_by, created_at, updated_at, ' +
  'head_branch:workspace_branches!head_branch_id(name), ' +
  'base_branch:workspace_branches!base_branch_id(name)';

export function rowToPullRequest(r: PullRequestRow): PullRequestDTO {
  return {
    id:                  r.id,
    workspaceId:         r.workspace_id,
    number:              r.number,
    title:               r.title,
    description:         r.description,
    state:               r.state,
    autoMerge:           r.auto_merge,
    headBranchId:        r.head_branch_id,
    headBranchName:      r.head_branch?.name ?? '',
    baseBranchId:        r.base_branch_id,
    baseBranchName:      r.base_branch?.name ?? '',
    headSnapshotAt:      r.head_snapshot_at,
    mergedAt:            r.merged_at,
    mergedBy:            r.merged_by,
    mergeTransactionIds: r.merge_transaction_ids,
    closedAt:            r.closed_at,
    closedBy:            r.closed_by,
    closedReason:        r.closed_reason,
    createdBy:           r.created_by,
    createdAt:           r.created_at,
    updatedAt:           r.updated_at,
  };
}

// ─────────────────────────────────────────────────────────────────
// PR single-row queries
// ─────────────────────────────────────────────────────────────────

/** Look up a PR by its per-workspace number. Returns null when RLS
 *  hides it or no PR matches. The workspace filter is implicit in
 *  RLS — the (workspace_id, number) pair is unique per the table
 *  constraint, so a single number can match at most one row a
 *  workspace member can see. */
export async function getPullRequestByNumber(
  db: SupabaseClient,
  workspaceId: string,
  number: number,
): Promise<PullRequestDTO | null> {
  const { data, error } = await db
    .from('pull_requests')
    .select(PR_COLS_WITH_BRANCH_NAMES)
    .eq('workspace_id', workspaceId)
    .eq('number', number)
    .maybeSingle<PullRequestRow>();

  if (error) {
    throw new BranchError(
      'INTERNAL_ERROR',
      `pull_request lookup failed: ${error.message}`,
      { cause: error },
    );
  }
  return data ? rowToPullRequest(data) : null;
}

/** Look up a PR by its UUID. Used by handlers that just received an
 *  RPC return row and want to re-fetch with branch-name embeds. */
export async function getPullRequestById(
  db: SupabaseClient,
  id: string,
): Promise<PullRequestDTO | null> {
  const { data, error } = await db
    .from('pull_requests')
    .select(PR_COLS_WITH_BRANCH_NAMES)
    .eq('id', id)
    .maybeSingle<PullRequestRow>();

  if (error) {
    throw new BranchError(
      'INTERNAL_ERROR',
      `pull_request lookup failed: ${error.message}`,
      { cause: error },
    );
  }
  return data ? rowToPullRequest(data) : null;
}

// ─────────────────────────────────────────────────────────────────
// PR list with filters + workspace counts
// ─────────────────────────────────────────────────────────────────

export interface ListPullRequestsInput {
  workspaceId: string;
  state?: PullRequestState;
  author?: string;            // clerk user_id
  headBranchId?: string;
  baseBranchId?: string;
  search?: string;            // title substring
  limit?: number;
  offset?: number;
}

export interface ListPullRequestsPage {
  pullRequests: PullRequestDTO[];
  hasMore: boolean;
}

export async function listPullRequests(
  db: SupabaseClient,
  input: ListPullRequestsInput,
): Promise<ListPullRequestsPage> {
  const limit = clampLimit(input.limit ?? 50);
  const offset = Math.max(input.offset ?? 0, 0);

  let q = db
    .from('pull_requests')
    .select(PR_COLS_WITH_BRANCH_NAMES)
    .eq('workspace_id', input.workspaceId)
    .order('created_at', { ascending: false })
    .range(offset, offset + limit);

  if (input.state)        q = q.eq('state', input.state);
  if (input.author)       q = q.eq('created_by', input.author);
  if (input.headBranchId) q = q.eq('head_branch_id', input.headBranchId);
  if (input.baseBranchId) q = q.eq('base_branch_id', input.baseBranchId);
  if (input.search && input.search.trim()) {
    const escaped = input.search.trim().replace(/[%_]/g, (m) => `\\${m}`);
    q = q.ilike('title', `%${escaped}%`);
  }

  const { data, error } = await q.returns<PullRequestRow[]>();
  if (error) {
    throw new BranchError(
      'INTERNAL_ERROR',
      `pull_request list failed: ${error.message}`,
      { cause: error },
    );
  }

  const list = data ?? [];
  const hasMore = list.length > limit;
  const trimmed = hasMore ? list.slice(0, limit) : list;
  return { pullRequests: trimmed.map(rowToPullRequest), hasMore };
}

/** Aggregated counts of PRs by state for one workspace. Powers the
 *  Open / Merged / Closed tab counters in the UI. Single round-trip;
 *  the result is independent of any filters the list call applies. */
export async function pullRequestCountsByState(
  db: SupabaseClient,
  workspaceId: string,
): Promise<{ open: number; merged: number; closed: number }> {
  // PostgREST doesn't have a native GROUP BY surface; we issue
  // three head:true counts in parallel. Each is O(idx-scan) on
  // idx_pull_requests_workspace_state (migration 20260654).
  const [openRes, mergedRes, closedRes] = await Promise.all([
    db.from('pull_requests')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspaceId)
      .eq('state', 'open'),
    db.from('pull_requests')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspaceId)
      .eq('state', 'merged'),
    db.from('pull_requests')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspaceId)
      .eq('state', 'closed'),
  ]);

  return {
    open:   openRes.count   ?? 0,
    merged: mergedRes.count ?? 0,
    closed: closedRes.count ?? 0,
  };
}

// ─────────────────────────────────────────────────────────────────
// PR diff (RPC wrapper)
// ─────────────────────────────────────────────────────────────────
//
// `compute_pr_diff` is a STABLE SECURITY DEFINER function that
// returns one row per dataset either branch touched. The PostgREST
// RPC interface returns these as a JSON array; we map each row into
// the camelCase DTO the UI consumes.
//
// Read-only, no FOR UPDATE, safe to call from any authenticated path.

interface ComputePrDiffRow {
  dataset_id:        string;
  dataset_name:      string;
  head_row_count:    number;
  base_row_count:    number;
  head_has_override: boolean;
  base_has_override: boolean;
  schema_diverged:   boolean;
}

export async function computePullRequestDiff(
  db: SupabaseClient,
  prId: string,
): Promise<DatasetDiffDTO[]> {
  const { data, error } = await db.rpc('compute_pr_diff', { p_pr_id: prId });

  if (error) throw translateRpcError(error);

  // RPC returns TABLE → PostgREST sends an array. supabase-js's
  // generic typing collapses RPC returns to `unknown` here; we cast
  // to the row shape after the runtime check.
  const rows = (Array.isArray(data) ? data : []) as ComputePrDiffRow[];

  return rows.map((r) => ({
    datasetId:       r.dataset_id,
    datasetName:     r.dataset_name,
    headRowCount:    r.head_row_count,
    baseRowCount:    r.base_row_count,
    headHasOverride: r.head_has_override,
    baseHasOverride: r.base_has_override,
    schemaDiverged:  r.schema_diverged,
  }));
}

// ─────────────────────────────────────────────────────────────────
// PR comments
// ─────────────────────────────────────────────────────────────────

interface PullRequestCommentRow {
  id:              string;
  pull_request_id: string;
  workspace_id:    string;
  body:            string;
  author:          string;
  created_at:      string;
}

const COMMENT_COLS =
  'id, pull_request_id, workspace_id, body, author, created_at';

function rowToComment(r: PullRequestCommentRow): PullRequestCommentDTO {
  return {
    id:            r.id,
    pullRequestId: r.pull_request_id,
    body:          r.body,
    author:        r.author,
    createdAt:     r.created_at,
  };
}

export interface ListPullRequestCommentsInput {
  pullRequestId: string;
  limit?:        number;
  offset?:       number;
}

export interface ListPullRequestCommentsPage {
  comments: PullRequestCommentDTO[];
  hasMore:  boolean;
}

/** List comments for one PR, oldest-first to match a natural review-
 *  thread reading order. Pagination via limit+1 sentinel; the SQL
 *  index `idx_pull_request_comments_pr_created` covers the sort. */
export async function listPullRequestComments(
  db: SupabaseClient,
  input: ListPullRequestCommentsInput,
): Promise<ListPullRequestCommentsPage> {
  const limit = clampLimit(input.limit ?? 50);
  const offset = Math.max(input.offset ?? 0, 0);

  const { data, error } = await db
    .from('pull_request_comments')
    .select(COMMENT_COLS)
    .eq('pull_request_id', input.pullRequestId)
    .order('created_at', { ascending: true })
    .range(offset, offset + limit)
    .returns<PullRequestCommentRow[]>();

  if (error) {
    throw new BranchError(
      'INTERNAL_ERROR',
      `pull_request_comments list failed: ${error.message}`,
      { cause: error },
    );
  }

  const list = data ?? [];
  const hasMore = list.length > limit;
  const trimmed = hasMore ? list.slice(0, limit) : list;
  return { comments: trimmed.map(rowToComment), hasMore };
}

/** Insert one comment. The PR table has deny-write RLS so this MUST
 *  be called with `supabaseAdmin`. Tenancy / state / authz are the
 *  caller's responsibility — by the time we get here the route has
 *  already verified the PR exists in the workspace. */
export async function insertPullRequestComment(
  db: SupabaseClient,
  input: {
    pullRequestId: string;
    workspaceId:   string;
    body:          string;
    author:        string;
  },
): Promise<PullRequestCommentDTO> {
  const { data, error } = await db
    .from('pull_request_comments')
    .insert({
      pull_request_id: input.pullRequestId,
      workspace_id:    input.workspaceId,
      body:            input.body,
      author:          input.author,
    })
    .select(COMMENT_COLS)
    .single<PullRequestCommentRow>();

  if (error) {
    throw new BranchError(
      'INTERNAL_ERROR',
      `pull_request_comment insert failed: ${error.message}`,
      { cause: error },
    );
  }
  if (!data) {
    throw new BranchError(
      'INTERNAL_ERROR',
      'pull_request_comment insert returned no row',
    );
  }
  return rowToComment(data);
}

// ─────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────

const MAX_LIMIT = 200;

function clampLimit(n: number): number {
  if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) return 50;
  return Math.min(n, MAX_LIMIT);
}
