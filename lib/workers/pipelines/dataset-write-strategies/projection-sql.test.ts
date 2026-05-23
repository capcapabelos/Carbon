// lib/workers/pipelines/dataset-write-strategies/projection-sql.test.ts
// ═══════════════════════════════════════════════════════════════════
// Pure-function tests for the projection / PK SQL fragment builders.
// These run without a DB — every helper here is a deterministic
// string composer over SchemaColumn[] + cast tables, so vitest can
// assert the produced SQL verbatim.
//
// What we explicitly DON'T test here: whether the produced SQL is
// valid Postgres or whether it returns the right rows. Those land
// in Phase D once real-PG fixture infrastructure exists.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';
import {
  sourceProjection,
  buildOutputProjection,
  quoteIdent,
  pkSelectList,
  pkMatchClause,
  pkIdentList,
} from './projection-sql';

const col = (name: string, type: string): SchemaColumn => ({ name, type, nullable: true });

// ──────────────────────────────────────────────────────────────────
// quoteIdent
// ──────────────────────────────────────────────────────────────────

describe('quoteIdent', () => {
  it('wraps a plain name in double quotes', () => {
    expect(quoteIdent('id')).toBe('"id"');
  });
  it('escapes embedded double quotes by doubling', () => {
    expect(quoteIdent('weird"name')).toBe('"weird""name"');
  });
  it('preserves spaces and case', () => {
    expect(quoteIdent('First Name')).toBe('"First Name"');
  });
});

// ──────────────────────────────────────────────────────────────────
// sourceProjection
// ──────────────────────────────────────────────────────────────────

describe('sourceProjection', () => {
  it('emits jsonb accessor (->) for JSONB base types', () => {
    expect(sourceProjection(col('meta', 'Object')))
      .toBe(`(data->'meta') AS "meta"`);
    expect(sourceProjection(col('vec', 'Vector')))
      .toBe(`(data->'vec') AS "vec"`);
    expect(sourceProjection(col('tags', 'Array')))
      .toBe(`(data->'tags') AS "tags"`);
  });
  it('emits text accessor (->>) + cast for scalar types', () => {
    expect(sourceProjection(col('age', 'Integer')))
      .toBe(`(data->>'age')::int AS "age"`);
    expect(sourceProjection(col('name', 'String')))
      .toBe(`(data->>'name')::text AS "name"`);
    expect(sourceProjection(col('created', 'Timestamp')))
      .toBe(`(data->>'created')::timestamptz AS "created"`);
  });
  it('falls back to text cast for unknown types', () => {
    expect(sourceProjection(col('exotic', 'NotAKnownType')))
      .toBe(`(data->>'exotic')::text AS "exotic"`);
  });
  it('escapes single quotes in the JSON key path', () => {
    expect(sourceProjection(col(`it's`, 'String')))
      .toBe(`(data->>'it''s')::text AS "it's"`);
  });
});

// ──────────────────────────────────────────────────────────────────
// buildOutputProjection
// ──────────────────────────────────────────────────────────────────

describe('buildOutputProjection', () => {
  const upstream: SchemaColumn[] = [
    col('id',    'Integer'),
    col('name',  'String'),
    col('extra', 'String'),
  ];

  it('passes through every upstream column under its own name when no edits', () => {
    const sql = buildOutputProjection(upstream, {});
    expect(sql).toContain(`"id" AS "id"`);
    expect(sql).toContain(`"name" AS "name"`);
    expect(sql).toContain(`"extra" AS "extra"`);
  });

  it('skips columns listed in excludedColumns', () => {
    const sql = buildOutputProjection(upstream, { excludedColumns: ['extra'] });
    expect(sql).not.toContain(`"extra"`);
    expect(sql).toContain(`"id"`);
    expect(sql).toContain(`"name"`);
  });

  it('renames columns via columnNames map (alias becomes output name)', () => {
    const sql = buildOutputProjection(upstream, {
      columnNames: { name: 'full_name' },
    });
    expect(sql).toContain(`"name" AS "full_name"`);
    expect(sql).not.toContain(`"name" AS "name"`);
  });

  it('emits typed CAST when typeOverrides changes a column type', () => {
    const sql = buildOutputProjection(upstream, {
      typeOverrides: { id: 'String' },
    });
    expect(sql).toContain(`"id"::text AS "id"`);
  });

  it('combines rename + override (renamed alias, overridden cast)', () => {
    const sql = buildOutputProjection(upstream, {
      columnNames: { id: 'identifier' },
      typeOverrides: { id: 'String' },
    });
    expect(sql).toContain(`"id"::text AS "identifier"`);
  });

  it('emits NULL placeholders for addedColumns', () => {
    const sql = buildOutputProjection(upstream, {
      addedColumns: [{ name: 'note', type: 'String' }],
    });
    expect(sql).toContain(`NULL::text AS "note"`);
  });

  it('uses jsonb NULL for added Object/Array/Vector cols', () => {
    const sql = buildOutputProjection(upstream, {
      addedColumns: [{ name: 'meta', type: 'Object' }],
    });
    expect(sql).toContain(`NULL::jsonb AS "meta"`);
  });

  it('ignores blank-named added columns', () => {
    const sql = buildOutputProjection(upstream, {
      addedColumns: [{ name: '', type: 'String' }],
    });
    expect(sql).not.toContain(`AS ""`);
  });
});

// ──────────────────────────────────────────────────────────────────
// pkSelectList / pkMatchClause / pkIdentList
// ──────────────────────────────────────────────────────────────────

describe('pkSelectList', () => {
  it('emits one typed projection per PK column, comma-separated', () => {
    const sql = pkSelectList([col('id', 'Integer'), col('email', 'String')]);
    expect(sql).toBe(`(data->>'id')::int AS "id", (data->>'email')::text AS "email"`);
  });
  it('handles single-column PK', () => {
    const sql = pkSelectList([col('id', 'Integer')]);
    expect(sql).toBe(`(data->>'id')::int AS "id"`);
  });
});

describe('pkMatchClause', () => {
  const pkCols = [col('id', 'Integer'), col('region', 'String')];

  it('emits IS NOT DISTINCT FROM (NULL-safe) for each column, AND-joined', () => {
    const sql = pkMatchClause(pkCols, 'L', 'R');
    expect(sql).toBe(
      `(L."id" IS NOT DISTINCT FROM R."id") AND (L."region" IS NOT DISTINCT FROM R."region")`,
    );
  });
  it('handles single-column PK without AND', () => {
    const sql = pkMatchClause([col('id', 'Integer')], 'L', 'R');
    expect(sql).toBe(`(L."id" IS NOT DISTINCT FROM R."id")`);
  });
  it('emits TRUE as a safety fallback when called with empty PKs', () => {
    expect(pkMatchClause([], 'L', 'R')).toBe('TRUE');
  });
});

describe('pkIdentList', () => {
  it('emits comma-separated quoted identifiers', () => {
    expect(pkIdentList([col('id', 'Integer'), col('region', 'String')]))
      .toBe(`"id", "region"`);
  });
  it('handles single PK', () => {
    expect(pkIdentList([col('id', 'Integer')])).toBe(`"id"`);
  });
});
