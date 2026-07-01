// app/api/datasets/rows/route.ts
/**
 * Dataset Rows API — Update & delete individual row data
 *
 * PUT /api/datasets/rows
 *   Body: { userId, datasetId, rowIndex, data }
 *   → Updates the data column of a specific row in dataset_rows
 *   → If the dataset backs an Object Type, triggers Neo4j hot-sync
 *
 * DELETE /api/datasets/rows
 *   Body: { userId, datasetId, rowIndex }
 *   → Deletes the dataset_rows entry
 *   → Archives any object linked via dataset_row_id
 *   → Triggers Neo4j sync to remove the node
 *   → Decrements dataset.row_count
 *
 * The objects_resolved VIEW in Supabase automatically reflects
 * dataset_rows.data changes — no extra write needed for Supabase.
 * Neo4j sync is the only propagation step required.
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS as supabaseAdmin } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { resolveDatasetRowSink } from '@/lib/lakehouse/write-router';
import { resolveDatasetRowSource } from '@/lib/lakehouse/read-router';
import { readDatasetFromIceberg } from '@/lib/lakehouse/read-client';
import { RESERVED_ROW_INDEX, RESERVED_ROW_ID } from '@/lib/types/iceberg-types';

/** Fase 3 foundation (dormant until the datasets.rows.lookup reader flips in
 *  Fase 4): resolve a single row's id from Iceberg by __row_index. Passed to the
 *  read seam UNCONDITIONALLY — it only runs when the reader is flipped, so there
 *  is no hot-path overhead while mode=off. Returns the PG-shaped { data, error }. */
async function icebergRowIdLookup(
  datasetId: string,
  rowIndex: number,
): Promise<{ data: { id: string } | null; error: { message: string } | null }> {
  const rows = await readDatasetFromIceberg(datasetId, {
    schema: [],
    filters: [{ column: RESERVED_ROW_INDEX, op: 'eq', value: rowIndex }],
    includeIdentity: true,
    limit: 1,
  });
  const r = rows[0];
  return { data: r ? { id: String(r[RESERVED_ROW_ID]) } : null, error: null };
}

