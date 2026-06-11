// lib/pipelines/sourceCte.test.ts
import { describe, it, expect } from 'vitest';
import { buildSourceCTE, buildNamedSourceCTE } from './sourceCte';
import type { SchemaColumn } from './sqlCompiler';

const schema: SchemaColumn[] = [
  { name: 'id', type: 'Integer', nullable: false },
  { name: 'email', type: 'String', nullable: true },
];

describe('buildSourceCTE — snapshot (default)', () => {
  it('reads the full source, no delta predicate', () => {
    const sql = buildSourceCTE(schema);
    expect(sql).toContain('WHERE dataset_id = $1');
    expect(sql).not.toContain('dataset_transactions_all');
    expect(sql).not.toContain('committed_at');
  });
});

describe('buildSourceCTE — delta window', () => {
  it('narrows to (low, high] via the unified transactions view', () => {
    const sql = buildSourceCTE(schema, { lowParam: '$4', highParam: '$5' });
    expect(sql).toContain('WHERE dataset_id = $1');
    expect(sql).toContain('dataset_transactions_all');
    expect(sql).toContain('committed_at > $4');
    expect(sql).toContain('committed_at <= $5');
    // the delta subquery scopes to the same source dataset param
    expect(sql).toMatch(/dataset_id = \$1[\s\S]*committed_at > \$4/);
  });

  it('respects a custom param index + delta placeholders (join runtime)', () => {
    const sql = buildNamedSourceCTE('__right__', schema, 2, { lowParam: '$6', highParam: '$7' });
    expect(sql).toContain('__right__ AS (');
    expect(sql).toContain('WHERE dataset_id = $2');
    expect(sql).toContain('dataset_id = $2'); // delta subquery uses the same param
    expect(sql).toContain('committed_at > $6');
    expect(sql).toContain('committed_at <= $7');
  });
});
