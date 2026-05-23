// lib/workers/pipelines/object-type-write-strategies/default.ts
// ═══════════════════════════════════════════════════════════════════
// Default write strategy for object_type outputs.
//
// Permanent alias to `snapshot_replace` (same semantic, same sync
// invocation). Mirrors the dataset family's default — until upstream
// transaction-type metadata lands, "Default" means "let the system
// pick a safe path", and the safest path for object_types is the
// upsert-by-PK behavior that's already the materialiser's status quo.
//
// When txn-type metadata arrives, this file gains a real `apply`
// that branches by inspecting upstream transaction kinds. The other
// strategies don't change.
// ═══════════════════════════════════════════════════════════════════

import type { ObjectTypeWriteStrategy } from './types';
import { apply as snapshotReplaceApply } from './snapshot-replace';

export const defaultStrategy: ObjectTypeWriteStrategy = {
  apply: snapshotReplaceApply,
};
