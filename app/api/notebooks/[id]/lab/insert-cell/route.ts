// app/api/notebooks/[id]/lab/insert-cell/route.ts
//
// POST /api/notebooks/:id/lab/insert-cell  body: { tabPath, code }
//                                         → 200 { ok, cellIndex, totalCells }
//
// Server-side path for the side-panel picker: writes a new code cell
// directly to the .ipynb on the named server's filesystem via
// Jupyter's /api/contents endpoint. This bypasses the iframe-side
// extension so the snippet lands even when the postMessage bridge is
// degraded — a more reliable path than relying on a JS handler that
// requires the Hub image to be in the right state.
//
// JupyterLab watches the file and reloads with the new cell shortly
// after the PUT lands. The user clicks Run on the cell themselves;
// auto-execute would require a kernel websocket which lives in a
// later iteration.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { getNotebookById, notebookErrorResponse } from '@/lib/notebooks';
import { appendCellToNotebook } from '@/lib/notebooks/jupyterContents';
import { HubError } from '@/lib/notebooks/jupyterContents.errors';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id } = await params;
    if (!id) return NextResponse.json({ error: 'id_required' }, { status: 400 });

    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    const tabPath = typeof body?.tabPath === 'string' ? body.tabPath.trim() : '';
    const code = typeof body?.code === 'string' ? body.code : '';
    if (!tabPath) {
      return NextResponse.json({ error: 'tabPath_required' }, { status: 400 });
    }
    if (!code) {
      return NextResponse.json({ error: 'code_required' }, { status: 400 });
    }

    try {
      const notebook = await getNotebookById(supabaseRLS, id);
      // Ownership: the named server is owned by the artifact's
      // creator; falls back to the current viewer for legacy rows.
      const owner = notebook.createdBy ?? ctx.userId;

      // eslint-disable-next-line no-console
      console.info('[insert-cell] → request', {
        notebookId: id,
        tabPath,
        owner,
        codeLen: code.length,
      });

      const result = await appendCellToNotebook({
        clerkUserId: owner,
        notebookId: id,
        ipynbPath: tabPath,
        code,
      });

      // eslint-disable-next-line no-console
      console.info('[insert-cell] ✓ success', {
        notebookId: id,
        tabPath,
        ...result,
      });

      return NextResponse.json({ ok: true, ...result });
    } catch (err) {
      if (err instanceof HubError) {
        // eslint-disable-next-line no-console
        console.error('[insert-cell] ✗ HubError', {
          notebookId: id,
          tabPath,
          code: err.code,
          message: err.message,
        });
        return NextResponse.json(
          { error: err.code, message: err.message },
          { status: 502 },
        );
      }
      // eslint-disable-next-line no-console
      console.error('[insert-cell] ✗ exception', {
        notebookId: id,
        tabPath,
        error: err instanceof Error ? err.message : err,
      });
      return notebookErrorResponse(err);
    }
  });
}
