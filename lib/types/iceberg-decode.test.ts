// lib/types/iceberg-decode.test.ts
import { describe, it, expect } from 'vitest';
import { decodeIcebergValue, decodeIcebergRow } from './iceberg-decode';
import { JSON_ENCODED_BASE_TYPES } from './iceberg-types';

const COMPLEX: Record<string, unknown> = {
  Object: { a: 1, nested: { b: [1, 2, 3] } },
  Map: { k1: 'v1', k2: 'v2' },
  Array: [1, 2, 'three'],
  Vector: [0.1, 0.2, 0.3],
  TimeSeries: [{ t: '2026-01-01', v: 1.5 }],
  GeoPoint: { lat: 40.4, lon: -3.7 },
  Geohash: { hash: 'ezjmgtwm' },
  Geometry: { type: 'Point', coordinates: [1, 2] },
  Geoshape: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1]]] },
  Attachment: { id: 'att_1', url: 'https://x/y' },
  Media: { id: 'm_1', mime: 'image/png' },
  MediaReference: { ref: 'm_1' },
};

describe('decodeIcebergValue', () => {
  it('covers exactly the 12 complex base types', () => {
    expect(JSON_ENCODED_BASE_TYPES.size).toBe(12);
    for (const k of Object.keys(COMPLEX)) {
      expect(JSON_ENCODED_BASE_TYPES.has(k)).toBe(true);
    }
  });

  for (const [bt, val] of Object.entries(COMPLEX)) {
    it(`round-trips ${bt}: decode(JSON.stringify(x)) deep-equals x`, () => {
      expect(decodeIcebergValue(JSON.stringify(val), bt)).toEqual(val);
    });
  }

  it('is identity for primitive types', () => {
    expect(decodeIcebergValue(5, 'Integer')).toBe(5);
    expect(decodeIcebergValue(3.14, 'Double')).toBe(3.14);
    expect(decodeIcebergValue(true, 'Boolean')).toBe(true);
    expect(decodeIcebergValue('hi', 'String')).toBe('hi');
  });

  it('is permissive: a plain pointer string for Media decodes to itself', () => {
    expect(decodeIcebergValue('https://cdn/x.png', 'Media')).toBe('https://cdn/x.png');
    expect(decodeIcebergValue('not json {', 'Object')).toBe('not json {');
  });

  it('passes null/undefined through', () => {
    expect(decodeIcebergValue(null, 'Object')).toBeNull();
    expect(decodeIcebergValue(undefined, 'Object')).toBeUndefined();
  });

  it('resolves non-canonical type aliases via normalizeDbType (identity when not complex)', () => {
    expect(decodeIcebergValue('hi', 'character varying')).toBe('hi');
  });
});

describe('decodeIcebergRow', () => {
  it('decodes complex columns and tolerates schema/row skew', () => {
    const schema = [
      { name: 'a', type: 'Object' },
      { name: 'tags', type: 'Array' },
      { name: 'missing', type: 'Array' },
    ];
    const row = { a: '{"x":1}', tags: '["p","q"]', n: 5, extra: 'untouched' };
    const out = decodeIcebergRow(row, schema);
    expect(out.a).toEqual({ x: 1 }); // complex decoded
    expect(out.tags).toEqual(['p', 'q']); // complex decoded
    expect(out.n).toBe(5); // primitive in row, absent from schema → untouched
    expect(out.extra).toBe('untouched'); // column-in-row-absent-from-schema
    expect('missing' in out).toBe(false); // column-in-schema-absent-in-row tolerated
  });
});
