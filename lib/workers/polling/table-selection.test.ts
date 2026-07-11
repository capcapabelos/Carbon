// lib/workers/polling/table-selection.test.ts
import { describe, it, expect } from 'vitest';
import {
  parseTableRef,
  resolveSelectedTables,
  syncConfigEntryFor,
  warehouseNameCollisions,
  tableRefKey,
} from './table-selection';

describe('parseTableRef', () => {
  it('parses a qualified reference on the first dot', () => {
    expect(parseTableRef('olist.orders')).toEqual({
      schema: 'olist',
      name: 'orders',
      raw: 'olist.orders',
    });
  });

  it('treats a dot-less string as a bare (legacy) name', () => {
    expect(parseTableRef('orders')).toEqual({ schema: null, name: 'orders', raw: 'orders' });
  });

  it('keeps everything after the first dot as the name', () => {
    // A schema-qualified name whose table part itself contains a dot is rare,
    // but we must not drop it: split only on the first separator.
    expect(parseTableRef('sales.q1.orders')).toEqual({
      schema: 'sales',
      name: 'q1.orders',
      raw: 'sales.q1.orders',
    });
  });

  it('treats leading/trailing dots as part of a bare name', () => {
    expect(parseTableRef('.orders').schema).toBeNull();
    expect(parseTableRef('orders.').schema).toBeNull();
  });
});

describe('resolveSelectedTables', () => {
  const discovered = [
    { name: 'orders', schema: 'olist' },
    { name: 'order_items', schema: 'olist' },
    { name: 'customers', schema: 'olist' },
    { name: 'customers', schema: 'public' }, // collision with olist.customers
    { name: 'products', schema: 'public' },
  ];

  it('matches a bare name that is unique across schemas (the reported bug)', () => {
    const res = resolveSelectedTables(['orders', 'order_items'], discovered);
    expect(res.matched.map((m) => m.table.schema)).toEqual(['olist', 'olist']);
    expect(res.unmatched).toEqual([]);
    expect(res.ambiguous).toEqual([]);
  });

  it('matches a qualified reference exactly', () => {
    const res = resolveSelectedTables(['public.customers'], discovered);
    expect(res.matched).toHaveLength(1);
    expect(res.matched[0].table).toEqual({ name: 'customers', schema: 'public' });
  });

  it('does not fall back to another schema when a qualified ref misses', () => {
    const res = resolveSelectedTables(['warehouse.orders'], discovered);
    expect(res.matched).toEqual([]);
    expect(res.unmatched).toEqual(['warehouse.orders']);
  });

  it('reports a bare name that exists in no schema as unmatched', () => {
    const res = resolveSelectedTables(['nope'], discovered);
    expect(res.unmatched).toEqual(['nope']);
  });

  it('prefers the default schema when a bare name collides (legacy intent)', () => {
    // `public` is the default preferSchema → public.customers wins.
    const res = resolveSelectedTables(['customers'], discovered);
    expect(res.matched).toHaveLength(1);
    expect(res.matched[0].table.schema).toBe('public');
    expect(res.ambiguous).toEqual([]);
  });

  it('honors an explicit preferSchema on a collision', () => {
    const res = resolveSelectedTables(['customers'], discovered, { preferSchema: 'olist' });
    expect(res.matched[0].table.schema).toBe('olist');
  });

  it('marks a bare collision ambiguous when neither is the preferred schema', () => {
    const two = [
      { name: 'events', schema: 'analytics' },
      { name: 'events', schema: 'staging' },
    ];
    const res = resolveSelectedTables(['events'], two); // preferSchema defaults to 'public'
    expect(res.matched).toEqual([]);
    expect(res.ambiguous).toHaveLength(1);
    expect(res.ambiguous[0].schemas.sort()).toEqual(['analytics', 'staging']);
  });

  it('passes the original discovered object through the generic', () => {
    const withSrc = [{ name: 'orders', schema: 'olist', src: { rows: 99 } }];
    const res = resolveSelectedTables(['orders'], withSrc);
    expect((res.matched[0].table as any).src.rows).toBe(99);
  });

  // ── Opaque, non-SQL selection ids that contain dots MUST NOT be mis-parsed ──
  // The same shared worker drives Excel/S3/DynamoDB/Cosmos, whose selection ids
  // routinely contain dots. Verbatim matching must win over schema-splitting.
  it('matches an Excel-style opaque id containing a dot verbatim', () => {
    const sheets = [
      { name: 'AAABBB123:Enero.2024', schema: 'ventas.xlsx' },
      { name: 'AAABBB123:Febrero', schema: 'ventas.xlsx' },
    ];
    const res = resolveSelectedTables(['AAABBB123:Enero.2024'], sheets);
    expect(res.matched).toHaveLength(1);
    expect(res.matched[0].table.name).toBe('AAABBB123:Enero.2024');
    expect(res.unmatched).toEqual([]);
  });

  it('matches an S3-style dotted prefix verbatim (not as schema.table)', () => {
    const objects = [{ name: 'logs.2024', schema: 'my-bucket' }];
    const res = resolveSelectedTables(['logs.2024'], objects);
    expect(res.matched).toHaveLength(1);
    expect(res.matched[0].table.name).toBe('logs.2024');
  });

  it('prefers a verbatim hit over a qualified interpretation', () => {
    // A literal table named `a.b` in schema x must win over schema=a/table=b.
    const disc = [
      { name: 'a.b', schema: 'x' },
      { name: 'b', schema: 'a' },
    ];
    const res = resolveSelectedTables(['a.b'], disc);
    expect(res.matched[0].table).toEqual({ name: 'a.b', schema: 'x' });
  });

  it('falls back to qualified only when no verbatim name exists', () => {
    const disc = [{ name: 'orders', schema: 'olist' }];
    const res = resolveSelectedTables(['olist.orders'], disc);
    expect(res.matched).toHaveLength(1);
    expect(res.matched[0].ref.schema).toBe('olist');
    expect(res.matched[0].table.name).toBe('orders');
  });
});

