// app/api/model/objects/sync.ts
// ═══════════════════════════════════════════════════════════════════
// Dataset → Objects synchronization
// ═══════════════════════════════════════════════════════════════════
//
// Converts dataset_rows into objects when a dataset is linked to an
// object type. All datasets are treated equally (no primary/enrichment
// distinction for object creation):
//
//   - If a row's PK matches an existing object → enrich it
//     (update source_dataset_ids, merge property_overrides)
//   - If the PK is new → create a new object
//
// Called from:
//   - PUT /api/model (resource: 'datasets') — after linking a dataset
//   - PUT /api/model (general update) — when primary_key_column or
//     title_column changes on the object type
//

import { createClient } from '@supabase/supabase-js';
import { netSync } from '@/lib/canvas/helper/sync-triggers';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

const BATCH_SIZE = 200;
const MAX_ROWS = 10_000;

export interface SyncResult {
  created: number;
  updated: number;
  matched: number;
  skipped: number;
  errors: string[];
}

export async function syncDatasetToObjects(params: {
  objectTypeId: string;
  userId: string;
  datasetId: string;
  keyColumn?: string | null;
}): Promise<SyncResult> {
  const { objectTypeId, userId, datasetId, keyColumn } = params;
  const result: SyncResult = { created: 0, updated: 0, matched: 0, skipped: 0, errors: [] };

  try {
    // 1. Fetch object type config
    const { data: ot, error: otErr } = await supabaseAdmin
      .from('object_types')
      .select('primary_key_column, title_column')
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

    // 2. Read dataset rows (paginated)
    const allRows: { id: string; data: Record<string, any> }[] = [];
    let offset = 0;
    while (offset < MAX_ROWS) {
      const { data: batch, error: batchErr } = await supabaseAdmin
        .from('dataset_rows')
        .select('id, data')
        .eq('dataset_id', datasetId)
        .order('created_at', { ascending: true })
        .range(offset, offset + 999);

      if (batchErr) {
        result.errors.push(`Failed to read rows at offset ${offset}: ${batchErr.message}`);
        break;
      }
      if (!batch || batch.length === 0) break;
      allRows.push(...batch);
      if (batch.length < 1000) break;
      offset += 1000;
    }

    if (allRows.length === 0) return result;

    const pkCol = ot.primary_key_column;
    const titleCol = ot.title_column; // may be null
    // Use the explicit key column mapping, or fall back to pkCol
    const dsKeyCol = keyColumn || pkCol;

    // 3. Unified sync: upsert all rows as objects
    await syncDataset(allRows, objectTypeId, userId, datasetId, pkCol, titleCol, dsKeyCol, result);

    // 4. Update object count on the object type
    const { count } = await supabaseAdmin
      .from('objects')
      .select('id', { count: 'exact', head: true })
      .eq('object_type_id', objectTypeId)
      .neq('status', 'archived');
    await supabaseAdmin
      .from('object_types')
      .update({ object_count: count || 0, updated_at: new Date().toISOString() })
      .eq('id', objectTypeId);

    // 5. Notify Neo4j sync
    if (result.created > 0 || result.updated > 0) {
      await netSync.objectsChanged(userId, objectTypeId, result.created + result.updated).catch(() => {});
    }

  } catch (err: any) {
    result.errors.push(`Sync error: ${err.message}`);
  }

  return result;
}

// ── Unified dataset sync ─────────────────────────────────────────
//
// Every dataset is treated the same way:
//   1. Read existing objects into a PK → object map
//   2. For each row:
//      - If PK matches an existing object → update (merge overrides, add source)
//      - If PK is new → create a new object
//   3. Batch upsert new objects, batch update existing ones

