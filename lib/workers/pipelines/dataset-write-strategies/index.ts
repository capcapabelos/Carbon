// lib/workers/pipelines/dataset-write-strategies/index.ts
// ═══════════════════════════════════════════════════════════════════
// Public entry point for the dataset write-strategy family.
//
// `resolveStrategy(mode)` is the single seam between the materialiser
// and the per-mode write implementations. Adding a new mode = drop
// in a new file under this directory + add one line to the switch.
// Removing a mode = delete the file + drop the case (callers are
// type-checked, so the build catches stragglers).
//
// Implementation phases:
//   Phase A (done) — scaffolding + spec plumbing; all four modes
//                    resolved to snapshot_replace behavior.
//   Phase B (done) — real per-mode SQL: append_always, append_new,
//                    snapshot_replace MERGE. PK validation pre-flight.
//                    `default` permanently aliases snapshot_replace.
//   Phase C (done) — error class + structured logging + WriteResult
//                    telemetry + unit tests (pure helpers + SQL
//                    composition assertions via mocked PoolClient).
//   Phase D (done) — real-PG behavior tests via in-memory pglite
//                    (`@electric-sql/pglite`). The strategies' SQL
//                    runs against an actual PG planner per test, so
//                    we validate end-to-end:
//                      • snapshot_replace MERGE preserves the right
//                        previous rows + last-wins on intra-source
//                        duplicates
//                      • append_new's NOT EXISTS / IS NOT DISTINCT
//                        FROM anti-join skips colliding PKs (incl.
//                        NULL-NULL match)
//                      • append_always continues the row_index
//                        sequence cleanly
//                      • default produces byte-identical output to
//                        snapshot_replace (alias contract)
//                    Tests live in `./__tests__/*.behavior.test.ts`
//                    with the shared `./__tests__/pg-fixture.ts`
//                    helper. No Docker, no external services — runs
//                    anywhere npm runs.
// ═══════════════════════════════════════════════════════════════════

import type { WriteMode } from '@/lib/pipelines/writeMode';
import type { WriteStrategy } from './types';
import { snapshotReplaceStrategy } from './snapshot-replace';
import { appendNewStrategy } from './append-new';
import { appendAlwaysStrategy } from './append-always';
import { defaultStrategy } from './default';

export type { WriteContext, WriteResult, WriteStrategy } from './types';

/** Return the strategy for the requested mode. Exhaustive switch so
 *  TypeScript fails the build when a new WriteMode is added without
 *  a corresponding strategy. The `never` cast in the default branch
 *  is the compile-time canary. */
export function resolveStrategy(mode: WriteMode): WriteStrategy {
  switch (mode) {
    case 'default':          return defaultStrategy;
    case 'snapshot_replace': return snapshotReplaceStrategy;
    case 'append_new':       return appendNewStrategy;
    case 'append_always':    return appendAlwaysStrategy;
    default: {
      const _exhaustive: never = mode;
      throw new Error(`Unknown write mode: ${String(_exhaustive)}`);
    }
  }
}
