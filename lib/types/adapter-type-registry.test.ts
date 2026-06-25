import { describe, it, expect } from 'vitest';
import {
  resolveAdapterType,
  hasAdapterRegistry,
  inferTypeStrict,
  inferSchemaFromRows,
  REGISTRY,
} from './adapter-type-registry';
import { getBaseType, isDatasetAllowed } from './base-types';

// ─────────────────────────────────────────────────────────────────────
// Emit-vocabulary guard — the adapter registry is the typed-source
// ingestion engine, so it must ONLY ever emit DATASET column types:
// never an ontology-only type (GeoPoint/Geoshape/Vector/Attachment/…) or
// a non-catalog value (UUID/Enum). Adding a geo/ontology/unknown type to
// any adapter map fails this test.
// ─────────────────────────────────────────────────────────────────────
describe('registry emits dataset-only vocabulary', () => {
  it('every adapter map value is a recognised, dataset-allowed type', () => {
    const offenders: string[] = [];
    for (const [adapter, map] of Object.entries(REGISTRY)) {
      const values = [
        ...Object.values(map.exact),
        ...(map.patterns ?? []).map((p) => p.type),
      ];
      for (const v of values) {
        const ok = getBaseType(v) !== undefined && isDatasetAllowed(v);
        if (!ok) offenders.push(`${adapter}:${v}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('geo / uuid / enum source types ingest as dataset vocabulary, not ontology types', () => {
    expect(resolveAdapterType('postgres', 'postgres:point')).toBe('String');
    expect(resolveAdapterType('postgres', 'postgres:geometry')).toBe('String');
    expect(resolveAdapterType('postgres', 'postgres:uuid')).toBe('String');
    expect(resolveAdapterType('mysql', 'mysql:enum')).toBe('String');
    expect(resolveAdapterType('mysql', "mysql:enum('a','b')")).toBe('String');
    expect(resolveAdapterType('sqlserver', 'sqlserver:uniqueidentifier')).toBe('String');
  });
});

// ─────────────────────────────────────────────────────────────────────
// Capa 1 — resolveAdapterType
// ─────────────────────────────────────────────────────────────────────

describe('resolveAdapterType', () => {
  describe('postgres', () => {
    const r = (raw: string) => resolveAdapterType('postgres', raw);

    it('maps integer types', () => {
      expect(r('integer')).toBe('Integer');
      expect(r('int4')).toBe('Integer');
      expect(r('bigint')).toBe('Long');
      expect(r('int8')).toBe('Long');
      expect(r('smallint')).toBe('Short');
      expect(r('serial')).toBe('Integer');
      expect(r('bigserial')).toBe('Long');
    });

    it('maps float types', () => {
      expect(r('real')).toBe('Float');
      expect(r('double precision')).toBe('Double');
      expect(r('numeric')).toBe('Decimal');
      expect(r('money')).toBe('Decimal');
    });

    it('maps string types', () => {
      expect(r('text')).toBe('String');
      expect(r('varchar')).toBe('String');
      expect(r('character varying')).toBe('String');
      expect(r('citext')).toBe('String');
    });

    it('maps timestamp types', () => {
      expect(r('timestamp')).toBe('Timestamp');
      expect(r('timestamptz')).toBe('Timestamp');
      expect(r('timestamp without time zone')).toBe('Timestamp');
      expect(r('timestamp with time zone')).toBe('Timestamp');
      expect(r('date')).toBe('Date');
    });

    it('maps structured types', () => {
      expect(r('json')).toBe('Object');
      expect(r('jsonb')).toBe('Object');
      expect(r('uuid')).toBe('String'); // geo/uuid ingest as dataset vocabulary
      expect(r('bytea')).toBe('Binary');
    });

    it('handles parametric types via patterns', () => {
      expect(r('varchar(255)')).toBe('String');
      expect(r('numeric(10, 2)')).toBe('Decimal');
      expect(r('character varying(100)')).toBe('String');
      expect(r('integer[]')).toBe('Array');
    });

    it('falls back to String for unknown types', () => {
      expect(r('tsvector')).toBe('String');
      expect(r('custom_type')).toBe('String');
    });

    it('strips adapter prefix', () => {
      expect(r('postgres:int4')).toBe('Integer');
      expect(r('postgres:text')).toBe('String');
    });

    it('is case-insensitive', () => {
      expect(r('INTEGER')).toBe('Integer');
      expect(r('TIMESTAMP')).toBe('Timestamp');
      expect(r('Text')).toBe('String');
    });
  });

  describe('mysql', () => {
    const r = (raw: string) => resolveAdapterType('mysql', raw);

    it('maps tinyint(1) to Boolean', () => {
      expect(r('tinyint(1)')).toBe('Boolean');
    });

    it('maps tinyint without (1) to Short', () => {
      expect(r('tinyint')).toBe('Short');
    });

    it('maps standard types', () => {
      expect(r('int')).toBe('Integer');
      expect(r('bigint')).toBe('Long');
      expect(r('varchar')).toBe('String');
      expect(r('datetime')).toBe('Timestamp');
      expect(r('json')).toBe('Object');
      expect(r('enum')).toBe('String'); // Enum retired → String
    });

    it('handles parametric patterns', () => {
      expect(r('varchar(255)')).toBe('String');
      expect(r('decimal(10, 2)')).toBe('Decimal');
      expect(r('int(11)')).toBe('Integer');
      expect(r('bigint(20)')).toBe('Long');
    });
  });

  describe('sqlserver', () => {
    const r = (raw: string) => resolveAdapterType('sqlserver', raw);

    it('maps bit to Boolean', () => {
      expect(r('bit')).toBe('Boolean');
    });

    it('maps nvarchar(max) to String', () => {
      expect(r('nvarchar(max)')).toBe('String');
      expect(r('varchar(max)')).toBe('String');
    });

    it('maps standard types', () => {
      expect(r('int')).toBe('Integer');
      expect(r('datetime2')).toBe('Timestamp');
      expect(r('uniqueidentifier')).toBe('String'); // UUID → String (dataset vocabulary)
      expect(r('money')).toBe('Decimal');
    });
  });

  describe('oracle', () => {
    const r = (raw: string) => resolveAdapterType('oracle', raw);

    it('maps NUMBER types', () => {
      expect(r('number')).toBe('Decimal');
      expect(r('number(10)')).toBe('Integer');
      expect(r('number(10, 2)')).toBe('Decimal');
    });

    it('maps Oracle-specific types', () => {
      expect(r('varchar2')).toBe('String');
      expect(r('varchar2(100)')).toBe('String');
      expect(r('clob')).toBe('String');
      expect(r('date')).toBe('Timestamp');
      expect(r('blob')).toBe('Binary');
    });
  });

  describe('dynamodb', () => {
    const r = (raw: string) => resolveAdapterType('dynamodb', raw);

    it('maps DynamoDB attribute types', () => {
      expect(r('S')).toBe('String');
      expect(r('N')).toBe('Decimal');
      expect(r('BOOL')).toBe('Boolean');
      expect(r('M')).toBe('Object');
      expect(r('L')).toBe('Array');
      expect(r('B')).toBe('Binary');
    });

    it('maps expanded type names', () => {
      expect(r('STRING')).toBe('String');
      expect(r('NUMBER')).toBe('Decimal');
      expect(r('BOOLEAN')).toBe('Boolean');
    });
  });

  describe('generic / cloud adapters', () => {
    const r = (raw: string) => resolveAdapterType('hubspot', raw);

    it('maps common cloud type strings', () => {
      expect(r('STRING')).toBe('String');
      expect(r('INTEGER')).toBe('Integer');
      expect(r('TIMESTAMP')).toBe('Timestamp');
      expect(r('BOOLEAN')).toBe('Boolean');
      expect(r('JSON')).toBe('Object');
    });
  });

  describe('hasAdapterRegistry', () => {
    it('returns true for known adapters', () => {
      expect(hasAdapterRegistry('postgres')).toBe(true);
      expect(hasAdapterRegistry('mysql')).toBe(true);
      expect(hasAdapterRegistry('oracle')).toBe(true);
    });

    it('returns false for unknown adapters', () => {
      expect(hasAdapterRegistry('unknown_db')).toBe(false);
    });
  });
});

// ─────────────────────────────────────────────────────────────────────
// Capa 2 — inferTypeStrict
// ─────────────────────────────────────────────────────────────────────

describe('inferTypeStrict', () => {
  it('returns String for empty array', () => {
    expect(inferTypeStrict([])).toBe('String');
  });

  it('returns String for all-null array', () => {
    expect(inferTypeStrict([null, null, undefined])).toBe('String');
  });

  it('infers Integer from JS numbers', () => {
    expect(inferTypeStrict([1, 2, 3, 4, 5])).toBe('Integer');
  });

  it('infers Long for numbers > 2^31', () => {
    expect(inferTypeStrict([3_000_000_000, 4_000_000_000])).toBe('Long');
  });

  it('infers Double from JS floats', () => {
    expect(inferTypeStrict([1.5, 2.3, 4.7])).toBe('Double');
  });

  it('widens Integer to Double when mixed int+float', () => {
    expect(inferTypeStrict([1, 2.5, 3, 4.1])).toBe('Double');
  });

  it('infers Boolean from JS booleans', () => {
    expect(inferTypeStrict([true, false, true])).toBe('Boolean');
  });

  it('infers Timestamp from ISO strings', () => {
    expect(inferTypeStrict(['2024-01-15T10:30:00Z', '2024-02-20T08:00:00Z'])).toBe('Timestamp');
  });

  it('infers Date from date-only strings', () => {
    expect(inferTypeStrict(['2024-01-15', '2024-02-20'])).toBe('Date');
  });

  it('NEVER infers Integer from numeric strings', () => {
    expect(inferTypeStrict(['123', '456', '789'])).toBe('String');
  });

  it('NEVER infers Double from decimal strings', () => {
    expect(inferTypeStrict(['1.5', '2.3', '4.7'])).toBe('String');
  });

  it('falls back to String when ANY value is String in a numeric column', () => {
    expect(inferTypeStrict([1, 2, 3, 'N/A', 5])).toBe('String');
  });

  it('falls back to String on mixed types', () => {
    expect(inferTypeStrict([1, 'hello', true])).toBe('String');
  });

  it('handles nulls mixed with integers', () => {
    expect(inferTypeStrict([1, null, 3, null, 5])).toBe('Integer');
  });

  it('handles nulls mixed with strings', () => {
    expect(inferTypeStrict(['a', null, 'b'])).toBe('String');
  });

  it('infers Object from dicts', () => {
    expect(inferTypeStrict([{ a: 1 }, { b: 2 }])).toBe('Object');
  });

  it('infers Array from arrays', () => {
    expect(inferTypeStrict([[1, 2], [3, 4]])).toBe('Array');
  });

  it('validates ALL values, not just sample', () => {
    const values = Array.from({ length: 200 }, (_, i) => i);
    values.push('oops' as any);
    expect(inferTypeStrict(values, 100)).toBe('String');
  });
});

// ─────────────────────────────────────────────────────────────────────
// Capa 2 — inferSchemaFromRows
// ─────────────────────────────────────────────────────────────────────

describe('inferSchemaFromRows', () => {
  it('returns empty for no rows', () => {
    expect(inferSchemaFromRows([])).toEqual([]);
  });

  it('infers schema from homogeneous data', () => {
    const rows = [
      { id: 1, name: 'Alice', active: true, score: 9.5 },
      { id: 2, name: 'Bob', active: false, score: 8.3 },
    ];
    const schema = inferSchemaFromRows(rows);
    expect(schema).toEqual([
      { name: 'id', type: 'Integer', nullable: false },
      { name: 'name', type: 'String', nullable: false },
      { name: 'active', type: 'Boolean', nullable: false },
      { name: 'score', type: 'Double', nullable: false },
    ]);
  });

  it('marks nullable columns correctly', () => {
    const rows = [
      { id: 1, email: 'a@b.com' },
      { id: 2, email: null },
    ];
    const schema = inferSchemaFromRows(rows);
    expect(schema[0].nullable).toBe(false);
    expect(schema[1].nullable).toBe(true);
  });

  it('handles mixed-type columns as String', () => {
    const rows = [
      { value: 123 },
      { value: 456 },
      { value: 'N/A' },
    ];
    const schema = inferSchemaFromRows(rows);
    expect(schema[0].type).toBe('String');
  });

  it('real-world dataset: e-commerce orders', () => {
    const rows = [
      { order_id: 'ORD-001', amount: 49.99, qty: 2, shipped: true, date: '2024-01-15' },
      { order_id: 'ORD-002', amount: 120.00, qty: 1, shipped: false, date: '2024-01-16' },
      { order_id: 'ORD-003', amount: 0.99, qty: 5, shipped: true, date: '2024-01-17' },
    ];
    const schema = inferSchemaFromRows(rows);
    expect(schema.find(s => s.name === 'order_id')!.type).toBe('String');
    expect(schema.find(s => s.name === 'amount')!.type).toBe('Double');
    expect(schema.find(s => s.name === 'qty')!.type).toBe('Integer');
    expect(schema.find(s => s.name === 'shipped')!.type).toBe('Boolean');
    expect(schema.find(s => s.name === 'date')!.type).toBe('Date');
  });
});
