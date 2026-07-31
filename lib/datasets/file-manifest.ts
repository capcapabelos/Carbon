// lib/datasets/file-manifest.ts
// ═══════════════════════════════════════════════════════════════════
// EL MANIFIESTO DE FICHEROS — la puerta única de `dataset_file_manifest`.
//
// Un dataset file-backed (media set, unstructured) no tiene filas: tiene FICHEROS, y de
// cada uno guarda un puntero a sus bytes en Storage. Esos punteros vivían en
// `dataset_rows` porque era el único almacén de filas a mano, y por eso parecían dato
// tabular. No lo son: son control-plane, y con la demolición del plano PG vuelven a
// Index, a su propia tabla (migración 20261258).
//
// Este módulo existe para que ese cambio NO se note aguas arriba: cada consumidor sigue
// viendo su forma de siempre. Y hay DOS, que no se unifican —un media set habla de
// `{media_reference, media_item_rid, timestamp, path}` y la SDK de
// `{filename, size_bytes, mime_type, storage_path, uploaded_at}`—: la tabla tipa lo
// COMÚN (posición, clave del fichero, ruta, tamaño, mime) y guarda la forma completa en
// `payload`. Un solo sitio traduce.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';

/** La forma que ve el consumidor — idéntica a la que tenía en el blob `data`. Hay dos
 *  vocabularios y NO se unifican: un media set habla de
 *  `{media_reference, media_item_rid, timestamp, path}` y la SDK de
 *  `{filename, size_bytes, mime_type, storage_path, uploaded_at}`. La tabla tipa lo
 *  común y guarda la forma completa tal cual. */
export type ManifestRowData = Record<string, unknown>;

/** La clave del fichero dentro del manifiesto — su identidad real. */
function itemKeyOf(d: ManifestRowData): string {
  return String(d.media_item_rid ?? d.filename ?? d.path ?? '');
}

/** Los campos que merecen columna propia, extraídos de cualquiera de los dos shapes. */
function typedBits(d: ManifestRowData): { storage_path: string | null; size_bytes: number | null; mime_type: string | null } {
  let ref: any = {};
  try {
    ref = typeof d.media_reference === 'string' ? JSON.parse(d.media_reference as string) : (d.media_reference ?? {});
  } catch { ref = {}; }
  return {
    storage_path: (d.storage_path as string) ?? ref.storagePath ?? null,
    size_bytes: Number(d.size_bytes ?? ref.bytes ?? 0) || null,
    mime_type: (d.mime_type as string) ?? ref.mimeType ?? null,
  };
}

/** Una entrada del manifiesto, con su posición. `row_index` conserva el nombre que los
 *  consumidores ya usaban para ordenar/numerar — aquí es la POSICIÓN en el manifiesto,
 *  no una identidad estampada en un dato. */
export interface ManifestEntry {
  row_index: number;
  data: ManifestRowData;
}

interface ManifestRow {
  position: number;
  payload: ManifestRowData;
}

const TABLE = 'dataset_file_manifest';

function toEntry(r: ManifestRow): ManifestEntry {
  return { row_index: r.position, data: r.payload ?? {} };
}

function toRow(
  datasetId: string,
  workspaceId: string | null,
  entry: ManifestEntry,
): Record<string, unknown> {
  return {
    dataset_id: datasetId,
    workspace_id: workspaceId,
    position: entry.row_index,
    item_key: itemKeyOf(entry.data),
    ...typedBits(entry.data),
    payload: entry.data,
  };
}

/** El manifiesto completo, en orden. */
export async function listManifest(datasetId: string): Promise<ManifestEntry[]> {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select('position, payload')
    .eq('dataset_id', datasetId)
    .order('position', { ascending: true });
  if (error) throw new Error(`[file-manifest] list ${datasetId}: ${error.message}`);
  return ((data ?? []) as unknown as ManifestRow[]).map(toEntry);
}

/** Una ventana del manifiesto (para el browse paginado de la galería). */
export async function pageManifest(
  datasetId: string,
  offset: number,
  limit: number,
): Promise<ManifestEntry[]> {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select('position, payload')
    .eq('dataset_id', datasetId)
    .order('position', { ascending: true })
    .range(offset, offset + limit - 1);
  if (error) throw new Error(`[file-manifest] page ${datasetId}: ${error.message}`);
  return ((data ?? []) as unknown as ManifestRow[]).map(toEntry);
}

export async function countManifest(datasetId: string): Promise<number> {
  const { count, error } = await supabaseAdmin
    .from(TABLE)
    .select('id', { count: 'exact', head: true })
    .eq('dataset_id', datasetId);
  if (error) throw new Error(`[file-manifest] count ${datasetId}: ${error.message}`);
  return count ?? 0;
}

/** Añade entradas conservando su `row_index` como posición. */
export async function appendManifest(
  datasetId: string,
  workspaceId: string | null,
  entries: ManifestEntry[],
): Promise<void> {
  if (entries.length === 0) return;
  const { error } = await supabaseAdmin
    .from(TABLE)
    .insert(entries.map((e) => toRow(datasetId, workspaceId, e)));
  if (error) throw new Error(`[file-manifest] append ${datasetId}: ${error.message}`);
}

/** Sustituye el manifiesto entero (el `snapshot` del import). */
export async function replaceManifest(
  datasetId: string,
  workspaceId: string | null,
  entries: ManifestEntry[],
): Promise<void> {
  await clearManifest(datasetId);
  await appendManifest(datasetId, workspaceId, entries);
}

export async function clearManifest(datasetId: string): Promise<void> {
  const { error } = await supabaseAdmin.from(TABLE).delete().eq('dataset_id', datasetId);
  if (error) throw new Error(`[file-manifest] clear ${datasetId}: ${error.message}`);
}

/** Borra entradas por posición (lo que usa el borrado de un item de la galería). */
export async function deleteManifestPositions(
  datasetId: string,
  positions: number[],
): Promise<void> {
  if (positions.length === 0) return;
  const { error } = await supabaseAdmin
    .from(TABLE)
    .delete()
    .eq('dataset_id', datasetId)
    .in('position', positions);
  if (error) throw new Error(`[file-manifest] delete ${datasetId}: ${error.message}`);
}

/** La posición más alta usada, o -1 si el manifiesto está vacío (para `append`). */
export async function maxPosition(datasetId: string): Promise<number> {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select('position')
    .eq('dataset_id', datasetId)
    .order('position', { ascending: false })
    .limit(1);
  if (error) throw new Error(`[file-manifest] maxPosition ${datasetId}: ${error.message}`);
  const row = (data ?? [])[0] as { position: number } | undefined;
  return row ? row.position : -1;
}
