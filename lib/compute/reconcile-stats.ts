// lib/compute/reconcile-stats.ts
//
// N·2c · `datasets.row_count` deja de ser una COPIA y pasa a ser una PROYECCIÓN.
//
// LA DIFERENCIA, que es todo el punto: una copia la escribe cada escritor y hay
// que acordarse; una proyección la deriva un reconciliador del catálogo, que es la
// autoridad. Hoy son 28 sitios los que estampan `row_count` —23 en TypeScript y 5
// RPC dentro de Postgres— y el mismo número está TRIPLICADO (`datasets`,
// `dataset_transactions`, `iceberg_sync_log`). No hay trigger ni columna
// GENERATED que lo respalde: si un escritor se olvida, nadie lo corrige.
//
// POR QUÉ RECONCILIAR Y NO DERIVAR EN LA LECTURA. Derivar en `resolveIdentity`
// sería semánticamente más limpio, pero mete una llamada remota en el camino
// caliente de CADA `loadItemForConsumption`. La columna se queda; lo que cambia es
// QUIÉN es su autoridad. Con eso los escritores pueden dejar de reportar de uno en
// uno, sin tocar el camino de lectura ni una vez.
//
// LO QUE NO HACE, Y ES DELIBERADO:
//
//  · **No toca `size_bytes`.** La sombra de N·2b lo midió: diverge en 15/15 y NO
//    es el mismo número. `writer.py:245` lo dice — `arrow_table.nbytes,
//    # in-memory size (indicative)` es memoria Arrow; `total-files-size` son bytes
//    de Parquet en disco. Sustituirlo cambia lo que la cifra SIGNIFICA para cada
//    consumidor: es una decisión de producto, no una reconciliación.
//  · **No toca datasets sin tabla en el catálogo.** ~13 de los 28 escritores
//    escriben `row_count` donde no hay snapshot del que derivar (manifiestos
//    file-backed, lotes de fichero del SDK, overlay de branch, salidas PG). Ahí
//    `row_count` significa otra cosa —en los manifiestos, nº de FICHEROS— y
//    reconciliarlo sería corromperlo.
//  · **No se fía de `total-records` con delete files.** Bajo merge-on-read puede
//    divergir del conteo visible. Hoy son 0/15, pero eso cambia en cuanto el DML
//    de DuckDB se extienda, y para entonces esta guarda ya está puesta.
//  · **No toca `status` ni `committed_at`.** Esos alimentan el oráculo de
//    frescura y su orden es W·2 → W·3, medido.

import supabaseAdmin from '@/lib/db/client';
import { getTableStatus } from '@/lib/lakehouse/table-status-client';

export type ReconcileVerdict =
  /** PG y el catálogo dicen lo mismo. El caso sano. */
  | 'match'
  /** Divergen y se puede demostrar cuál manda: el catálogo. */
  | 'drifted'
  /** No hay tabla, o no publicó, o lleva delete files: no se toca. */
  | 'skipped'
  /** No se pudo preguntar. NO es «cero filas». */
  | 'unknown';

export interface ReconcileResult {
  datasetId: string;
  verdict: ReconcileVerdict;
  pgRowCount: number | null;
  catalogRowCount: number | null;
  reason: string;
  /** true sii se escribió de verdad (no dry-run y veredicto `drifted`). */
  applied: boolean;
}

export interface ReconcileSweep {
  dryRun: boolean;
  scanned: number;
  results: ReconcileResult[];
  drifted: number;
  applied: number;
  /** Se disparó el cortacircuitos: la pasada se abandonó sin escribir. */
  tripped: boolean;
}

export interface ReconcileOptions {
  dryRun?: boolean;
  limit?: number;
  /** Tope de divergencias por pasada. Ver el cortacircuitos abajo. */
  maxDriftPerCycle?: number;
  /** Restringir a un dataset (diagnóstico). */
  datasetId?: string;
}

/** El sello que identifica a un dataset con tabla propia en el catálogo — el mismo
 *  predicado que usa el poller del espejo para no republicar lo nativo. */
