// app/api/datasets/rows/route.ts
/**
 * Dataset Rows API — Update & delete individual row data
 *
 * PUT /api/datasets/rows
 *   Body: { userId, datasetId, rowIndex, data }
 *   → Updates the data column of a specific row in dataset_rows
 *
 * DELETE /api/datasets/rows
 *   Body: { userId, datasetId, rowIndex }
 *   → Deletes the dataset_rows entry
 *   → Archives any object still linked via dataset_row_id
 *   → Decrements dataset.row_count
 *
 * The objects_resolved VIEW in Supabase automatically reflects
 * dataset_rows.data changes — no extra write needed.
 *
 * ══════════════════════════════════════════════════════════════════════════════
 * P·2 · ESTA SUPERFICIE SÓLO SABE ESCRIBIR EL PLANO LEGACY (`dataset_rows`).
 *
 * El writer `row.edit` está clampado a `maxMode: 'pg'`, así que estas dos rutas
 * escriben SIEMPRE en Postgres. Para un dataset iceberg-nativo `dataset_rows` está
 * drenado ⇒ el UPDATE/DELETE casaba **cero filas** y la ruta devolvía
 * `{ success: true }`. Medido el 2026-07-30: **14 datasets · 556.775 filas** en esa
 * situación; y el DELETE era peor, porque no borraba nada pero SÍ decrementaba
 * `row_count` y archivaba los objetos de ontología enlazados.
 *
 * Arreglo de este paso: **fail-loud**. Se comprueba cuántas filas afectó la
 * escritura —el hecho, no un proxy— y si son cero se responde 409 sin tocar nada
 * más. El brazo nativo (DELETE/MERGE por la puerta, direccionado por la clave
 * primaria: son los dos verbos que Junction ya permite) es su propio paso, con
 * canario. Ver docs/architecture/legacy-plane-removal.md §P·2.
 * ══════════════════════════════════════════════════════════════════════════════
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS as supabaseAdmin } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { resolveDatasetRowSink } from '@/lib/lakehouse/write-router';
import { resolveDatasetRowSource } from '@/lib/lakehouse/read-router';

/** El 409 honesto cuando la escritura no encontró la fila. Distingue la causa
 *  ESTRUCTURAL (el dataset vive en el lakehouse, así que esta superficie nunca podrá
 *  tocarlo) del simple `rowIndex` inexistente, porque son acciones distintas para
 *  quien lo lee. */
function unaddressableRow(nativo: boolean, rowIndex: number): NextResponse {
  return NextResponse.json(
    {
      error: 'row_not_addressable',
      message: nativo
        ? 'Este dataset vive en el lakehouse (Iceberg). La edición de fila todavía ' +
          'no tiene brazo nativo, así que NO se aplicó ningún cambio. ' +
          '(Antes esta llamada devolvía éxito sin hacer nada.)'
        : `No hay ninguna fila con rowIndex=${rowIndex} en este dataset.`,
      applied: false,
    },
    { status: 409 },
  );
}

/** ¿Las filas de este dataset viven en el lakehouse? Se usa SÓLO para redactar el
 *  mensaje: la decisión de rechazar la toma el conteo real de filas afectadas. */
async function esNativo(datasetId: string, workspaceId: string | null): Promise<boolean> {
  try {
    const src = await resolveDatasetRowSource('datasets.rows.lookup', datasetId, { workspaceId });
    return src.source === 'iceberg' || src.hasSnapshot;
  } catch {
    return false;
  }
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
    //
    // `.select('id')` es lo que convierte esta escritura en HONESTA: devuelve las filas
    // realmente afectadas, así que un dataset cuyo `dataset_rows` está drenado deja de
    // parecer un éxito.
    const sink = await resolveDatasetRowSink('row.edit', datasetId, { workspaceId });
    const updated = await sink.run<{ ids: string[]; error: { message: string } | null }>({
      postgres: async () => {
        const { data: rows, error } = await supabaseAdmin
          .from('dataset_rows')
          .update({ data })
          .eq('dataset_id', datasetId)
          .eq('row_index', rowIndex)
          .select('id');
        return { ids: (rows ?? []).map((r: { id: string }) => r.id), error };
      },
    });

    if (updated.error) {
      return NextResponse.json(
        { error: `Update failed: ${updated.error.message}` },
        { status: 500 },
      );
    }

    if (updated.ids.length === 0) {
      return unaddressableRow(await esNativo(datasetId, workspaceId), rowIndex);
    }

    // La ontología no necesita propagación: `objects_resolved` es una VISTA sobre
    // `dataset_rows`, así que el cambio ya está visible. (Aquí vivía un bloque que
    // buscaba los objetos enlazados por `dataset_row_id` y no hacía nada con ellos —
    // P·2 lo retira junto con el puntero.)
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

    // P·2 · EL BORRADO VA PRIMERO. Antes se archivaban los objetos de ontología y se
    // decrementaba `row_count` ANTES de borrar — así que sobre un dataset nativo (con
    // `dataset_rows` drenado) el borrado no hacía nada pero los efectos colaterales sí:
    // el contador bajaba y los objetos quedaban archivados. Ahora nada ocurre hasta que
    // consta que se borró una fila, y su `id` sale del propio DELETE (lo que además
    // hace innecesario el lookup previo que había aquí).
    // ── Stage 1 Fase 0 write seam — row.edit surface ──
    const delSink = await resolveDatasetRowSink('row.edit', datasetId, { workspaceId });
    const deleted = await delSink.run<{ ids: string[]; error: { message: string } | null }>({
      postgres: async () => {
        const { data: rows, error } = await supabaseAdmin
          .from('dataset_rows')
          .delete()
          .eq('dataset_id', datasetId)
          .eq('row_index', rowIndex)
          .select('id');
        return { ids: (rows ?? []).map((r: { id: string }) => r.id), error };
      },
    });

    if (deleted.error) {
      return NextResponse.json(
        { error: `Delete failed: ${deleted.error.message}` },
        { status: 500 },
      );
    }

    if (deleted.ids.length === 0) {
      return unaddressableRow(await esNativo(datasetId, workspaceId), rowIndex);
    }

    // Archivar los objetos que todavía apunten a esta fila. El puntero
    // `objects.dataset_row_id` está EN RETIRADA (P·2): ya no se estampa en objetos
    // nuevos, así que esta cascada sólo alcanza a los que lo tenían. Muere entera con
    // `dataset_rows` en P·6.
    const { data: linkedObjects } = await supabaseAdmin
      .from('objects')
      .select('id, object_type_id')
      .in('dataset_row_id', deleted.ids);

    if (linkedObjects && linkedObjects.length > 0) {
      await supabaseAdmin
        .from('objects')
        .update({ status: 'archived' })
        .in('id', linkedObjects.map((o) => o.id));

      const linkedTypeIds = [...new Set(linkedObjects.map((o) => o.object_type_id))];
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
