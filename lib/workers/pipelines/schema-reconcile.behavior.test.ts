// lib/workers/pipelines/schema-reconcile.behavior.test.ts
// ═══════════════════════════════════════════════════════════════════
// Behavior tests for `reconcileDatasetSchema` running against a real
// Postgres planner (via pglite). Validates that the JSONB-minus-text[]
// predicate behaves the way the production code assumes:
//   • Rows whose keys are a subset of expected → untouched (predicate
//     skips them, returns rowCount excludes them).
//   • Rows with stale keys → JSONB rewritten to keep ONLY expected
//     keys; values for expected keys preserved verbatim.
//   • Multiple datasets isolated → the WHERE dataset_id clause is
//     respected; reconciling dataset A doesn't touch dataset B.
//   • Empty expected set → bail out, never strip everything.
//   • Idempotent → second call is a no-op (rowCount = 0).
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createPgFixture,
  SOURCE_DS_ID,
  TARGET_DS_ID,
  type PgFixture,
} from './dataset-write-strategies/__tests__/pg-fixture';
import { reconcileDatasetSchema } from './schema-reconcile';

describe('reconcileDatasetSchema (pglite behavior)', () => {
  let fx: PgFixture;
  beforeEach(async () => { fx = await createPgFixture(); });
  afterEach(async () => { await fx.close(); });

  it('strips keys not in the expected set, preserves values for kept keys', async () => {
    await fx.seedRows(TARGET_DS_ID, [
      { id: 1, name: 'Alice', stale_col: 'remove_me' },
      { id: 2, name: 'Bob',   stale_col: 'remove_me_too' },
    ]);

    const result = await reconcileDatasetSchema(fx.client, TARGET_DS_ID, ['id', 'name']);

    expect(result.rowsReconciled).toBe(2);
    const dump = await fx.dumpRows(TARGET_DS_ID);
    expect(dump).toEqual([
      { row_index: 0, data: { id: 1, name: 'Alice' } },
      { row_index: 1, data: { id: 2, name: 'Bob'   } },
    ]);
  });

  it('leaves clean rows untouched (rowCount 0 when no stale keys)', async () => {
    await fx.seedRows(TARGET_DS_ID, [
      { id: 1, name: 'Alice' },
      { id: 2, name: 'Bob'   },
    ]);

    const result = await reconcileDatasetSchema(fx.client, TARGET_DS_ID, ['id', 'name']);

    expect(result.rowsReconciled).toBe(0);
    const dump = await fx.dumpRows(TARGET_DS_ID);
    expect(dump).toEqual([
      { row_index: 0, data: { id: 1, name: 'Alice' } },
      { row_index: 1, data: { id: 2, name: 'Bob'   } },
    ]);
  });

  it('handles mixed clean / stale rows in one pass', async () => {
    await fx.seedRows(TARGET_DS_ID, [
      { id: 1, name: 'Alice', ghost: 'gone' },
      { id: 2, name: 'Bob'   },
      { id: 3, name: 'Cara',  ghost: 'also gone', other_ghost: true },
    ]);

    const result = await reconcileDatasetSchema(fx.client, TARGET_DS_ID, ['id', 'name']);

    expect(result.rowsReconciled).toBe(2);
    const dump = await fx.dumpRows(TARGET_DS_ID);
    expect(dump).toEqual([
      { row_index: 0, data: { id: 1, name: 'Alice' } },
      { row_index: 1, data: { id: 2, name: 'Bob'   } },
      { row_index: 2, data: { id: 3, name: 'Cara'  } },
    ]);
  });

  it('isolates by dataset_id — reconciling one dataset does not touch siblings', async () => {
    await fx.seedRows(SOURCE_DS_ID, [
      // The "source" dataset acts as the sibling here — it has stale
      // keys but should NOT be reconciled because we pass the target id.
      { id: 1, value: 'untouched-sibling' },
    ]);
    await fx.seedRows(TARGET_DS_ID, [
      { id: 1, name: 'Alice', stale_col: 'gone' },
    ]);

    await reconcileDatasetSchema(fx.client, TARGET_DS_ID, ['id', 'name']);

    const targetDump = await fx.dumpRows(TARGET_DS_ID);
    const sourceDump = await fx.dumpRows(SOURCE_DS_ID);
    expect(targetDump).toEqual([
      { row_index: 0, data: { id: 1, name: 'Alice' } },
    ]);
    expect(sourceDump).toEqual([
      { row_index: 0, data: { id: 1, value: 'untouched-sibling' } },
    ]);
  });

  it('is idempotent — second call returns rowsReconciled=0', async () => {
    await fx.seedRows(TARGET_DS_ID, [
      { id: 1, name: 'Alice', stale: 'x' },
    ]);

    const first = await reconcileDatasetSchema(fx.client, TARGET_DS_ID, ['id', 'name']);
    const second = await reconcileDatasetSchema(fx.client, TARGET_DS_ID, ['id', 'name']);

    expect(first.rowsReconciled).toBe(1);
    expect(second.rowsReconciled).toBe(0);
  });

  it('bails out when expectedColumnNames is empty (does NOT wipe rows)', async () => {
    // Defensive — would otherwise strip every key and leave rows with
    // `'{}'::jsonb`. The materialiser already prevents this case via
    // the `outputSchema.length === 0` gate but we belt-and-brace it.
    await fx.seedRows(TARGET_DS_ID, [
      { id: 1, name: 'Alice' },
    ]);

    const result = await reconcileDatasetSchema(fx.client, TARGET_DS_ID, []);

    expect(result.rowsReconciled).toBe(0);
    const dump = await fx.dumpRows(TARGET_DS_ID);
    expect(dump).toEqual([
      { row_index: 0, data: { id: 1, name: 'Alice' } },
    ]);
  });

  it('preserves keys with quote-needing names (spaces, special chars)', async () => {
    // The `data - text[]` operator + `jsonb_each` handle quoted keys
    // natively — they treat key strings opaquely. Make sure our
    // helper doesn't accidentally lowercase or normalise.
    await fx.seedRows(TARGET_DS_ID, [
      { 'first name': 'Alice', 'phone#': '555-1234', stale: 'x' },
    ]);

    const result = await reconcileDatasetSchema(
      fx.client, TARGET_DS_ID, ['first name', 'phone#'],
    );

    expect(result.rowsReconciled).toBe(1);
    const dump = await fx.dumpRows(TARGET_DS_ID);
    expect(dump).toEqual([
      { row_index: 0, data: { 'first name': 'Alice', 'phone#': '555-1234' } },
    ]);
  });

  it('preserves null / boolean / nested object values for kept keys', async () => {
    // jsonb_each yields the original `v` jsonb value untouched; we
    // re-aggregate via jsonb_object_agg so non-string scalars + nested
    // structures round-trip without coercion.
    await fx.seedRows(TARGET_DS_ID, [
      {
        id: 1,
        is_active: true,
        notes: null,
        metadata: { nested: 'kept', deeper: { level: 2 } },
        stale: 'removed',
      },
    ]);

    const result = await reconcileDatasetSchema(
      fx.client, TARGET_DS_ID, ['id', 'is_active', 'notes', 'metadata'],
    );

    expect(result.rowsReconciled).toBe(1);
    const dump = await fx.dumpRows(TARGET_DS_ID);
    expect(dump[0].data).toEqual({
      id: 1,
      is_active: true,
      notes: null,
      metadata: { nested: 'kept', deeper: { level: 2 } },
    });
  });

  it('handles a row that has ZERO expected keys (e.g. completely-changed schema)', async () => {
    // Edge: the expected schema doesn't overlap with what the row has.
    // The row should collapse to `'{}'::jsonb` since none of its keys
    // are in the expected set. This is the "user excluded ALL prior
    // columns and added new ones" scenario.
    await fx.seedRows(TARGET_DS_ID, [
      { ghost_a: 1, ghost_b: 2 },
    ]);

    const result = await reconcileDatasetSchema(fx.client, TARGET_DS_ID, ['new_col']);

    expect(result.rowsReconciled).toBe(1);
    const dump = await fx.dumpRows(TARGET_DS_ID);
    expect(dump[0].data).toEqual({});
  });

  it('returns rowsReconciled=0 when the dataset has no rows at all', async () => {
    const result = await reconcileDatasetSchema(fx.client, TARGET_DS_ID, ['id', 'name']);
    expect(result.rowsReconciled).toBe(0);
  });
});
