// app/api/pipelines/[id]/manual-table/route.ts
//
// POST /api/pipelines/<id>/manual-table
//   Body: { producedDatasetId, manualNodeId, name, schema, rows }
//   → { producedDatasetId, created, rowCount }
//
// Persists the "Enter data manually" canvas artifact (kind='manual') as a
// DELIBERATE, first-class dataset (service='manual') — schema AND the
// hand-typed rows. Unlike the media-set / unstructured upload artifacts
// (which materialise a SCHEMA-ONLY row and defer bytes to deploy), a manual
// table's data is fully known at Apply, so it lands materialised here and
// is read downstream by the standard source CTE — no deploy step required.
//
// Idempotent under the stable producedDatasetId the canvas minted at spawn:
//   · first Apply  → create the dataset + insert rows + SNAPSHOT txn.
//   · re-Apply/Edit → refresh schema/name, wipe & re-insert rows, new txn.

import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { getRuntimePool } from '@/lib/pipelines/runtime';
import { createDatasetArtifact } from '@/lib/workers/pipelines/dataset-output-materialiser';
import { resolveDatasetRowSink } from '@/lib/lakehouse/write-router';
import { loadItemForConsumption } from '@/lib/compute/junction';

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
    && value.length > 0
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
    const manualNodeId = typeof body?.manualNodeId === 'string' ? body.manualNodeId : null;
    const name = typeof body?.name === 'string' && body.name.trim() ? body.name.trim() : 'Manually entered table';
    if (!producedDatasetId) {
      return NextResponse.json(
        { error: 'invalid_body', message: 'producedDatasetId is required.' },
        { status: 400 },
      );
    }
    if (!isSchema(body?.schema)) {
      return NextResponse.json(
        { error: 'invalid_body', message: 'schema must be a non-empty column array.' },
        { status: 400 },
      );
    }
    // Base-type values are kept verbatim ('String'/'Integer'/…) so the
    // downstream source CTE's SQL_CAST resolves them — never lower-cased.
    const schema = body.schema.map((c: SchemaColumnInput) => ({
      name: c.name, type: c.type, nullable: c.nullable ?? true,
    }));
    // Rows are keyed by column NAME so (data->>'col')::type reads cleanly.
    // Empty cells are OMITTED (→ absent JSONB key → NULL downstream) so the
    // source CTE's numeric/date casts yield NULL instead of erroring on '' —
    // the Foundry/CSV convention (empty = null). Rows left wholly empty drop.
    // Per-cell: drop empty values so the key is absent (→ NULL downstream).
    // Per-ROW: keep every row, even a wholly-empty one ({}) — row POSITIONS are
    // meaningful (a value in row 16 must persist at row_index 15, with the
    // blank rows above it). Trailing blanks were already trimmed client-side.
    const rawRows: Record<string, unknown>[] = Array.isArray(body?.rows)
      ? body.rows.filter((r: unknown) => r && typeof r === 'object')
      : [];
    const rows = rawRows.map((r) => {
      const o: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(r)) {
        if (v === '' || v === null || v === undefined) continue;
        o[k] = v;
      }
      return o;
    });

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

    const transactionId = randomUUID();
    const rowCount = rows.length;
    // ── Stage 1 Fase 4 write seam — manual.table surface ──
    // Hand-authored rows are a REPLACE. Iceberg path (el default): artefacto y
    // metadata en la txn de PG, y las filas POR LA PUERTA tras el COMMIT (así la
    // conexión aparte de la puerta ve el dataset ya commiteado).
    //
    // ⚠️ EL BRAZO PG SE QUEDA AQUÍ, y no por pereza: NO es una implementación
    // duplicada de la escritura, es una FORMA TRANSACCIONAL distinta. Las filas
    // se co-commitean con el artefacto en ESTA misma txn de PG, etiquetadas con
    // el `transactionId` que la ruta acuña y que también registra en
    // `pipeline_build_transactions`. Pasarlas por la puerta abriría una txn de
    // `dataset_transactions` aparte ⇒ DOS entradas de ledger para UNA escritura,
    // con las filas etiquetadas por una y el row_count declarado por la otra —
    // exactamente la desincronización que causó la pérdida de datos del mirror.
    //
    // Lección para los 34 escritores que quedan: no todo `if (sink === 'iceberg')`
    // es lógica duplicada. Algunos son formas transaccionales distintas, y esos
    // no se migran hasta que la puerta sepa participar en una txn ajena.
    // Ver docs/architecture/junction-write-spectrum.md §8.
    const sink = await resolveDatasetRowSink('manual.table', producedDatasetId, {
      workspaceId: ctx.workspaceId,
    });
    const pool = getRuntimePool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const existing = await client.query<{ id: string; file_id: string }>(
        `SELECT id, file_id FROM datasets WHERE id = $1 AND workspace_id = $2`,
        [producedDatasetId, ctx.workspaceId],
      );

      let created: boolean;
      if (existing.rows[0]) {
        // Re-apply / Edit: refresh metadata + replace the row set.
        created = false;
        await client.query(
          `UPDATE datasets
              SET schema = $1::jsonb, column_count = $2, name = $3, display_name = $3
            WHERE id = $4 AND workspace_id = $5`,
          [JSON.stringify(schema), schema.length, name, producedDatasetId, ctx.workspaceId],
        );
        await client.query(
          `UPDATE project_files SET name = $1 WHERE id = $2`,
          [name, existing.rows[0].file_id],
        );
        if (sink.sink === 'pg') {
          await client.query(
            `DELETE FROM dataset_rows WHERE dataset_id = $1`,
            [producedDatasetId],
          );
        }
        // iceberg: the replace snapshot (after commit) clears prior rows.
      } else {
        created = true;
        await createDatasetArtifact(client, {
          id: producedDatasetId,
          workspaceId: ctx.workspaceId,
          projectId: pipeline.project_id,
          createdBy: ctx.userId,
          parentId: null,
          name,
          // Deliberate, first-class, browse-visible (NOT intermediate) —
          // same service the SDK write_table path stamps.
          service: 'manual',
          metadata: { service: 'manual', manual: true, manual_node_id: manualNodeId },
          schema,
        });
      }

      // Insert the authored rows in one shot (row_index = array position).
      // Iceberg path writes the rows after COMMIT (below), not here.
      if (rowCount > 0 && sink.sink === 'pg') {
        await client.query(
          `INSERT INTO dataset_rows (dataset_id, transaction_id, row_index, data)
           SELECT $1::uuid, $2::uuid, (ord - 1)::int, elem
             FROM jsonb_array_elements($3::jsonb) WITH ORDINALITY AS t(elem, ord)`,
          [producedDatasetId, transactionId, JSON.stringify(rows)],
        );
      }

      // Register a committed SNAPSHOT so the rows carry real provenance and
      // the dataset participates in incremental reads (dataset_transactions_all).
      await client.query(
        `INSERT INTO pipeline_build_transactions
           (id, dataset_id, workspace_id, type, status, row_count, committed_at)
         VALUES ($1, $2, $3, 'SNAPSHOT', 'committed', $4, now())`,
        [transactionId, producedDatasetId, ctx.workspaceId, rowCount],
      );

      // Bring the dataset to the "fresh + active" state ingest uses, so the
      // Datasets tab treats it like any other first-class dataset. On the iceberg
      // path, la puerta (abajo) es la dueña de row_count/status/ledger.
      if (sink.sink === 'pg') {
        await client.query(
          `UPDATE datasets
              SET row_count = $1, status = 'active', sync_error = NULL, last_sync_at = now()
            WHERE id = $2 AND workspace_id = $3`,
          [rowCount, producedDatasetId, ctx.workspaceId],
        );
      }

      await client.query('COMMIT');

      // ── El write POR LA PUERTA (tras commitear la txn de artefacto/metadata) ──
      // Antes esto llamaba a `writeIcebergNativeSnapshot` directamente: un brazo
      // de Iceberg escrito a mano, uno de los 15. Ahora declara QUÉ escribe y la
      // puerta decide el motor y el control-plane.
      // Ver docs/architecture/junction-write-spectrum.md.
      if (sink.sink === 'iceberg') {
        const authored = rows;
        async function* rowIter(): AsyncIterable<Record<string, unknown>> {
          for (const r of authored) yield r as Record<string, unknown>;
        }
        const handle = await loadItemForConsumption(
          { datasetId: producedDatasetId },
          'write',
          { userId: ctx.userId, writerId: 'manual.table' },
          { workspaceId: ctx.workspaceId },
        );
        await handle.write({
          kind: 'rows',
          columns: schema,
          rows: rowIter(),
          writeMode: 'replace',
          metadata: { service: 'manual', manual: true, manual_node_id: manualNodeId },
        });
      }

      return NextResponse.json({ producedDatasetId, created, rowCount });
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => { /* best-effort */ });
      return NextResponse.json(
        { error: 'persist_failed', message: err?.message ?? 'Failed to persist manual table' },
        { status: 500 },
      );
    } finally {
      client.release();
    }
  });
}
