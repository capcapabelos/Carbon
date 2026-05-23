// lib/workers/pipelines/object-type-write-strategies/append-new.ts
// ═══════════════════════════════════════════════════════════════════
// Append-only-new-rows strategy for object_type outputs.
//
// Semantics: insert objects for source rows whose PK isn't already
// in the target object_type. Existing objects are NEVER touched —
// no property_overrides merge, no name refresh, no source_dataset_id
// append. The PK-collision skip is the entire point of the mode.
//
// Mechanism: delegates to `syncDatasetToObjects(mode: 'insert_only')`.
// The sync helper still runs Steps A–D (derive PKs, fetch existing
// matches, classify creates vs matches, upsert creates) but skips
// Step E (the parallel UPDATE of matched rows). `result.matched`
// counts collisions for telemetry; `result.updated` stays 0.
//
// WriteResult mapping from SyncResult:
//   rowsWritten   ← created       (Step D — new objects)
//   rowsPreserved ← 0             (we didn't touch existing; they're
//                                  left intact but not "preserved by
//                                  this operation" in the WriteResult
//                                  sense — that field tracks active
//                                  preservation work, of which there
//                                  is none in append_new)
//   rowsSkipped   ← matched +     (PK collisions skipped)
//                   skipped       (null / blank PK rows)
// ═══════════════════════════════════════════════════════════════════

import { syncDatasetToObjects } from '@/app/api/model/objects/sync';
import type {
  ObjectTypeWriteContext,
  ObjectTypeWriteStrategy,
  WriteResult,
} from './types';

export async function apply(ctx: ObjectTypeWriteContext): Promise<WriteResult> {
  const syncResult = await syncDatasetToObjects({
    objectTypeId: ctx.objectTypeId,
    userId:       ctx.userId,
    datasetId:    ctx.datasetId,
    keyColumn:    ctx.keyColumn,
    mode:         'insert_only',
  });

  if (syncResult.errors.length > 0) {
    throw new Error(`Output "${ctx.outputName}": ${syncResult.errors[0]}`);
  }

  return {
    rowsWritten:   syncResult.created,
    rowsSkipped:   syncResult.matched + syncResult.skipped,
    rowsPreserved: 0,
  };
}

export const appendNewStrategy: ObjectTypeWriteStrategy = { apply };
