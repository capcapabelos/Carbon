// app/api/notebooks/[id]/route.ts
//
// Notebook detail — get / patch / delete (soft-archive by default).
//
// GET    /api/notebooks/:id            → { notebook }
// PATCH  /api/notebooks/:id            body: { name?, description?, tags?, metadata? }
//                                       also accepts { lastOpenedAt: 'now' } from the client
//                                       when it opens the iframe — we set it to now() server-side.
//                                       → { notebook }
// DELETE /api/notebooks/:id            → { notebook } (state='archived')
// DELETE /api/notebooks/:id?hard=1     → 204 (hard delete; rare)

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  archiveNotebook,
  deleteNotebook,
  getNotebookById,
  notebookErrorResponse,
  unarchiveNotebook,
  updateNotebook,
  validateNotebookName,
} from '@/lib/notebooks';
import { deleteNotebookFile } from '@/lib/notebooks/jupyterContents';
import { HubError } from '@/lib/notebooks/jupyterContents.errors';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { id } = await params;
    if (!id) return NextResponse.json({ error: 'id_required' }, { status: 400 });

    try {
      const notebook = await getNotebookById(supabaseRLS, id);
      return NextResponse.json({ notebook });
    } catch (err) {
      return notebookErrorResponse(err);
    }
  });
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id } = await params;
    if (!id) return NextResponse.json({ error: 'id_required' }, { status: 400 });

    let body: any;
    try { body = await request.json(); } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    try {
      const patch: Parameters<typeof updateNotebook>[2] = {};
      if (body?.name !== undefined)        patch.name = validateNotebookName(body.name);
      if (body?.description !== undefined) patch.description = body.description === null ? null : String(body.description);
      if (Array.isArray(body?.tags))       patch.tags = body.tags.filter((t: unknown): t is string => typeof t === 'string');
      if (body?.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata)) {
        patch.metadata = body.metadata as Record<string, unknown>;
      }
      // The client sends `lastOpenedAt: 'now'` when it mounts the iframe;
      // we authoritatively timestamp on the server.
      if (body?.lastOpenedAt === 'now')   patch.lastOpenedAt = new Date().toISOString();
      if (body?.lastExecutedAt === 'now') patch.lastExecutedAt = new Date().toISOString();

      // Unarchive shortcut: { state: 'active' } on PATCH revives a row.
      if (body?.state === 'active') {
        const restored = await unarchiveNotebook(supabaseRLS, id);
        if (Object.keys(patch).length === 0) {
          return NextResponse.json({ notebook: restored });
        }
      }

      const notebook = await updateNotebook(supabaseRLS, id, patch);
      return NextResponse.json({ notebook });
    } catch (err) {
      return notebookErrorResponse(err);
    }
  });
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id } = await params;
    if (!id) return NextResponse.json({ error: 'id_required' }, { status: 400 });

    const hard = request.nextUrl.searchParams.get('hard') === '1';

    try {
      if (hard) {
        // Capture path + creator BEFORE the row vanishes — we need
        // both to drive the FS cleanup below.
        let notebookPath: string | null = null;
        let createdBy: string | null = null;
        try {
          const existing = await getNotebookById(supabaseRLS, id);
          notebookPath = existing.path;
          createdBy = existing.createdBy ?? ctx.userId;
        } catch {
          // Already gone or RLS-hidden; the DB delete will be a no-op
          // and we have nothing to clean up on disk.
        }

        await deleteNotebook(supabaseRLS, id);

        // Best-effort FS cleanup. If the user-server isn't running or
        // the file is already gone we log and move on — reconciliation
        // (Phase 2.2) will sweep stragglers. Hub-token misconfiguration
        // is the one case worth surfacing because it means EVERY
        // future delete will leak a file.
        if (notebookPath && createdBy) {
          try {
            await deleteNotebookFile({ clerkUserId: createdBy, path: notebookPath });
          } catch (fsErr) {
            if (
              fsErr instanceof HubError &&
              (fsErr.code === 'HUB_TOKEN_MISSING' || fsErr.code === 'HUB_NOT_CONFIGURED')
            ) {
              console.warn('[notebooks/delete] Hub misconfigured:', fsErr.message);
            } else {
              console.warn('[notebooks/delete] FS cleanup skipped:', fsErr);
            }
          }
        }

        return new NextResponse(null, { status: 204 });
      }
      const notebook = await archiveNotebook(supabaseRLS, id);
      return NextResponse.json({ notebook });
    } catch (err) {
      return notebookErrorResponse(err);
    }
  });
}