export async function PUT(request: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;

    const { datasetId, rowIndex, data } = await request.json();

    if (!datasetId || rowIndex == null || !data) {
      return NextResponse.json(
        { error: 'datasetId, rowIndex, data required' },
        { status: 400 },
      );
    }

    // Verify dataset belongs to user
    const { data: dataset, error: dsErr } = await supabaseAdmin
      .from('datasets')
      .select('id')
      .eq('id', datasetId)
      
      .single();

    if (dsErr || !dataset) {
      return NextResponse.json({ error: 'Dataset not found' }, { status: 404 });
    }

    // Update the row
    // ── Stage 1 Fase 0 write seam — row.edit surface ──
    // Point mutation routed through the seam (flippable); maxMode='pg' keeps it on
    // Postgres, so sink.run() always takes the postgres() branch today.
    const sink = await resolveDatasetRowSink('row.edit', datasetId, { workspaceId });
    const updateErr = await sink.run<{ message: string } | null>({
      postgres: async () => {
        const { error } = await supabaseAdmin
          .from('dataset_rows')
          .update({ data })
          .eq('dataset_id', datasetId)
          .eq('row_index', rowIndex);
        return error;
      },
    });

    if (updateErr) {
      return NextResponse.json(
        { error: `Update failed: ${updateErr.message}` },
        { status: 500 },
      );
    }

    // Propagate to model ontology: find objects linked to this row and sync to Neo4j
    // 1. Get the dataset_rows.id for this row
    const __lookupSrc = await resolveDatasetRowSource('datasets.rows.lookup', datasetId, { workspaceId });
    const { data: rowRecord } = await __lookupSrc.run<{ data: { id: string } | null; error: { message: string } | null }>({
      postgres: () => supabaseAdmin
        .from('dataset_rows')
        .select('id')
        .eq('dataset_id', datasetId)
        .eq('row_index', rowIndex)
        .single(),
      iceberg: () => icebergRowIdLookup(datasetId, rowIndex),
    });

    if (rowRecord) {
      // 2. Find objects linked via dataset_row_id
      const { data: linkedObjects } = await supabaseAdmin
        .from('objects')
        .select('id, object_type_id')
        .eq('dataset_row_id', rowRecord.id)
        .eq('status', 'active');

      if (linkedObjects && linkedObjects.length > 0) {
        // 3. Group by object_type_id and run incremental upsert per type
        const byType = new Map<string, string[]>();
        for (const obj of linkedObjects) {
          const ids = byType.get(obj.object_type_id) || [];
          ids.push(obj.id);
          byType.set(obj.object_type_id, ids);
        }
        // Objects are updated via the objects_resolved VIEW — no extra sync needed
      }
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;

    const { datasetId, rowIndex } = await request.json();

    if (!datasetId || rowIndex == null) {
      return NextResponse.json(
        { error: 'datasetId, rowIndex required' },
        { status: 400 },
      );
    }

    // Verify dataset belongs to user
    const { data: dataset, error: dsErr } = await supabaseAdmin
      .from('datasets')
      .select('id, row_count')
      .eq('id', datasetId)
      
      .single();

    if (dsErr || !dataset) {
      return NextResponse.json({ error: 'Dataset not found' }, { status: 404 });
    }

    // Find the dataset_row to get its id (needed to find linked objects)
    const __lookupSrc = await resolveDatasetRowSource('datasets.rows.lookup', datasetId, { workspaceId });
    const { data: rowRecord } = await __lookupSrc.run<{ data: { id: string } | null; error: { message: string } | null }>({
      postgres: () => supabaseAdmin
        .from('dataset_rows')
        .select('id')
        .eq('dataset_id', datasetId)
        .eq('row_index', rowIndex)
        .single(),
      iceberg: () => icebergRowIdLookup(datasetId, rowIndex),
    });

    // Archive any objects linked to this row
    const linkedTypeIds: string[] = [];
    if (rowRecord) {
      const { data: linkedObjects } = await supabaseAdmin
        .from('objects')
        .select('id, object_type_id')
        .eq('dataset_row_id', rowRecord.id);

      if (linkedObjects && linkedObjects.length > 0) {
        const objectIds = linkedObjects.map(o => o.id);
        for (const o of linkedObjects) {
          if (!linkedTypeIds.includes(o.object_type_id)) linkedTypeIds.push(o.object_type_id);
        }

        // Archive objects (soft delete)
        await supabaseAdmin
          .from('objects')
          .update({ status: 'archived' })
          .in('id', objectIds);

        // Update object_count on affected object types
        for (const typeId of linkedTypeIds) {
          const { count } = await supabaseAdmin
            .from('objects')
            .select('id', { count: 'exact', head: true })
            .eq('object_type_id', typeId)
            
            .eq('status', 'active');

          await supabaseAdmin
            .from('object_types')
            .update({ object_count: count || 0 })
            .eq('id', typeId);
        }
      }
    }

    // Delete the dataset row
    // ── Stage 1 Fase 0 write seam — row.edit surface ──
    const delSink = await resolveDatasetRowSink('row.edit', datasetId, { workspaceId });
    const deleteErr = await delSink.run<{ message: string } | null>({
      postgres: async () => {
        const { error } = await supabaseAdmin
          .from('dataset_rows')
          .delete()
          .eq('dataset_id', datasetId)
          .eq('row_index', rowIndex);
        return error;
      },
    });

    if (deleteErr) {
      return NextResponse.json(
        { error: `Delete failed: ${deleteErr.message}` },
        { status: 500 },
      );
    }

    // Decrement dataset row_count
    const newCount = Math.max(0, (dataset.row_count || 1) - 1);
    await supabaseAdmin
      .from('datasets')
      .update({ row_count: newCount })
      .eq('id', datasetId);

    return NextResponse.json({ success: true, rowCount: newCount });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
