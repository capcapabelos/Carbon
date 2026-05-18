// app/api/notebooks/[id]/pull-requests/route.ts
//
// POST /api/notebooks/:id/pull-requests  → 200 { pullRequest }
//   Body: {
//     title: string,                  // 1..280 chars
//     description?: string,           // free text
//     headBranchId: string,           // ≠ baseBranchId
//     baseBranchId: string,
//     autoMerge?: boolean,            // reserved; no worker acts on it MVP
//   }
//   Opens a new PR. The per-workspace number is allocated atomically
//   under FOR UPDATE inside open_pull_request (RPC). Both branches
//   must exist in the notebook's workspace and be active. State
//   machine starts at 'open'.
//
// GET  /api/notebooks/:id/pull-requests  → 200 { pullRequests, counts, hasMore, pagination }
//   Query: ?state=open|merged|closed (default 'open'),
//          ?author=<clerkUserId>,
//          ?headBranchId=<uuid>, ?baseBranchId=<uuid>,
//          ?search=<title-substring>,
//          ?limit=<1..200>, ?offset=<>=0>.
//   The `counts` object surfaces aggregate per-state counters for
//   the UI's tab counters in PullRequestsView (open/merged/closed
//   chips), independent of the active filter.

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

import { branchErrorResponse } from '@/lib/branches/api-error';
import { BranchError, translateRpcError } from '@/lib/branches/errors';
import {
  getPullRequestById,
  listPullRequests,
  pullRequestCountsByState,
} from '@/lib/branches/queries';
import { resolveNotebookForBranches } from '@/lib/branches/resolveNotebook';
import type {
  ListPullRequestsResponse,
  OpenPullRequestRequest,
  OpenPullRequestResponse,
  PullRequestState,
} from '@/lib/branches/types';
import { captureSnapshot } from '@/lib/notebooks/cellSnapshots';
import { getNotebookById } from '@/lib/notebooks/queries';

const MAX_TITLE_BYTES = 280;
const MAX_DESCRIPTION_BYTES = 16_000;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ALLOWED_STATES = new Set<PullRequestState>(['open', 'merged', 'closed']);

// ─────────────────────────────────────────────────────────────────
// POST — open
// ─────────────────────────────────────────────────────────────────

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id: notebookId } = await params;
    if (!notebookId) {
      return NextResponse.json(
        { error: 'INVALID_INPUT', message: 'notebook id is required' },
        { status: 400 },
      );
    }

    let body: OpenPullRequestRequest;
    try {
      body = (await req.json()) as OpenPullRequestRequest;
    } catch {
      return NextResponse.json(
        { error: 'INVALID_INPUT', message: 'body is not valid JSON' },
        { status: 400 },
      );
    }

    const title = typeof body?.title === 'string' ? body.title.trim() : '';
    if (!title) {
      return NextResponse.json(
        { error: 'INVALID_INPUT', message: 'title is required' },
        { status: 400 },
      );
    }
    if (Buffer.byteLength(title, 'utf-8') > MAX_TITLE_BYTES) {
      return NextResponse.json(
        { error: 'INVALID_INPUT', message: `title exceeds ${MAX_TITLE_BYTES} bytes` },
        { status: 400 },
      );
    }

    const description = typeof body?.description === 'string'
      ? body.description.trim().slice(0, MAX_DESCRIPTION_BYTES)
      : null;

    const headBranchId = typeof body?.headBranchId === 'string' ? body.headBranchId.trim() : '';
    const baseBranchId = typeof body?.baseBranchId === 'string' ? body.baseBranchId.trim() : '';
    if (!UUID_RE.test(headBranchId)) {
      return NextResponse.json(
        { error: 'INVALID_INPUT', message: 'headBranchId must be a UUID' },
        { status: 400 },
      );
    }
    if (!UUID_RE.test(baseBranchId)) {
      return NextResponse.json(
        { error: 'INVALID_INPUT', message: 'baseBranchId must be a UUID' },
        { status: 400 },
      );
    }
    if (headBranchId === baseBranchId) {
      return NextResponse.json(
        { error: 'INVALID_INPUT', message: 'head and base branches must differ' },
        { status: 400 },
      );
    }

    const autoMerge = body?.autoMerge === true;

    try {
      const nb = await resolveNotebookForBranches(supabaseRLS, notebookId, ctx);

      const { data: rpcRow, error: rpcErr } = await supabaseAdmin
        .rpc('open_pull_request', {
          p_workspace_id:   nb.workspaceId,
          p_title:          title,
          p_description:    description,
          p_head_branch_id: headBranchId,
          p_base_branch_id: baseBranchId,
          p_auto_merge:     autoMerge,
          p_actor:          nb.actor,
        })
        .single<{ id: string }>();

      if (rpcErr) throw translateRpcError(rpcErr);
      if (!rpcRow?.id) {
        throw new BranchError('INTERNAL_ERROR', 'open_pull_request returned no row');
      }

      // Re-fetch with branch-name embeds for the canonical DTO.
      // Cheap (PK lookup + 2 joins) and keeps the response shape
      // consistent with /list and /detail endpoints.
      const pullRequest = await getPullRequestById(supabaseRLS, rpcRow.id);
      if (!pullRequest) {
        throw new BranchError(
          'INTERNAL_ERROR',
          'PR was created but could not be re-fetched',
        );
      }

      // Phase 4.0 — auto-snapshot head + base for the cell-diff path.
      // Best-effort: if the .ipynb can't be read (server stopped,
      // missing file, etc.), the PR creation succeeded so we don't
      // fail the request. The user can manually snapshot later from
      // the diff tab's "Capture snapshot" affordance.
      try {
        const notebook = await getNotebookById(supabaseRLS, notebookId);
        if (notebook.path) {
          await Promise.allSettled([
            captureSnapshot(supabaseAdmin, {
              notebookId,
              branchId: pullRequest.headBranchId,
              actorClerkId: nb.actor,
              notebookPath: notebook.path,
              trigger: 'pr_open',
            }),
            captureSnapshot(supabaseAdmin, {
              notebookId,
              branchId: pullRequest.baseBranchId,
              actorClerkId: nb.actor,
              notebookPath: notebook.path,
              trigger: 'pr_open',
            }),
          ]);
        }
      } catch (snapErr) {
        // Logged for observability; never fails the response.
        // eslint-disable-next-line no-console
        console.warn('[pull-requests/POST] auto-snapshot skipped', {
          notebookId,
          prId: pullRequest.id,
          err: snapErr instanceof Error ? snapErr.message : String(snapErr),
        });
      }

      const res: OpenPullRequestResponse = { pullRequest };
      return NextResponse.json(res, { status: 200 });
    } catch (err) {
      return branchErrorResponse(err);
    }
  });
}

