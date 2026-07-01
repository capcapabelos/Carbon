// app/api/model/objects/sync.ts
// ═══════════════════════════════════════════════════════════════════
// Dataset → Objects synchronization (streaming, unbounded)
// ═══════════════════════════════════════════════════════════════════
//
// Converts dataset_rows into objects when a dataset is linked to an
// object type. All datasets are treated equally:
//   - If a row's PK matches an existing object → enrich it
//   - If the PK is new → create a new object
//
// Scaling notes (v2 — streaming):
//   • Reads dataset_rows in keyset-paginated batches (no offset O(N) cost)
//   • Looks up existing objects only for the PKs present in the current
//     batch (peak memory = O(batch_size), not O(dataset_size))
//   • No hard MAX_ROWS cap — supports million-row datasets
//   • Optional onProgress callback for status reporting
//

import { createClient } from '@supabase/supabase-js';
import { resolveDatasetRowSource } from '@/lib/lakehouse/read-router';
import { readDatasetPage } from '@/lib/lakehouse/read-client';
import { icebergIdentityReady } from '@/lib/lakehouse/freshness';
import { RESERVED_ROW_INDEX, RESERVED_ROW_ID } from '@/lib/types/iceberg-types';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

const BATCH_SIZE = 1000;          // rows pulled per dataset_rows page
const UPSERT_CHUNK = 200;         // objects upserted per supabase call
const PARALLEL_UPDATES = 50;      // concurrent UPDATEs for existing objects

export interface SyncResult {
  created: number;
  updated: number;
  matched: number;
  skipped: number;
  errors: string[];
}

export interface SyncProgress {
  processed: number;
  created: number;
  updated: number;
  matched: number;
  skipped: number;
}

/** How sync handles rows whose PK matches an existing object:
 *    `upsert` (default) — merge property_overrides + refresh name +
 *                          track new source dataset. Step E of
 *                          processBatch runs in full.
 *    `insert_only`      — leave existing objects untouched. Step E
 *                          is skipped; `result.updated` stays 0 and
 *                          `result.matched` counts the skipped PK
 *                          collisions for telemetry. Used by the
 *                          object_type `append_new` write strategy.
 */
export type SyncMode = 'upsert' | 'insert_only';