describe('syncConfigEntryFor', () => {
  it('prefers the qualified key over the bare key', () => {
    const cfg = { 'olist.orders': { rowLimit: 500 }, orders: { rowLimit: 1 } };
    expect(syncConfigEntryFor(cfg, 'orders', 'olist')).toEqual({ rowLimit: 500 });
  });

  it('falls back to the bare key (legacy configs)', () => {
    const cfg = { orders: { rowLimit: 42 } };
    expect(syncConfigEntryFor(cfg, 'orders', 'olist')).toEqual({ rowLimit: 42 });
  });

  it('returns undefined when nothing matches', () => {
    expect(syncConfigEntryFor({ foo: 1 }, 'orders', 'olist')).toBeUndefined();
    expect(syncConfigEntryFor(null, 'orders')).toBeUndefined();
  });
});

describe('warehouseNameCollisions', () => {
  it('flags a bare name resolved into two schemas', () => {
    const matched = [
      { selection: 'olist.orders', ref: parseTableRef('olist.orders'), table: { name: 'orders', schema: 'olist' } },
      { selection: 'public.orders', ref: parseTableRef('public.orders'), table: { name: 'orders', schema: 'public' } },
      { selection: 'products', ref: parseTableRef('products'), table: { name: 'products', schema: 'public' } },
    ];
    const cols = warehouseNameCollisions(matched);
    expect(cols).toHaveLength(1);
    expect(cols[0].name).toBe('orders');
    expect(cols[0].schemas.sort()).toEqual(['olist', 'public']);
  });

  it('returns nothing when every matched name is unique', () => {
    const matched = [
      { selection: 'a', ref: parseTableRef('a'), table: { name: 'a', schema: 'public' } },
      { selection: 'b', ref: parseTableRef('b'), table: { name: 'b', schema: 'public' } },
    ];
    expect(warehouseNameCollisions(matched)).toEqual([]);
  });
});

describe('tableRefKey', () => {
  it('builds a qualified key when schema is present', () => {
    expect(tableRefKey('olist', 'orders')).toBe('olist.orders');
  });
  it('falls back to the bare name', () => {
    expect(tableRefKey(null, 'orders')).toBe('orders');
  });
});
