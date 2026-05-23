// lib/workers/pipelines/object-type-write-strategies/types.ts
// ═══════════════════════════════════════════════════════════════════
// Shared interfaces for the object_type write-strategy family. Each
// strategy implements `apply(ctx)` and dispatches to
// `syncDatasetToObjects` with the appropriate `mode` flag.
//
// Differs from the dataset strategy family in three important ways:
//
//   1. No `client: PoolClient` in the context. Object writes go
//      through `supabaseAdmin` (REST), not the materialiser's PG
//      transaction. The materialiser's SAVEPOINT therefore does NOT
//      cover strategy writes — partial failures land partial data.
//      This is a pre-existing condition (mirrors how the current
//      materialiser already calls sync); the strategy layer just
//      preserves it. Phase D will revisit if atomicity becomes a
//      real requirement.
//
//   2. PK is single-column. `object_types.primary_key_column` is a
//      single TEXT field; the picker enforces `max: 1` upstream.
//      `keyColumn` is a single string, not an array.
//
//   3. Re-uses the dataset family's `WriteResult` shape. The
//      semantics shift slightly:
//        rowsWritten   = newly-created objects
//        rowsPreserved = existing objects whose property_overrides
//                        got merged (snapshot_replace only; 0 for
//                        append_new since we don't touch existing)
//        rowsSkipped   = PK collisions (append_new) or null-PK
//                        rows (both modes)
// ═══════════════════════════════════════════════════════════════════

import type { WriteResult } from '../dataset-write-strategies/types';

export type { WriteResult };

export interface ObjectTypeWriteContext {
  /** The produced object_type row's id. Set by the materialiser
   *  before invoking the strategy (create-or-reuse already resolved). */
  objectTypeId: string;
  /** Workspace owning the type and its objects (tenancy + the
   *  workspace_id column of every inserted object row). */
  workspaceId: string;
  /** User id the deploy is running on behalf of — populates
   *  `objects.user_id` so per-user filters in the sync helper hit
   *  the right rows. */
  userId: string;
  /** Source dataset id whose rows feed this materialise. Sync
   *  streams `dataset_rows WHERE dataset_id = $datasetId`. */
  datasetId: string;
  /** Upstream column name in `dataset_rows.data` JSONB that holds
   *  the primary-key value. Single-column by design (see header). */
  keyColumn: string;
  /** Output's user-facing name. Threaded through purely for the
   *  prefix on error messages so the deploy panel's failure row
   *  reads cleanly. */
  outputName: string;
}

export interface ObjectTypeWriteStrategy {
  apply(ctx: ObjectTypeWriteContext): Promise<WriteResult>;
}
