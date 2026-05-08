// app/api/notebooks/[id]/branches/route.ts
//
// POST /api/notebooks/:id/branches  → 200 { branch }
//   Body: { name: string, description?: string, parentBranchId?: string }
//   Creates a workspace-level branch, forking from `parentBranchId`
//   (or the workspace's `main` if omitted). Lazy COW — no rows
//   copied; the branch starts empty and accrues overrides only on
//   the first commit.
//
// GET  /api/notebooks/:id/branches  → 200 { branches, currentBranchId, hasMore, pagination }
//   Query: ?state=active|merged|archived (default 'active'),
//          ?search=<substring>, ?limit=<1..200>, ?offset=<>=0>.
//   Returns the list of branches in the notebook's workspace plus
//   the notebook's currently checked-out branch id (so the UI can
//   mark the active row without a second round-trip).
//
// Auth model: Clerk session via requirePermission('write') for POST,
// requirePermission('view') for GET. The notebook tenancy gate
// (workspace_id mismatch) lives in resolveNotebookForBranches.

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

import { branchErrorResponse } from '@/lib/branches/api-error';
import { BranchError, translateRpcError } from '@/lib/branches/errors';
import { listBranches, rowToBranch, type WorkspaceBranchRow } from '@/lib/branches/queries';
import { resolveNotebookForBranches } from '@/lib/branches/resolveNotebook';
import type {
  CreateBranchRequest,
  CreateBranchResponse,
  ListBranchesResponse,
} from '@/lib/branches/types';

const MAX_NAME_BYTES = 200;
const MAX_DESCRIPTION_BYTES = 4000;

// Mirrors the SQL CHECK in 20260650 — we reject early so the user
// gets a clean 400 instead of a 500 from the constraint violation.
const NAME_RE = /^[A-Za-z0-9._/-]+$/;

const ALLOWED_STATES = new Set(['active', 'merged', 'archived']);

// ─────────────────────────────────────────────────────────────────
// POST — create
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

    let body: CreateBranchRequest;
    try {
      body = (await req.json()) as CreateBranchRequest;
    } catch {
      return NextResponse.json(
        { error: 'INVALID_INPUT', message: 'body is not valid JSON' },
        { status: 400 },
      );
    }

    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    if (!name) {
      return NextResponse.json(
        { error: 'INVALID_INPUT', message: 'name is required' },
        { status: 400 },
      );
    }
    if (Buffer.byteLength(name, 'utf-8') > MAX_NAME_BYTES) {
      return NextResponse.json(
        { error: 'BRANCH_NAME_INVALID', message: `name exceeds ${MAX_NAME_BYTES} bytes` },
        { status: 400 },
      );
    }
    if (!NAME_RE.test(name)) {
      return NextResponse.json(
        {
          error: 'BRANCH_NAME_INVALID',
          message: 'name must match [A-Za-z0-9._/-]+',
        },
        { status: 400 },
      );
    }

    const description = typeof body?.description === 'string'
      ? body.description.trim().slice(0, MAX_DESCRIPTION_BYTES)
      : null;

    const parentBranchId = typeof body?.parentBranchId === 'string'
      ? body.parentBranchId.trim() || null
      : null;

    try {
      // Resolve notebook + workspace tenancy. Throws BranchError
      // (NOTEBOOK_NOT_FOUND / WORKSPACE_MISMATCH) which the catch
      // below maps to HTTP. Reads via RLS so a notebook the user
      // can't see returns 404 cleanly.
      const nb = await resolveNotebookForBranches(supabaseRLS, notebookId, ctx);

      // Mutation goes through service-role + the SQL RPC. The RPC
      // owns all the invariant checks (parent active, name unique,
      // workspace match) under FOR UPDATE locks.
      const { data, error } = await supabaseAdmin
        .rpc('create_workspace_branch', {
          p_workspace_id:     nb.workspaceId,
          p_name:             name,
          p_parent_branch_id: parentBranchId,
          p_description:      description,
          p_actor:            nb.actor,
        })
        .single<WorkspaceBranchRow>();

      if (error) throw translateRpcError(error);
      if (!data) {
        throw new BranchError(
          'INTERNAL_ERROR',
          'create_workspace_branch returned no row',
        );
      }

      const res: CreateBranchResponse = { branch: rowToBranch(data) };
      return NextResponse.json(res, { status: 200 });
    } catch (err) {
      return branchErrorResponse(err);
    }
  });
}

// ─────────────────────────────────────────────────────────────────
// GET — list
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
    const stateParam = url.searchParams.get('state') ?? 'active';
    if (!ALLOWED_STATES.has(stateParam)) {
      return NextResponse.json(
        {
          error: 'INVALID_INPUT',
          message: `state must be one of ${[...ALLOWED_STATES].join('|')}`,
        },
        { status: 400 },
      );
    }
    const state = stateParam as 'active' | 'merged' | 'archived';

    const search = (url.searchParams.get('search') ?? '').trim();
    const limit = parsePositiveInt(url.searchParams.get('limit'), 50, 200);
    const offset = parsePositiveInt(url.searchParams.get('offset'), 0, Number.MAX_SAFE_INTEGER);

    try {
      const nb = await resolveNotebookForBranches(supabaseRLS, notebookId, ctx);

      const page = await listBranches(supabaseRLS, {
        workspaceId: nb.workspaceId,
        state,
        search: search || undefined,
        limit,
        offset,
      });

      const res: ListBranchesResponse = {
        branches:        page.branches,
        currentBranchId: nb.currentBranchId,
        hasMore:         page.hasMore,
        pagination:      { limit, offset },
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
