// lib/workers/pipelines/object-type-write-strategies/snapshot-replace.ts
// ═══════════════════════════════════════════════════════════════════
// Snapshot-replace strategy for object_type outputs.
//
// Semantics: merge by primary key. Source rows whose PK matches an
// existing object get their property_overrides refreshed + the new
// source dataset id appended to `source_dataset_ids`. Source rows
// with a new PK become new objects. Existing objects whose PK isn't
// in the source ARE PRESERVED (sync doesn't delete) — matching the
// dataset-side `snapshot_replace` invariant of "preserve previous
// rows not in new".
//
// Mechanism: delegates to `syncDatasetToObjects(mode: 'upsert')`,
// which is the production-grade sync that's already wired for
// million-row datasets, keyset-paginated batch reads, parallel
// upserts and per-PK ON CONFLICT collision resolution. We get
// behavior parity with the legacy materialiser (which called sync
// unconditionally) for free — `snapshot_replace` IS the current
// default semantic, just labelled.
//
// WriteResult mapping from SyncResult:
//   rowsWritten   ← created   (Step D — new objects)
//   rowsPreserved ← updated   (Step E — existing objects refreshed)
//   rowsSkipped   ← skipped   (null / blank PK rows)
//   matched count is folded into preserved (every match becomes
//   an update in upsert mode); reporting it separately would be
//   redundant.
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
    mode:         'upsert',
  });

  if (syncResult.errors.length > 0) {
    // Surface the first error verbatim — matches the legacy
    // materialiser's failure path so the deploy panel keeps reading
    // the same shape on `e.message`.
    throw new Error(`Output "${ctx.outputName}": ${syncResult.errors[0]}`);
  }

  return {
    rowsWritten:   syncResult.created,
    rowsSkipped:   syncResult.skipped,
    rowsPreserved: syncResult.updated,
  };
}

export const snapshotReplaceStrategy: ObjectTypeWriteStrategy = { apply };