export async function syncDatasetToObjects(params: {
  objectTypeId: string;
  userId: string;
  datasetId: string;
  keyColumn?: string | null;
  mode?: SyncMode;
  onProgress?: (p: SyncProgress) => void | Promise<void>;
}): Promise<SyncResult> {
  const { objectTypeId, userId, datasetId, keyColumn, mode = 'upsert', onProgress } = params;
  const result: SyncResult = { created: 0, updated: 0, matched: 0, skipped: 0, errors: [] };

  try {
    // 1. Fetch object type config
    const { data: ot, error: otErr } = await supabaseAdmin
      .from('object_types')
      .select('primary_key_column, title_column, workspace_id')
      .eq('id', objectTypeId)
      .single();

    if (otErr || !ot) {
      result.errors.push('Object type not found');
      return result;
    }
    if (!ot.primary_key_column) {
      result.errors.push('Primary key column not configured — sync skipped');
      return result;
    }
    if (!ot.workspace_id) {
      result.errors.push('Object type has no workspace_id — sync skipped');
      return result;
    }

    const pkCol = ot.primary_key_column;
    const titleCol = ot.title_column;
    const dsKeyCol = keyColumn || pkCol;
    const workspaceId = ot.workspace_id;

    // Dataset schema — needed to decode complex columns on the Iceberg path.
    const { data: ds } = await supabaseAdmin
      .from('datasets')
      .select('schema')
      .eq('id', datasetId)
      .maybeSingle();
    const datasetSchema = Array.isArray(ds?.schema) ? ds.schema : [];

    // 2. Stream dataset_rows in keyset-paginated batches.
    //    Use row_index as the cursor — guaranteed monotonic, indexed.
    let cursor = -1;
    let totalProcessed = 0;

    const __src = await resolveDatasetRowSource('objects.sync', datasetId, { workspaceId });

    type SyncBatch = {
      data: Array<{ id: string; row_index: number; data: Record<string, unknown> }> | null;
      error: { message: string } | null;
    };

    // Fase 3 — objects.sync now defaults to Iceberg (EVENTUAL). Gate the Iceberg
    // path on identity readiness: the {id, row_index, data} shape needs the
    // reserved __row_id/__row_index columns, so only offer the executor once the
    // dataset is identity-backfilled — otherwise read from Postgres (no wasted
    // round-trip; the read-router keeps PG as the safety net regardless).
    const identityReady = await icebergIdentityReady(datasetId);

    // Keyset page over the Iceberg table, mapped to the SAME shape as the PG read.
    // References `cursor` by closure, so it advances with each iteration.
    const readIcebergPage = async (): Promise<SyncBatch> => {
      const page = await readDatasetPage(datasetId, {
        schema: datasetSchema,
        afterRowIndex: cursor,
        limit: BATCH_SIZE,
        includeIdentity: true,
      });
      const rows = page.rows.map((r) => {
        const data: Record<string, unknown> = { ...r };
        const row_index = Number(data[RESERVED_ROW_INDEX]);
        const id = String(data[RESERVED_ROW_ID]);
        delete data[RESERVED_ROW_INDEX];
        delete data[RESERVED_ROW_ID];
        return { id, row_index, data };
      });
      return { data: rows, error: null };
    };

    while (true) {
      const { data: batch, error: batchErr } = await __src.run<SyncBatch>({
        postgres: () => supabaseAdmin
          .from('dataset_rows')
          .select('id, row_index, data')
          .eq('dataset_id', datasetId)
          .gt('row_index', cursor)
          .order('row_index', { ascending: true })
          .limit(BATCH_SIZE),
        iceberg: identityReady ? readIcebergPage : undefined,
      });

      if (batchErr) {
        result.errors.push(`Failed to read rows after row_index ${cursor}: ${batchErr.message}`);
        break;
      }
      if (!batch || batch.length === 0) break;

      await processBatch(batch, objectTypeId, workspaceId, userId, datasetId, pkCol, titleCol, dsKeyCol, mode, result);

      cursor = batch[batch.length - 1].row_index;
      totalProcessed += batch.length;

      if (onProgress) {
        try {
          await onProgress({
            processed: totalProcessed,
            created: result.created,
            updated: result.updated,
            matched: result.matched,
            skipped: result.skipped,
          });
        } catch { /* progress is best-effort */ }
      }

      if (batch.length < BATCH_SIZE) break;
    }

    // 3. Refresh object count on the object type — exact count of active
    //    objects, matching the home card and detail view definition.
    const { count } = await supabaseAdmin
      .from('objects')
      .select('id', { count: 'exact', head: true })
      .eq('object_type_id', objectTypeId)
      .eq('status', 'active');
    await supabaseAdmin
      .from('object_types')
      .update({ object_count: count || 0, updated_at: new Date().toISOString() })
      .eq('id', objectTypeId);

  } catch (err: any) {
    result.errors.push(`Sync error: ${err.message}`);
  }

  return result;
}

