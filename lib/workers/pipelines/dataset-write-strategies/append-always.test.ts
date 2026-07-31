// lib/workers/pipelines/dataset-write-strategies/append-always.test.ts
// ═══════════════════════════════════════════════════════════════════
// Append-always strategy unit tests.
//
// D·5 · estas pruebas miraban `apply()` — la sentencia contra el plano de
// datos de Postgres— y se han REAPUNTADO a lo único que la estrategia
// aporta hoy: el CÓMPUTO. Lo que `apply` hacía además de computar (la
// acumulación sobre lo ya escrito) no se prueba aquí porque ya no se hace
// aquí: la declara `nativeReplayMode: 'append'` y la ejecuta el motor.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import { computeReplaceSql, appendAlwaysStrategy } from './append-always';
import { makeCtx } from './_test-helpers';

describe('append-always compute', () => {
  it('emits one `data jsonb` per row — no INSERT, no row_index, no target read', () => {
    const { sql } = computeReplaceSql(makeCtx());
    expect(sql).toContain('SELECT to_jsonb(__final__.*) AS data FROM __final__');
    expect(sql).not.toMatch(/INSERT\s+INTO/);
    expect(sql).not.toContain('row_index');
    // The target is never read: no dedup, no anti-join, no MAX() continuation.
    expect(sql).not.toContain('NOT EXISTS');
    expect(sql).not.toContain('DISTINCT ON');
    expect(sql).not.toContain('MAX(');
  });

  it('scans the hydrated source table the materialiser resolved, bound as $1', () => {
    const { sql, params } = computeReplaceSql(makeCtx({
      sourceTable: '__src_hydrated_7',
      sourceDatasetId: 'SRC',
    }));
    expect(sql).toContain('FROM __src_hydrated_7');
    expect(sql).toContain('WHERE dataset_id = $1');
    expect(params).toEqual(['SRC']);
  });

  it('narrows the scan to the (low, high] window on an incremental build', () => {
    const { sql, params } = computeReplaceSql(makeCtx({
      sourceDatasetId: 'SRC',
      sourceDelta: { low: 'LO', high: 'HI' },
    }));
    // Bounds land at $2/$3 — the compute carries only the [source] prefix.
    expect(sql).toContain('$2');
    expect(sql).toContain('$3');
    expect(params).toEqual(['SRC', 'LO', 'HI']);
  });

  it('projects every upstream column under its output name', () => {
    const { sql } = computeReplaceSql(makeCtx({
      upstreamSchema: [
        { name: 'id',    type: 'Integer', nullable: false },
        { name: 'email', type: 'String',  nullable: true  },
      ],
    }));
    expect(sql).toContain(`AS "id"`);
    expect(sql).toContain(`AS "email"`);
  });

  it('exports the same compute on the strategy object, and appends on re-deploy', () => {
    expect(appendAlwaysStrategy.computeReplaceSql).toBe(computeReplaceSql);
    expect(appendAlwaysStrategy.nativeReplayMode).toBe('append');
  });
});
