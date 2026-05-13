// app/api/notebooks/[id]/lab/files/route.ts
//
// File proxy routes for the ML Wizard's kernel-proactive scaffold step.
//
// GET  /api/notebooks/:id/lab/files?path=<relPath>
//   → Read a text file from the user's named-server filesystem.
//   → Returns { content: string } on success, 404 if not found.
//
// POST /api/notebooks/:id/lab/files
//   → Body: { path: string; content: string }
//   → Write (create-or-overwrite) a text file in the user's named-
//     server filesystem. Returns 204 on success.
//
// Both routes auth with requirePermission('write') — reading/writing
// files in someone else's workspace is a write-level operation.
// The Hub service token proxies the call with access:servers scope.

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import {
  readUserNotebookFile,
  writeUserNotebookFile,
} from '@/lib/notebooks/jupyterContents';
import { HubNotFoundError } from '@/lib/notebooks/jupyterContents.errors';
import { auth } from '@clerk/nextjs/server';

// ─────────────────────────────────────────────────────────────────
// GET — read file
// ─────────────────────────────────────────────────────────────────

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id: notebookId } = await params;
    const path = request.nextUrl.searchParams.get('path');

    if (!notebookId || !path) {
      return NextResponse.json(
        { error: 'notebook_id_and_path_required' },
        { status: 400 },
      );
    }

    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
    }

    try {
      const content = await readUserNotebookFile({
        clerkUserId: userId,
        notebookId,
        path,
      });
      return NextResponse.json({ content });
    } catch (err) {
      if (err instanceof HubNotFoundError) {
        return NextResponse.json({ error: 'file_not_found' }, { status: 404 });
      }
      console.error('[lab/files GET] error:', err);
      return NextResponse.json({ error: 'hub_error' }, { status: 502 });
    }
  });
}

// ─────────────────────────────────────────────────────────────────
// POST — write file
// ─────────────────────────────────────────────────────────────────

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id: notebookId } = await params;

    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
    }

    let body: { path?: string; content?: string };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    const { path, content } = body;
    if (!notebookId || !path || typeof content !== 'string') {
      return NextResponse.json(
        { error: 'path_and_content_required' },
        { status: 400 },
      );
    }

    try {
      await writeUserNotebookFile({ clerkUserId: userId, notebookId, path, content });
      return new NextResponse(null, { status: 204 });
    } catch (err) {
      console.error('[lab/files POST] error:', err);
      return NextResponse.json({ error: 'hub_error' }, { status: 502 });
    }
  });
}
