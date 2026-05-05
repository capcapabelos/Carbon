// app/api/datasets/[id]/schema-impact/route.ts
//
// GET /api/datasets/{id}/schema-impact?from=<version_id>&to=<version_id>
// Auth: Clerk session via requirePermission('view').
// → 200 DatasetImpactReport
//
// Surfaces the Phase 3 impact set for a dataset: every consumer
// that depends on it, the columns each one references, and the
// classification of the proposed transition (unaffected /
// compatible / breaking) per consumer.
//
// Defaults:
//   · `to`   defaults to the dataset's current head version.
//   · `from` defaults to each consumer's `last_acknowledged_version_id`
//            (or `pinned_version_id` as a fallback). This is the
//            natural "what's changed since I last saw this dataset"
//            view per consumer.
//
// Tenancy: requirePermission('view') resolves the caller's workspace
// from the Clerk session. The dataset must belong to that workspace
// or we return 404 (we don't leak existence cross-tenant).

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { requirePermission } from '@/lib/graphs/auth';
import { getDatasetSchemaImpact } from '@/lib/datasets/schemaDependencies';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;
  const { workspaceId } = ctx;

  const { id } = await params;
  const datasetId = id.trim();
  if (!datasetId) {
    return NextResponse.json({ error: 'dataset id required' }, { status: 400 });
  }

  // Verify the dataset is in the caller's workspace before computing
  // anything. Service-role read; the workspace match is the tenancy
  // guard.
  const { data: ds, error: dsErr } = await supabaseAdmin
    .from('datasets')
    .select('id, workspace_id')
    .eq('id', datasetId)
    .maybeSingle();
  if (dsErr) {
    return NextResponse.json(
      { error: `dataset lookup failed: ${dsErr.message}` },
      { status: 500 },
    );
  }
  if (!ds || ds.workspace_id !== workspaceId) {
    return NextResponse.json({ error: 'dataset not found' }, { status: 404 });
  }

  const url = new URL(req.url);
  const fromVersionId = url.searchParams.get('from') || null;
  const toVersionId = url.searchParams.get('to') || null;

  const report = await getDatasetSchemaImpact(datasetId, {
    fromVersionId,
    toVersionId,
  });

  return NextResponse.json(report, {
    headers: { 'Cache-Control': 'no-store, max-age=0' },
  });
}
