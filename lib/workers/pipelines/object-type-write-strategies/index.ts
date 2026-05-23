// lib/workers/pipelines/object-type-write-strategies/index.ts
// ═══════════════════════════════════════════════════════════════════
// Public entry point for the object_type write-strategy family.
//
// `resolveObjectTypeStrategy(mode)` is the seam between the
// materialiser and the per-mode object writers. Mirrors the dataset
// resolver but only handles the 3 modes the catalog's
// `availableFor` permits for object_type outputs (default,
// snapshot_replace, append_new). `append_always` is intentionally
// absent — the UNIQUE constraint on (workspace_id, object_type_id,
// primary_key) makes duplicate-PK inserts impossible at the data
// layer, so the popover hides it via `writeModesForKind` and the
// resolver throws if a legacy spec smuggles it through.
//
// Exhaustive switch means a new WriteMode addition fails the build
// here too — no silent fallthrough, no untyped string drift.
//
// Implementation phases (mirrors dataset side):
//   Phase A (done) — catalog kind-awareness, UI popover wiring for
//                    object_type, PK picker single-select.
//   Phase B (done) — real strategies wrapping `syncDatasetToObjects`
//                    with `mode: 'upsert' | 'insert_only'`, PK
//                    validation (existence + primary_key_column_
//                    changed guard for append_new), structured
//                    logging.
//   Phase C (done) — error class shared with dataset family, PK
//                    validation tests + per-strategy tests (mocked
//                    sync) + resolver coverage + default alias
//                    parity tests.
//
// ── PHASE D — real-Supabase integration tests (DEFERRED) ──────────
//
// Why the dataset side could ship Phase D and this side can't (yet):
//
//   • Dataset strategies emit raw PG SQL via a `PoolClient`. We
//     unblocked Phase D for them with `@electric-sql/pglite` —
//     in-memory PG, no Docker, runs in any node env. Tests live in
//     `dataset-write-strategies/__tests__/*.behavior.test.ts`.
//
//   • Object_type strategies are thin wrappers around
//     `syncDatasetToObjects`, which talks to `supabaseAdmin` — the
//     Supabase JS client speaks HTTP/REST to a real Supabase
//     instance (PostgREST + auth + RLS). Pglite is a PG engine, not
//     a Supabase REST emulator, so it cannot stand in here.
//
// What Phase D requires for object_type behavior tests:
//
//   1. A real Supabase test environment — either cloud (test
//      project with isolated schema) or local (docker-compose with
//      postgres + postgrest + studio). The repo currently has
//      neither; `tests/setup.ts` only stubs env vars.
//   2. Per-test fixture: seed `object_types` + `objects` +
//      `dataset_rows` rows directly into the test instance, run
//      the strategy through the real sync engine, assert the
//      resulting object state via supabase-js queries.
//   3. CI workflow that boots the Supabase test instance, runs
//      migrations, executes the suite, tears down. The repo has
//      no `.github/workflows/` yet, so the CI hookup itself is a
//      prerequisite.
//
// The four behavior tests this would unlock (matching the dataset
// suite's shape so reviewers can grep across both):
//   • snapshot_replace: existing object's property_overrides merge;
//     new PK creates; old PK absent from source survives.
//   • append_new: new PK creates; existing PK left untouched
//     (property_overrides + name unchanged); rowsSkipped counts
//     PK collisions correctly.
//   • default: alias parity vs snapshot_replace.
//   • PK-column-changed guard fires on append_new re-deploy with
//     a different primary_key_column (this one CAN be tested with
//     mocked Supabase since it throws BEFORE the sync call — a
//     possible Phase C.5 if we want partial coverage sooner).
//
// Until Phase D lands, object_type strategies are validated via
// the deploy flow + the structured log line
// `[object-type-write-strategy] applied { writeMode, pkColumn,
// rowsWritten, rowsSkipped, rowsPreserved, durationMs }`.
// ═══════════════════════════════════════════════════════════════════

import type { WriteMode } from '@/lib/pipelines/writeMode';
import type { ObjectTypeWriteStrategy } from './types';
import { snapshotReplaceStrategy } from './snapshot-replace';
import { appendNewStrategy } from './append-new';
import { defaultStrategy } from './default';

export type {
  ObjectTypeWriteContext,
  ObjectTypeWriteStrategy,
  WriteResult,
} from './types';

export function resolveObjectTypeStrategy(mode: WriteMode): ObjectTypeWriteStrategy {
  switch (mode) {
    case 'default':          return defaultStrategy;
    case 'snapshot_replace': return snapshotReplaceStrategy;
    case 'append_new':       return appendNewStrategy;
    case 'append_always':
      // Defence-in-depth: the catalog filters this mode out of the
      // object_type submenu, and `resolveWriteMode(raw, 'object_type')`
      // at the context layer downgrades stored `append_always` to
      // `default`. If we still end up here, something bypassed both
      // guards — fail loud rather than silently corrupt the type.
      throw new Error(
        'object_type outputs do not support the append_always write mode ' +
        '(UNIQUE constraint on objects.primary_key blocks duplicates)',
      );
    default: {
      const _exhaustive: never = mode;
      throw new Error(`Unknown write mode: ${String(_exhaustive)}`);
    }
  }
}
