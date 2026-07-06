// lib/workers/pipelines/dataset-write-strategies/default.ts
// ═══════════════════════════════════════════════════════════════════
// Default write strategy.
//
// Permanent alias to `snapshot_replace` — `default` is the user-facing
// "let me decide" entry, and until upstream emits transaction-type
// metadata (APPEND / SNAPSHOT / UPDATE per build) we can't actually
// decide. The most conservative fallback is the MERGE-by-PK semantics
// of snapshot_replace, which preserves data across re-deploys when
// the upstream loses rows by accident.
//
// When the metadata lands, this file gains a real `apply` that
// inspects upstream txn kinds and dispatches between snapshot_replace
// (when ANY input is a SNAPSHOT) and append_always (when all inputs
// are pure APPEND). The other strategies don't change.
// ═══════════════════════════════════════════════════════════════════

import type { WriteStrategy } from './types';
import { apply as snapshotReplaceApply, computeReplaceSql as snapshotReplaceCompute } from './snapshot-replace';

export const defaultStrategy: WriteStrategy = {
  apply: snapshotReplaceApply,
  // 2d.2: `default` is a permanent alias to snapshot_replace, so its native
  // replace-first compute is the same PK-dedup projection.
  computeReplaceSql: snapshotReplaceCompute,
};
