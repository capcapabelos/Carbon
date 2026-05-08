// app/api/notebooks/[id]/pull-requests/[prNumber]/comments/route.ts
//
// POST /api/notebooks/:id/pull-requests/:prNumber/comments
//   Body: { body: string }   1..8000 chars after trim
//   → 200 { comment }
//   Permission: write.
//
// GET  /api/notebooks/:id/pull-requests/:prNumber/comments
//   Query: ?limit=<1..200>&offset=<>=0>
//   → 200 { comments, hasMore, pagination }
//   Permission: view.
//
// Comments form a single ordered list per PR — oldest-first, no
// threading (post-MVP). Comments on terminal-state PRs (merged /
// closed) are intentionally allowed: post-mortem discussion is a
// real review use case and matches GitHub's behaviour.
//
// The pull_request_comments table has a deny-write RLS policy, so
// the INSERT must go through supabaseAdmin. Reads run through
// supabaseRLS — the SELECT policy gates by user_workspace_ids().

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

import { branchErrorResponse } from '@/lib/branches/api-error';
import {
  insertPullRequestComment,
  listPullRequestComments,
} from '@/lib/branches/queries';
import {
  resolveNotebookForBranches,
  resolvePullRequestInNotebook,
} from '@/lib/branches/resolveNotebook';
import type {
  CreatePullRequestCommentRequest,
  CreatePullRequestCommentResponse,
  ListPullRequestCommentsResponse,
} from '@/lib/branches/types';

// SQL CHECK is `char_length(body) BETWEEN 1 AND 8000`. We mirror
// it server-side so a too-long body returns a clean 400 instead of
// a confused 500 from the DB constraint.
const MAX_BODY_CHARS = 8000;

// ─────────────────────────────────────────────────────────────────
// POST — add a comment
// ─────────────────────────────────────────────────────────────────

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; prNumber: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id: notebookId, prNumber } = await params;
    if (!notebookId || !prNumber) {
      return NextResponse.json(
        { error: 'INVALID_INPUT', message: 'notebookId and prNumber are required' },
        { status: 400 },
      );
    }

    let body: CreatePullRequestCommentRequest;
    try {
      body = (await req.json()) as CreatePullRequestCommentRequest;
    } catch {
      return NextResponse.json(
        { error: 'INVALID_INPUT', message: 'body is not valid JSON' },
        { status: 400 },
      );
    }

    const text = typeof body?.body === 'string' ? body.body.trim() : '';
    if (!text) {
      return NextResponse.json(
        { error: 'INVALID_INPUT', message: 'body is required' },
        { status: 400 },
      );
    }
    if (text.length > MAX_BODY_CHARS) {
      return NextResponse.json(
        { error: 'INVALID_INPUT', message: `body exceeds ${MAX_BODY_CHARS} chars` },
        { status: 400 },
      );
    }

    try {
      const nb = await resolveNotebookForBranches(supabaseRLS, notebookId, ctx);
      const pr = await resolvePullRequestInNotebook(supabaseRLS, prNumber, nb);

      const comment = await insertPullRequestComment(supabaseAdmin, {
        pullRequestId: pr.id,
        workspaceId:   nb.workspaceId,
        body:          text,
        author:        nb.actor,
      });

      const res: CreatePullRequestCommentResponse = { comment };
      return NextResponse.json(res, { status: 200 });
    } catch (err) {
      return branchErrorResponse(err);
    }
  });
}

// ─────────────────────────────────────────────────────────────────
// GET — list comments
// ─────────────────────────────────────────────────────────────────

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; prNumber: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { id: notebookId, prNumber } = await params;
    if (!notebookId || !prNumber) {
      return NextResponse.json(
        { error: 'INVALID_INPUT', message: 'notebookId and prNumber are required' },
        { status: 400 },
      );
    }

    const url = new URL(req.url);
    const limit = parsePositiveInt(url.searchParams.get('limit'), 50, 200);
    const offset = parsePositiveInt(url.searchParams.get('offset'), 0, Number.MAX_SAFE_INTEGER);

    try {
      const nb = await resolveNotebookForBranches(supabaseRLS, notebookId, ctx);
      const pr = await resolvePullRequestInNotebook(supabaseRLS, prNumber, nb);

      const page = await listPullRequestComments(supabaseRLS, {
        pullRequestId: pr.id,
        limit,
        offset,
      });

      const res: ListPullRequestCommentsResponse = {
        comments:   page.comments,
        hasMore:    page.hasMore,
        pagination: { limit, offset },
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