async function nativeDatasetIds(limit: number, only?: string): Promise<string[]> {
  if (only) return [only];
  const { data } = await supabaseAdmin
    .from('dataset_transactions')
    .select('dataset_id')
    .eq('metadata->>sink', 'iceberg_native')
    .limit(5000);
  return Array.from(new Set((data ?? []).map((t: any) => t.dataset_id as string))).slice(0, limit);
}

/**
 * Reconcilia `datasets.row_count` contra el catálogo.
 *
 * ⚠️ **Cortacircuitos.** La sombra de N·2b midió CERO deriva en 15/15. Con esa
 * línea base, una pasada que quiera corregir muchos a la vez es mucho más probable
 * que sea un fallo sistémico —catálogo caído, namespace mal resuelto, credenciales
 * rotadas— que N escrituras realmente perdidas. Se comprueba ANTES de escribir
 * nada, así que la pasada se abandona entera en vez de dejar medio aplicada.
 *
 * Y `unknown` NUNCA se trata como cero: no poder preguntar no es una respuesta.
 */
export async function reconcileRowCounts(opts: ReconcileOptions = {}): Promise<ReconcileSweep> {
  const dryRun = opts.dryRun ?? true;
  const limit = opts.limit ?? 200;
  const maxDrift = opts.maxDriftPerCycle ?? 5;

  const ids = await nativeDatasetIds(limit, opts.datasetId);
  const results: ReconcileResult[] = [];

  const { data: rows } = await supabaseAdmin
    .from('datasets')
    .select('id, row_count')
    .in('id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']);
  const pgById = new Map<string, number | null>(
    (rows ?? []).map((r: any) => [r.id as string, (r.row_count ?? null) as number | null]),
  );

  for (const datasetId of ids) {
    const pgRowCount = pgById.get(datasetId) ?? null;
    let status;
    try {
      status = await getTableStatus(datasetId);
    } catch (e: any) {
      results.push({
        datasetId, verdict: 'unknown', pgRowCount, catalogRowCount: null, applied: false,
        reason: `no se pudo preguntar al catálogo: ${String(e?.message).slice(0, 120)}`,
      });
      continue;
    }

    if (!status.tableExists) {
      results.push({ datasetId, verdict: 'skipped', pgRowCount, catalogRowCount: null, applied: false,
        reason: 'sin tabla en el catálogo — no hay nada de lo que derivar' });
      continue;
    }
    if (status.currentSnapshotId === null || status.totalRecords === null) {
      results.push({ datasetId, verdict: 'skipped', pgRowCount, catalogRowCount: null, applied: false,
        reason: 'la tabla existe pero no ha publicado' });
      continue;
    }
    if (status.hasDeleteFiles) {
      results.push({ datasetId, verdict: 'skipped', pgRowCount, catalogRowCount: status.totalRecords, applied: false,
        reason: 'delete files (merge-on-read): total-records puede no ser el conteo visible' });
      continue;
    }

    if (pgRowCount === status.totalRecords) {
      results.push({ datasetId, verdict: 'match', pgRowCount, catalogRowCount: status.totalRecords, applied: false,
        reason: 'PG y el catálogo coinciden' });
    } else {
      results.push({ datasetId, verdict: 'drifted', pgRowCount, catalogRowCount: status.totalRecords, applied: false,
        reason: `PG=${pgRowCount} · catálogo=${status.totalRecords}` });
    }
  }

  const drifted = results.filter((r) => r.verdict === 'drifted');

  // El cortacircuitos se comprueba ANTES de escribir: se abandona la pasada
  // entera, no se descubre a mitad de haberla aplicado.
  if (drifted.length > maxDrift) {
    return { dryRun, scanned: ids.length, results, drifted: drifted.length, applied: 0, tripped: true };
  }

  let applied = 0;
  if (!dryRun) {
    for (const r of drifted) {
      const { error } = await supabaseAdmin
        .from('datasets')
        .update({ row_count: r.catalogRowCount })
        .eq('id', r.datasetId);
      if (!error) { r.applied = true; applied++; }
      else r.reason += ` · no se pudo escribir: ${error.message}`;
    }
  }

  return { dryRun, scanned: ids.length, results, drifted: drifted.length, applied, tripped: false };
}
