// lib/workers/pipelines/dataset-write-strategies/snapshot-replace.test.ts
// ═══════════════════════════════════════════════════════════════════
// Snapshot-replace strategy unit tests.
//
// D·5 · estas pruebas miraban `apply()` —la cadena de CTE que leía el
// target, deduplicaba, lo borraba y reinsertaba la unión, todo contra el
// plano de datos de Postgres— y se han reapuntado al CÓMPUTO. La partición
// queda nítida: aquí se prueba el DEDUP dentro del lote (last-wins por PK,
// que sigue siendo cosa nuestra); la PRESERVACIÓN de lo que ya estaba ya no
// se prueba aquí porque ya no se hace aquí — la declara `nativeReplayMode:
// 'upsert'` y la ejecuta el motor sobre la tabla Iceberg.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import { computeReplaceSql, snapshotReplaceStrategy } from './snapshot-replace';
import { makeCtx } from './_test-helpers';

const SCHEMA = [
  { name: 'id',     type: 'Integer', nullable: false },
  { name: 'name',   type: 'String',  nullable: true  },
  { name: 'region', type: 'String',  nullable: true  },
];

const ctx = (over: Parameters<typeof makeCtx>[0] = {}) => makeCtx({
  primaryKeys: ['id'],
  outputSchema: SCHEMA,
  upstreamSchema: SCHEMA,
  ...over,
});

describe('snapshot-replace compute', () => {
  it('dedupes the batch last-wins per PK via DISTINCT ON + __src_row_index__ DESC', () => {
    const { sql } = computeReplaceSql(ctx());
    expect(sql).toContain('DISTINCT ON');
    expect(sql).toMatch(/ORDER BY[\s\S]+__src_row_index__"?\s+DESC/);
  });

  it('strips the __src_row_index__ tie-break helper from the emitted JSON', () => {
    const { sql } = computeReplaceSql(ctx());
    expect(sql).toContain(`(to_jsonb(__new_deduped__.*) - '__src_row_index__') AS data`);
  });

  it('honours composite PK ordering in DISTINCT ON / ORDER BY', () => {
    const { sql } = computeReplaceSql(ctx({ primaryKeys: ['region', 'id'] }));
    expect(sql).toMatch(/DISTINCT ON \("region", "id"\)/);
  });

  it('never reads the target — preservation is the engine\'s (upsert), not the SQL\'s', () => {
    const { sql } = computeReplaceSql(ctx());
    expect(sql).not.toMatch(/INSERT\s+INTO/);
    expect(sql).not.toMatch(/DELETE\s+FROM/);
    expect(sql).not.toContain('__preserved__');
    expect(sql).not.toContain('__wipe__');
    expect(sql).not.toContain('NOT EXISTS');
    expect(snapshotReplaceStrategy.nativeReplayMode).toBe('upsert');
  });

  it('scans the hydrated source table, bound as $1', () => {
    const { sql, params } = computeReplaceSql(ctx({
      sourceTable: '__src_hydrated_2',
      sourceDatasetId: 'SRC',
    }));
    expect(sql).toContain('FROM __src_hydrated_2');
    expect(sql).toContain('WHERE dataset_id = $1');
    expect(params).toEqual(['SRC']);
  });

  it('narrows the scan to the (low, high] window on an incremental build', () => {
    const { sql, params } = computeReplaceSql(ctx({
      sourceDatasetId: 'SRC',
      sourceDelta: { low: 'LO', high: 'HI' },
    }));
    expect(sql).toContain('$2');
    expect(sql).toContain('$3');
    expect(params).toEqual(['SRC', 'LO', 'HI']);
  });

  it('exports the same compute on the strategy object', () => {
    expect(snapshotReplaceStrategy.computeReplaceSql).toBe(computeReplaceSql);
  });
});
