// lib/workers/pipelines/dataset-write-strategies/append-new.test.ts
// ═══════════════════════════════════════════════════════════════════
// Append-only-new-rows strategy unit tests.
//
// D·5 · estas pruebas miraban `apply()`, que hacía el anti-join contra
// los PK del target DENTRO del SQL, contra el plano de datos de Postgres.
// Se han reapuntado al CÓMPUTO, y con ello afirman la frontera nueva: el
// cómputo NO anti-junta —es deliberadamente la proyección desnuda— porque
// el filtrado por PK se hace ahora en Node, leyendo el target por la
// puerta (`buildAppendNewFilter`, señalizado con `nativeAppendNew`).
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import { computeReplaceSql, appendNewStrategy } from './append-new';
import { makeCtx } from './_test-helpers';

const SCHEMA = [
  { name: 'id',    type: 'Integer', nullable: false },
  { name: 'name',  type: 'String',  nullable: true  },
  { name: 'email', type: 'String',  nullable: true  },
];

describe('append-new compute', () => {
  it('emits one `data jsonb` per row — no INSERT, no row_index', () => {
    const { sql } = computeReplaceSql(makeCtx({
      primaryKeys: ['id'],
      outputSchema: SCHEMA,
      upstreamSchema: SCHEMA,
    }));
    expect(sql).toContain('SELECT to_jsonb(__final__.*) AS data FROM __final__');
    expect(sql).not.toMatch(/INSERT\s+INTO/);
    expect(sql).not.toContain('row_index');
  });

  it('does NOT anti-join in SQL — the PK filter moved to the door-read in Node', () => {
    const { sql } = computeReplaceSql(makeCtx({
      primaryKeys: ['id'],
      outputSchema: SCHEMA,
      upstreamSchema: SCHEMA,
    }));
    expect(sql).not.toContain('NOT EXISTS');
    expect(sql).not.toContain('IS NOT DISTINCT FROM');
    expect(sql).not.toContain('__existing_pks__');
    // …and the strategy says so, which is what makes the materialiser do it.
    expect(appendNewStrategy.nativeAppendNew).toBe(true);
    // Mutually exclusive with a server-side replay mode.
    expect(appendNewStrategy.nativeReplayMode).toBeUndefined();
  });

  it('scans the hydrated source table, bound as $1', () => {
    const { sql, params } = computeReplaceSql(makeCtx({
      sourceTable: '__src_hydrated_3',
      sourceDatasetId: 'SRC',
      primaryKeys: ['id'],
      outputSchema: SCHEMA,
      upstreamSchema: SCHEMA,
    }));
    expect(sql).toContain('FROM __src_hydrated_3');
    expect(sql).toContain('WHERE dataset_id = $1');
    expect(params).toEqual(['SRC']);
  });

  it('narrows the scan to the (low, high] window on an incremental build', () => {
    const { sql, params } = computeReplaceSql(makeCtx({
      sourceDatasetId: 'SRC',
      primaryKeys: ['id'],
      outputSchema: SCHEMA,
      upstreamSchema: SCHEMA,
      sourceDelta: { low: 'LO', high: 'HI' },
    }));
    expect(sql).toContain('$2');
    expect(sql).toContain('$3');
    expect(params).toEqual(['SRC', 'LO', 'HI']);
  });

  it('exports the same compute on the strategy object', () => {
    expect(appendNewStrategy.computeReplaceSql).toBe(computeReplaceSql);
  });
});