async function syncDataset(
  rows: { id: string; data: Record<string, any> }[],
  objectTypeId: string,
  userId: string,
  datasetId: string,
  pkCol: string,
  titleCol: string | null,
  dsKeyCol: string,
  result: SyncResult,
) {
  // ── 1. Load existing objects ──
  const existingMap = new Map<string, {
    id: string;
    name: string;
    source_dataset_ids: string[];
    property_overrides: Record<string, any>;
  }>();
  let offset = 0;
  while (true) {
    const { data: objs } = await supabaseAdmin
      .from('objects')
      .select('id, primary_key, name, source_dataset_ids, property_overrides')
      .eq('object_type_id', objectTypeId)
      .eq('user_id', userId)
      .neq('status', 'archived')
      .range(offset, offset + 999);

    if (!objs || objs.length === 0) break;
    for (const obj of objs) {
      existingMap.set(obj.primary_key, {
        id: obj.id,
        name: obj.name,
        source_dataset_ids: obj.source_dataset_ids || [],
        property_overrides: obj.property_overrides || {},
      });
    }
    if (objs.length < 1000) break;
    offset += 1000;
  }

  // ── 2. Classify rows into creates vs updates ──
  const newObjects: any[] = [];
  const updates: {
    id: string;
    name: string;
    source_dataset_ids: string[];
    property_overrides: Record<string, any>;
  }[] = [];

  for (const row of rows) {
    const data = row.data;
    if (!data) { result.skipped++; continue; }

    const keyValue = data[dsKeyCol];
    if (keyValue == null || String(keyValue).trim() === '') { result.skipped++; continue; }
    const pk = String(keyValue).trim().substring(0, 200);

    const existing = existingMap.get(pk);

    if (existing) {
      // ── Existing object: enrich ──
      result.matched++;

      // Merge row columns into property_overrides (skip the key column)
      const mergedOverrides = { ...existing.property_overrides };
      for (const [col, val] of Object.entries(data)) {
        if (col === dsKeyCol) continue;
        if (val != null) mergedOverrides[col] = val;
      }

      const newSourceIds = existing.source_dataset_ids.includes(datasetId)
        ? existing.source_dataset_ids
        : [...existing.source_dataset_ids, datasetId];

      // Update name from title_column if this dataset has it and existing name is just the PK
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
      });
    } else {
      // ── New object: create ──
      // Name: use title_column if available, otherwise PK
      let name = pk;
      if (titleCol && data[titleCol] != null && String(data[titleCol]).trim()) {
        name = String(data[titleCol]).trim().substring(0, 200);
      }

      newObjects.push({
        object_type_id: objectTypeId,
        user_id: userId,
        name,
        primary_key: pk,
        dataset_row_id: row.id,
        source_dataset_ids: [datasetId],
        properties: {},
        property_overrides: {},
        confidence: 1.0,
        status: 'active',
        created_by: 'dataset-sync',
      });

      // Add to map so subsequent rows with same PK don't create duplicates
      existingMap.set(pk, {
        id: '', // will be set by DB
        name,
        source_dataset_ids: [datasetId],
        property_overrides: {},
      });
    }
  }

  // ── 3. Batch insert new objects ──
  for (let i = 0; i < newObjects.length; i += BATCH_SIZE) {
    const chunk = newObjects.slice(i, i + BATCH_SIZE);
    const { error } = await supabaseAdmin
      .from('objects')
      .upsert(chunk, { onConflict: 'object_type_id,user_id,primary_key' });

    if (error) {
      result.errors.push(`Create batch ${Math.floor(i / BATCH_SIZE) + 1} error: ${error.message}`);
    }
  }
  result.created = newObjects.length;

  // ── 4. Batch update existing objects ──
  const PARALLEL = 50;
  for (let i = 0; i < updates.length; i += PARALLEL) {
    const chunk = updates.slice(i, i + PARALLEL);
    await Promise.all(chunk.map(u =>
      supabaseAdmin
        .from('objects')
        .update({
          name: u.name,
          source_dataset_ids: u.source_dataset_ids,
          property_overrides: u.property_overrides,
        })
        .eq('id', u.id)
    ));
  }
  result.updated = updates.length;
}