// ─────────────────────────────────────────────────────────────────
// GET — list with filters + workspace counts
// ─────────────────────────────────────────────────────────────────

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { id: notebookId } = await params;
    if (!notebookId) {
      return NextResponse.json(
        { error: 'INVALID_INPUT', message: 'notebook id is required' },
        { status: 400 },
      );
    }

    const url = new URL(req.url);
    const stateParam = url.searchParams.get('state') ?? 'open';
    if (!ALLOWED_STATES.has(stateParam as PullRequestState)) {
      return NextResponse.json(
        {
          error: 'INVALID_INPUT',
          message: `state must be one of ${[...ALLOWED_STATES].join('|')}`,
        },
        { status: 400 },
      );
    }
    const state = stateParam as PullRequestState;

    const author = (url.searchParams.get('author') ?? '').trim() || undefined;
    const headBranchId = (url.searchParams.get('headBranchId') ?? '').trim() || undefined;
    const baseBranchId = (url.searchParams.get('baseBranchId') ?? '').trim() || undefined;
    const search = (url.searchParams.get('search') ?? '').trim() || undefined;
    const limit = parsePositiveInt(url.searchParams.get('limit'), 50, 200);
    const offset = parsePositiveInt(url.searchParams.get('offset'), 0, Number.MAX_SAFE_INTEGER);

    if (headBranchId && !UUID_RE.test(headBranchId)) {
      return NextResponse.json(
        { error: 'INVALID_INPUT', message: 'headBranchId must be a UUID' },
        { status: 400 },
      );
    }
    if (baseBranchId && !UUID_RE.test(baseBranchId)) {
      return NextResponse.json(
        { error: 'INVALID_INPUT', message: 'baseBranchId must be a UUID' },
        { status: 400 },
      );
    }

    try {
      const nb = await resolveNotebookForBranches(supabaseRLS, notebookId, ctx);

      // List + counts in parallel — independent queries, both
      // small (counts use head:true + the partial idx from
      // 20260654's idx_pull_requests_workspace_state).
      const [page, counts] = await Promise.all([
        listPullRequests(supabaseRLS, {
          workspaceId: nb.workspaceId,
          state,
          author,
          headBranchId,
          baseBranchId,
          search,
          limit,
          offset,
        }),
        pullRequestCountsByState(supabaseRLS, nb.workspaceId),
      ]);

      const res: ListPullRequestsResponse = {
        pullRequests: page.pullRequests,
        counts,
        hasMore:      page.hasMore,
        pagination:   { limit, offset },
      };
      return NextResponse.json(res, { status: 200 });
    } catch (err) {
      return branchErrorResponse(err);
    }
  });
}

// ─────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────

function parsePositiveInt(raw: string | null, fallback: number, max: number): number {
  if (raw === null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0) return fallback;
  return Math.min(n, max);
}
