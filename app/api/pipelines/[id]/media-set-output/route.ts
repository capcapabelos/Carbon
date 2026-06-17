// app/api/pipelines/[id]/media-set-output/route.ts
//
// POST /api/pipelines/<id>/media-set-output
//   Body: { producedDatasetId, mediaSetNodeId, name, schema }
//   → { producedDatasetId, created }
//
// Idempotently materialises the SCHEMA-ONLY datasets row for a media_set node,
// under the stable id the canvas minted at spawn (producedDatasetId). The
// media bytes only land on deploy, but a DB-backed downstream artifact
// (transform / split / join) needs a real `datasets` row to point its
// source_dataset_id at + read the schema from when it applies at design-time.
// This creates that empty row (the fixed 4-column media-set schema) so the
// media set behaves like every other upstream source. Mirrors the model-output
// endpoint — same create-once / refresh-schema contract.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { getRuntimePool } from '@/lib/pipelines/runtime';
import { createDatasetArtifact } from '@/lib/workers/pipelines/dataset-output-materialiser';
import { MEDIA_SET_SCHEMA } from '@/lib/pipelines/mediaSetSchema';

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
    const mediaSetNodeId = typeof body?.mediaSetNodeId === 'string' ? body.mediaSetNodeId : null;
    const name = typeof body?.name === 'string' && body.name.trim() ? body.name.trim() : 'Media set';
    // 'media_set' (default) or 'unstructured_dataset' — both intermediate.
    const service = body?.service === 'unstructured_dataset' ? 'unstructured_dataset' : 'media_set';
    if (!producedDatasetId) {
      return NextResponse.json(
        { error: 'invalid_body', message: 'producedDatasetId is required.' },
        { status: 400 },
      );
    }
    // The media set schema is fixed; accept the canvas's copy when valid,
    // otherwise fall back to the SSOT so the row is always well-formed.
    const schema = (isSchema(body?.schema) ? body.schema : MEDIA_SET_SCHEMA).map((c: SchemaColumnInput) => ({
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
      const existing = await client.query<{ id: string }>(
        `SELECT id FROM datasets WHERE id = $1 AND workspace_id = $2`,
        [producedDatasetId, ctx.workspaceId],
      );
      if (existing.rows[0]) {
        await client.query(
          `UPDATE datasets SET schema = $1::jsonb, column_count = $2
            WHERE id = $3 AND workspace_id = $4`,
          [JSON.stringify(schema), schema.length, producedDatasetId, ctx.workspaceId],
        );
        return NextResponse.json({ producedDatasetId, created: false });
      }

      await client.query('BEGIN');
      try {
        await createDatasetArtifact(client, {
          id: producedDatasetId,
          workspaceId: ctx.workspaceId,
          projectId: pipeline.project_id,
          createdBy: ctx.userId,
          parentId: null,
          name,
          service,
          metadata: {
            intermediate: true,
            service,
            media_set_node_id: mediaSetNodeId,
            schema_only: true,
          },
          schema,
        });
        await client.query('COMMIT');
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => { /* best-effort */ });
        if (err?.code === '23505') {
          return NextResponse.json({ producedDatasetId, created: false });
        }
        throw err;
      }
      return NextResponse.json({ producedDatasetId, created: true });
    } catch (err: any) {
      return NextResponse.json(
        { error: 'create_failed', message: err?.message ?? 'Failed to create media set dataset' },
        { status: 500 },
      );
    } finally {
      client.release();
    }
  });
}
