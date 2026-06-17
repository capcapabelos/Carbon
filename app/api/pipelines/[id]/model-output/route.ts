// app/api/pipelines/[id]/model-output/route.ts
//
// POST /api/pipelines/<id>/model-output
//   Body: { producedDatasetId, modelNodeId, modelId, name, schema }
//   → { producedDatasetId, created }
//
// Idempotently materialises the SCHEMA-ONLY predictions dataset row for a
// model node, under the stable id the canvas minted at spawn
// (producedDatasetId). A model's predictions rows only arrive on deploy,
// but a DB-backed downstream artifact (transform / split / join) needs a
// real `datasets` row to point its source_dataset_id at + read the schema
// from when it applies at design-time. This creates that empty row so the
// model behaves like every other artifact (empty output now, filled on
// deploy). The deploy's ensureProducedDataset finds this row and reuses
// it (truncate + refill + authoritative-schema refresh), so a slightly
// stale design-time schema self-heals.
//
// The schema is supplied by the canvas (the same buildModelOutputSchema
// it shows downstream pickers); it isn't trusted for correctness because
// deploy overwrites it — it only needs to be close enough for the
// downstream transform to author + compile against.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { getRuntimePool } from '@/lib/pipelines/runtime';
import { createDatasetArtifact } from '@/lib/workers/pipelines/dataset-output-materialiser';

interface PipelineRow {
  id: string;
  workspace_id: string;
  project_id: string;
}

interface SchemaColumnInput {
  name: string;
  type: string;
  nullable?: boolean;
}

function isSchema(value: unknown): value is SchemaColumnInput[] {
  return Array.isArray(value)
    && value.every((c) => c && typeof c === 'object'
      && typeof (c as any).name === 'string'
      && typeof (c as any).type === 'string');
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id: pipelineId } = await params;
    if (!pipelineId) return NextResponse.json({ error: 'id_required' }, { status: 400 });

    let body: any;
    try { body = await request.json(); } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    const producedDatasetId = typeof body?.producedDatasetId === 'string' ? body.producedDatasetId : null;
    const modelId = typeof body?.modelId === 'string' ? body.modelId : null;
    const modelNodeId = typeof body?.modelNodeId === 'string' ? body.modelNodeId : null;
    const name = typeof body?.name === 'string' && body.name.trim() ? body.name.trim() : 'Model predictions';
    if (!producedDatasetId || !isSchema(body?.schema)) {
      return NextResponse.json(
        { error: 'invalid_body', message: 'producedDatasetId and a column schema are required.' },
        { status: 400 },
      );
    }
    const schema = body.schema.map((c: SchemaColumnInput) => ({
      name: c.name, type: c.type, nullable: c.nullable ?? true,
    }));

    // Authorise via the owning pipeline.
    const { data: pipeline, error: pErr } = await supabaseRLS
      .from('pipelines')
      .select('id, workspace_id, project_id')
      .eq('id', pipelineId)
      .maybeSingle<PipelineRow>();
    if (pErr) return NextResponse.json({ error: 'fetch_failed', message: pErr.message }, { status: 500 });
    if (!pipeline) return NextResponse.json({ error: 'not_found' }, { status: 404 });
    if (pipeline.workspace_id !== ctx.workspaceId) {
      return NextResponse.json({ error: 'not_in_workspace' }, { status: 403 });
    }

    const pool = getRuntimePool();
    const client = await pool.connect();
    try {
      // Idempotent: a model feeding several downstream artifacts ensures
      // its row once. A cross-workspace id surfaces as absent here (the
      // workspace filter), never reused.
      const existing = await client.query<{ id: string }>(
        `SELECT id FROM datasets WHERE id = $1 AND workspace_id = $2`,
        [producedDatasetId, ctx.workspaceId],
      );
      if (existing.rows[0]) {
        // Refresh the schema so the design-time row tracks the model's
        // current output contract (e.g. the upstream was rewired or the
        // model's signature changed since the row was first ensured).
        await client.query(
          `UPDATE datasets SET schema = $1::jsonb, column_count = $2
            WHERE id = $3 AND workspace_id = $4`,
          [JSON.stringify(schema), schema.length, producedDatasetId, ctx.workspaceId],
        );
        return NextResponse.json({ producedDatasetId, created: false });
      }

      // Wrap create in a tx so a mid-way failure (e.g. the datasets PK
      // collides with a concurrent create) rolls back the project_files
      // row too — no orphan satellite.
      await client.query('BEGIN');
      try {
        await createDatasetArtifact(client, {
          id: producedDatasetId,
          workspaceId: ctx.workspaceId,
          projectId: pipeline.project_id,
          createdBy: ctx.userId,
          parentId: null,
          name,
          service: 'model_predictions',
          metadata: {
            intermediate: true,
            service: 'model_predictions',
            model_node_id: modelNodeId,
            model_id: modelId,
            schema_only: true,
          },
          schema,
        });
        await client.query('COMMIT');
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => { /* best-effort */ });
        // A concurrent request created the same id first → idempotent.
        if (err?.code === '23505') {
          return NextResponse.json({ producedDatasetId, created: false });
        }
        throw err;
      }
      return NextResponse.json({ producedDatasetId, created: true });
    } catch (err: any) {
      return NextResponse.json(
        { error: 'create_failed', message: err?.message ?? 'Failed to create predictions dataset' },
        { status: 500 },
      );
    } finally {
      client.release();
    }
  });
}