// ── Process a single batch of dataset rows ─────────────────────────
//
// Bounded-memory algorithm: only the PKs of rows in this batch are
// used to look up existing objects. Peak memory is O(BATCH_SIZE), so
// the worker can sync arbitrarily large datasets without OOM.
async function processBatch(
  rows: { id: string; row_index: number; data: Record<string, any> }[],
  objectTypeId: string,
  workspaceId: string,
  userId: string,
  datasetId: string,
  pkCol: string,
  titleCol: string | null,
  dsKeyCol: string,
  mode: SyncMode,
  result: SyncResult,
) {
  // Step A — derive PK strings for this batch (skip invalid rows here so
  // we never query the DB for empty keys).
  type Prepared = { row: typeof rows[number]; pk: string };
  const prepared: Prepared[] = [];
  for (const row of rows) {
    const data = row.data;
    if (!data) { result.skipped++; continue; }
    const keyValue = data[dsKeyCol];
    if (keyValue == null || String(keyValue).trim() === '') { result.skipped++; continue; }
    const pk = String(keyValue).trim().substring(0, 200);
    prepared.push({ row, pk });
  }
  if (prepared.length === 0) return;

  // Step B — fetch only the existing objects whose PK is in this batch.
  // `.in()` keeps the query bounded to BATCH_SIZE primary keys.
  const pksInBatch = Array.from(new Set(prepared.map(p => p.pk)));
  const existingMap = new Map<string, {
    id: string;
    name: string;
    source_dataset_ids: string[];
    property_overrides: Record<string, any>;
  }>();

  // Supabase has a practical limit on `.in()` size — chunk to be safe.
  const IN_CHUNK = 500;
  for (let i = 0; i < pksInBatch.length; i += IN_CHUNK) {
    const slice = pksInBatch.slice(i, i + IN_CHUNK);
    const { data: existing } = await supabaseAdmin
      .from('objects')
      .select('id, primary_key, name, source_dataset_ids, property_overrides')
      .eq('object_type_id', objectTypeId)
      .eq('user_id', userId)
      .neq('status', 'archived')
      .in('primary_key', slice);
    for (const obj of existing || []) {
      existingMap.set(obj.primary_key, {
        id: obj.id,
        name: obj.name,
        source_dataset_ids: obj.source_dataset_ids || [],
        property_overrides: obj.property_overrides || {},
      });
    }
  }

  // Step C — classify into creates vs updates.
  const newObjects: any[] = [];
  const updates: {
    id: string;
    name: string;
    source_dataset_ids: string[];
    property_overrides: Record<string, any>;
    base_properties: Record<string, any>;
  }[] = [];

  for (const { row, pk } of prepared) {
    const data = row.data;
    const existing = existingMap.get(pk);

    if (existing) {
      result.matched++;
      const mergedOverrides = { ...existing.property_overrides };
      for (const [col, val] of Object.entries(data)) {
        if (col === dsKeyCol) continue;
        if (val != null) mergedOverrides[col] = val;
      }
      const newSourceIds = existing.source_dataset_ids.includes(datasetId)
        ? existing.source_dataset_ids
        : [...existing.source_dataset_ids, datasetId];

      let name = existing.name;
      if (titleCol && data[titleCol] != null && String(data[titleCol]).trim()) {
        const candidateName = String(data[titleCol]).trim().substring(0, 200);
        if (name === pk || !name) name = candidateName;
      }
      updates.push({
        id: existing.id,
        name,
        source_dataset_ids: newSourceIds,
        property_overrides: mergedOverrides,
        // Fase 3 · Track A — denormalise the synced row data so objects_resolved
        // + the auto-link trigger read it WITHOUT joining dataset_rows.
        base_properties: data,
      });
    } else {
      let name = pk;
      if (titleCol && data[titleCol] != null && String(data[titleCol]).trim()) {
        name = String(data[titleCol]).trim().substring(0, 200);
      }
      newObjects.push({
        object_type_id: objectTypeId,
        workspace_id: workspaceId,
        user_id: userId,
        name,
        primary_key: pk,
        dataset_row_id: row.id,
        source_dataset_ids: [datasetId],
        properties: {},
        property_overrides: {},
        // Fase 3 · Track A — denormalised synced row data (see updates above).
        base_properties: data,
        confidence: 1.0,
        status: 'active',
        created_by: 'dataset-sync',
      });
      // Prevent duplicate creates within the same batch when the dataset
      // contains multiple rows for the same PK.
      existingMap.set(pk, {
        id: '',
        name,
        source_dataset_ids: [datasetId],
        property_overrides: {},
      });
    }
  }

  // Step D — batch upsert new objects.
  for (let i = 0; i < newObjects.length; i += UPSERT_CHUNK) {
    const chunk = newObjects.slice(i, i + UPSERT_CHUNK);
    const { error } = await supabaseAdmin
      .from('objects')
      .upsert(chunk, { onConflict: 'object_type_id,user_id,primary_key' });
    if (error) {
      result.errors.push(`Create batch error: ${error.message}`);
    }
  }
  result.created += newObjects.length;

  // Step E — parallel update existing objects. Skipped entirely
  // under `insert_only` mode (append_new write strategy): we leave
  // existing objects untouched. `result.matched` already counted
  // these PK collisions in Step C — that's the right telemetry for
  // append_new ("rows we skipped because the PK already existed").
  if (mode === 'upsert') {
    for (let i = 0; i < updates.length; i += PARALLEL_UPDATES) {
      const chunk = updates.slice(i, i + PARALLEL_UPDATES);
      await Promise.all(chunk.map(u =>
        supabaseAdmin
          .from('objects')
          .update({
            name: u.name,
            source_dataset_ids: u.source_dataset_ids,
            property_overrides: u.property_overrides,
            base_properties: u.base_properties,
          })
          .eq('id', u.id)
      ));
    }
    result.updated += updates.length;
  }
}
