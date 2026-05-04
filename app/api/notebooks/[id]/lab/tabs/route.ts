// app/api/notebooks/[id]/lab/tabs/route.ts
//
// GET /api/notebooks/:id/lab/tabs  → { tabs: JupyterNotebookTab[] }
//
// Lists notebook tabs that are currently open in the JupyterLab UI of
// this artifact's named server. The picker on the side panel uses
// the result to ask the user where to drop a snippet.
//
// Source of truth: the user-server's REST `/api/sessions`. Each open
// notebook tab maps 1:1 to a kernel session of type='notebook'.
// Terminals, consoles, and raw files are filtered out — they can't
// receive a Python snippet.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { getNotebookById, notebookErrorResponse } from '@/lib/notebooks';
import { listNotebookTabs } from '@/lib/notebooks/jupyterContents';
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
      // The named server is owned by the artifact's creator (or the
      // current viewer if the row is older than the createdBy column).
      const owner = notebook.createdBy ?? ctx.userId;

      const tabs = await listNotebookTabs({
        clerkUserId: owner,
        notebookId: id,
      });
      // The picker polls this endpoint every 2s while the menu is
      // open — without no-store any intermediary cache (browser, CDN,
      // edge proxy) would freeze the list and brand-new notebooks the
      // user just opened in JupyterLab wouldn't show up.
      return NextResponse.json(
        { tabs },
        { headers: { 'Cache-Control': 'no-store, max-age=0' } },
      );
    } catch (err) {
      if (err instanceof HubError) {
        // Hub-level failures (token, network, scope) return an empty
        // list with a flag instead of failing the request — the picker
        // is a soft surface; an error here shouldn't break the panel.
        return NextResponse.json(
          { tabs: [], error: err.code, message: err.message },
          { status: 200, headers: { 'Cache-Control': 'no-store, max-age=0' } },
        );
      }
      return notebookErrorResponse(err);
    }
  });
}
