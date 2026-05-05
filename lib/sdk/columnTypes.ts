// lib/sdk/columnTypes.ts
//
// Normalise the heterogeneous `datasets.schema` jsonb (whatever the
// adapter persisted at sync time — varchar / int4 / bigint / etc.)
// into the canonical SDK type vocabulary the Python side maps to
// pandas / polars dtypes. See §8 of docs/sdk-v1-contract.md.
//
// Unknown types collapse to `text` — safe default that round-trips
// through JSON and lands as `object` dtype in pandas.

import type { SdkColumn, SdkColumnType } from './types';

const CANONICAL: ReadonlySet<SdkColumnType> = new Set<SdkColumnType>([
  'text',
  'number',
  'integer',
  'boolean',
  'timestamp',
  'json',
]);

const TYPE_ALIASES: Record<string, SdkColumnType> = {
  varchar: 'text',
  char: 'text',
  string: 'text',
  str: 'text',
  uuid: 'text',
  int: 'integer',
  int2: 'integer',
  int4: 'integer',
  int8: 'integer',
  bigint: 'integer',
  smallint: 'integer',
  serial: 'integer',
  bigserial: 'integer',
  float: 'number',
  float4: 'number',
  float8: 'number',
  double: 'number',
  'double precision': 'number',
  numeric: 'number',
  decimal: 'number',
  real: 'number',
  bool: 'boolean',
  timestamptz: 'timestamp',
  date: 'timestamp',
  time: 'timestamp',
  timetz: 'timestamp',
  datetime: 'timestamp',
  jsonb: 'json',
  array: 'json',
};

export function normalizeColumnType(raw: unknown): SdkColumnType {
  if (typeof raw !== 'string') return 'text';
  const v = raw.toLowerCase().trim();
  if (CANONICAL.has(v as SdkColumnType)) return v as SdkColumnType;
  if (v in TYPE_ALIASES) return TYPE_ALIASES[v];
  return 'text';
}

export function normalizeColumns(schema: unknown): SdkColumn[] {
  if (!Array.isArray(schema)) return [];
  return schema
    .filter(
      (c): c is Record<string, unknown> =>
        c !== null && typeof c === 'object' && !Array.isArray(c),
    )
    .map((c) => ({
      name: typeof c.name === 'string' ? c.name : '',
      type: normalizeColumnType(c.type),
      nullable: c.nullable !== false,
    }))
    .filter((c) => c.name.length > 0);
}
