// app/api/notebooks/[id]/datasets/route.ts
//
// Bindings between a notebook and the workspace datasets the user
// has pulled into it. Each row is a borrowed reference — the actual
// dataset rows live in `dataset_rows` and are looked up by
// dataset_id; this endpoint only manages the binding.
//
// GET  /api/notebooks/:id/datasets         → { items: NotebookDataset[] }
// POST /api/notebooks/:id/datasets         body: { datasetId }
//                                          → { item: NotebookDataset }   (idempotent)

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { resolveDatasetId } from '@/lib/datasets/resolveDatasetId';
import {
  getNotebookById,
  listNotebookDatasets,
  notebookErrorResponse,
  pullNotebookDataset,
} from '@/lib/notebooks';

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
      // RLS-check the notebook before listing — gives a clean 404
      // when the user has no access, instead of an empty list.
      await getNotebookById(supabaseRLS, id);
      const items = await listNotebookDatasets(supabaseRLS, id);
      return NextResponse.json({ items });
    } catch (err) {
      return notebookErrorResponse(err);
    }
  });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id: notebookId } = await params;
    if (!notebookId) return NextResponse.json({ error: 'id_required' }, { status: 400 });

    let body: any;
    try { body = await request.json(); } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    const rawId = typeof body?.datasetId === 'string' ? body.datasetId.trim() : '';
    if (!rawId) {
      return NextResponse.json({ error: 'datasetId_required' }, { status: 400 });
    }

    try {
      const notebook = await getNotebookById(supabaseRLS, notebookId);

      // The pickers across the app hand over a project_files.id, not
      // the underlying datasets.id — same translation step the model
      // manager uses (see lib/datasets/resolveDatasetId).
      const resolvedId = await resolveDatasetId(rawId);
      if (!resolvedId) {
        return NextResponse.json({ error: 'DATASET_NOT_FOUND' }, { status: 404 });
      }

      // RLS-gated read on the resolved id confirms the caller can
      // actually see this dataset and gives us name + workspace_id
      // for the cross-workspace guard below.
      const { data: ds, error: dsErr } = await supabaseRLS
        .from('datasets')
        .select('id, name, display_name, workspace_id')
        .eq('id', resolvedId)
        .maybeSingle<{ id: string; name: string; display_name: string | null; workspace_id: string }>();
      if (dsErr) {
        return NextResponse.json(
          { error: 'dataset_lookup_failed', message: dsErr.message },
          { status: 500 },
        );
      }
      if (!ds) {
        return NextResponse.json({ error: 'DATASET_NOT_FOUND' }, { status: 404 });
      }

      if (ds.workspace_id !== notebook.workspaceId) {
        return NextResponse.json(
          { error: 'cross_workspace_pull_not_allowed' },
          { status: 400 },
        );
      }

      const item = await pullNotebookDataset(supabaseRLS, {
        workspaceId: notebook.workspaceId,
        notebookId,
        datasetId: ds.id,
        sourceName: ds.display_name ?? ds.name,
        createdBy: ctx.userId ?? null,
      });

      return NextResponse.json({ item });
    } catch (err) {
      return notebookErrorResponse(err);
    }
  });
}
