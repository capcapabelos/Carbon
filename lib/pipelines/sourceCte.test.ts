// lib/pipelines/sourceCte.test.ts
import { describe, it, expect } from 'vitest';
import { buildSourceCTE, buildNamedSourceCTE } from './sourceCte';
import type { SchemaColumn } from './sqlCompiler';

const schema: SchemaColumn[] = [
  { name: 'id', type: 'Integer', nullable: false },
  { name: 'email', type: 'String', nullable: true },
];

// D·1 · La fuente la resuelve SIEMPRE el llamante. Estos tests fijan las dos formas
// (temp hidratada / FROM inline) y, sobre todo, que NO queda un defecto que apunte al
// plano legacy.
const TEMP = { sourceTable: '__src_deadbeef' };

describe('buildSourceCTE — la fuente es obligatoria', () => {
  it('se niega si no le dan ni sourceTable ni fromClause', () => {
    expect(() => buildSourceCTE(schema)).toThrow(/requiere `sourceTable` o `fromClause`/);
  });

  it('nunca nombra el plano legacy', () => {
    expect(buildSourceCTE(schema, undefined, TEMP)).not.toContain('dataset_rows');
  });
});

describe('buildSourceCTE — temp hidratada (linchpin)', () => {
  it('lee la temp y conserva el scope por dataset_id', () => {
    const sql = buildSourceCTE(schema, undefined, TEMP);
    expect(sql).toContain('FROM __src_deadbeef');
    expect(sql).toContain('WHERE dataset_id = $1');
    expect(sql).not.toContain('committed_at');
  });
});

describe('buildSourceCTE — FROM inline (contextos read-only)', () => {
  it('usa la cláusula dada y NO añade WHERE: el conjunto hidratado ya es de un dataset', () => {
    const inline = 'FROM jsonb_to_recordset($1::jsonb) AS __hy(row_index bigint, data jsonb)';
    const sql = buildSourceCTE(schema, undefined, { fromClause: inline });
    expect(sql).toContain(inline);
    expect(sql).not.toContain('WHERE dataset_id');
    expect(sql).not.toContain('dataset_rows');
  });
});

describe('buildNamedSourceCTE — join runtime', () => {
  it('respeta el nombre de CTE y el índice de parámetro', () => {
    const sql = buildNamedSourceCTE('__right__', schema, 2, undefined, { sourceTable: '__src_x' });
    expect(sql).toContain('__right__ AS (');
    expect(sql).toContain('FROM __src_x');
    expect(sql).toContain('WHERE dataset_id = $2');
  });
});
