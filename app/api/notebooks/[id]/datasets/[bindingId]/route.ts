// app/api/notebooks/[id]/datasets/[bindingId]/route.ts
//
// DELETE /api/notebooks/:id/datasets/:bindingId  → 204
//
// Removes a single pulled-dataset binding. Does NOT touch the
// underlying dataset or its rows — just the borrowed reference
// from this notebook.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  getNotebookDatasetById,
  notebookErrorResponse,
  removeNotebookDataset,
} from '@/lib/notebooks';

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; bindingId: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id: notebookId, bindingId } = await params;
    if (!notebookId || !bindingId) {
      return NextResponse.json({ error: 'id_required' }, { status: 400 });
    }

    try {
      // Read first so a binding that belongs to another notebook
      // (or that the user can't see under RLS) returns 404 instead
      // of a silent success.
      const binding = await getNotebookDatasetById(supabaseRLS, bindingId);
      if (binding.notebookId !== notebookId) {
        return NextResponse.json({ error: 'NOTEBOOK_DATASET_NOT_FOUND' }, { status: 404 });
      }

      await removeNotebookDataset(supabaseRLS, bindingId);
      return new NextResponse(null, { status: 204 });
    } catch (err) {
      return notebookErrorResponse(err);
    }
  });
}
