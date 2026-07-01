// lib/types/iceberg-types.ts
//
// BASE_TYPE → Iceberg type mapping — the SINGLE source of truth for how the
// platform's logical column types land in the lakehouse.
//
// Layering (decided in the Stage 0a approach):
//   - This file owns the DOMAIN mapping (BASE_TYPE → Iceberg type). It drifts
//     with BASE_TYPES, so it lives here in TS next to base-types.ts.
//   - ml-runner owns the MECHANICAL mapping (Iceberg type → pyarrow), which is
//     just the Iceberg spec and never drifts.
// The iceberg-sync-worker resolves each column here and passes the resolved
// Iceberg schema to ml-runner, which stays a dumb executor (no BASE_TYPES).
//
// Stage 0a: complex / semantic types (Struct, Map, Array, Vector, geo, series,
// files) serialize to JSON strings; native Iceberg nested types come in 0b.

import { normalizeDbType } from './base-types';

/** Iceberg primitive type token — e.g. 'string', 'int', 'long', 'timestamptz',
 *  'decimal(38,9)'. ml-runner maps these to pyarrow. */
export type IcebergType = string;

const BASE_TYPE_TO_ICEBERG: Record<string, IcebergType> = {
  // string-ish
  String: 'string', Text: 'string',
  // integer (Iceberg has no 8/16-bit → int32)
  Byte: 'int', Short: 'int', Integer: 'int', Long: 'long',
  // floating point
  Float: 'float', Double: 'double', Decimal: 'decimal(38,9)',
  // boolean
  Boolean: 'boolean',
  // temporal (Timestamp carries a tz in BASE_TYPES → timestamptz)
  Date: 'date', Time: 'time', Timestamp: 'timestamptz',
  // structured / semantic → JSON string for Stage 0a
  Object: 'string', Map: 'string', Array: 'string', Vector: 'string',
  TimeSeries: 'string',
  // geo → string for now
  GeoPoint: 'string', Geohash: 'string', Geometry: 'string', Geoshape: 'string',
  // binary + files
  Binary: 'binary', Attachment: 'string', Media: 'string', MediaReference: 'string',
};

const DEFAULT_ICEBERG_TYPE: IcebergType = 'string';

/**
 * The 12 complex/semantic BASE_TYPES that Stage 0a serialized to an Iceberg
 * `string` (JSON-encoded). The read-side decoder (iceberg-decode.ts) JSON.parses
 * exactly these on the way back; everything else is identity. Must mirror
 * JSON_ENCODED_BASE_TYPES in services/ml-runner/app/lakehouse/decode.py.
 */
export const JSON_ENCODED_BASE_TYPES: ReadonlySet<string> = new Set<string>([
  'Object', 'Map', 'Array', 'Vector', 'TimeSeries',
  'GeoPoint', 'Geohash', 'Geometry', 'Geoshape',
  'Attachment', 'Media', 'MediaReference',
]);

/** Iceberg type for a canonical BASE_TYPE value. Unknown → string. */
export function icebergTypeForBaseType(baseType: string): IcebergType {
  return BASE_TYPE_TO_ICEBERG[baseType] ?? DEFAULT_ICEBERG_TYPE;
}

/**
 * Resolve ANY column type string — a canonical BASE_TYPE or a raw SQL type that
 * slipped into `datasets.schema` (e.g. 'character varying', 'numeric',
 * 'timestamp without time zone') — to its Iceberg type.
 *
 * `normalizeDbType` is the platform's universal resolver (adapter registry +
 * alias map + pattern fallbacks), so raw SQL types are handled centrally, for
 * free — the exact wrinkle we spotted in some datasets' schemas.
 */
export function resolveIcebergType(columnType: string): IcebergType {
  return icebergTypeForBaseType(normalizeDbType(columnType));
}

export interface IcebergField {
  name: string;
  type: IcebergType;
  nullable: boolean;
}

/** Build the Iceberg schema the worker sends to ml-runner from a
 *  `datasets.schema` column array. */
export function resolveIcebergSchema(
  columns: Array<{ name: string; type?: string; nullable?: boolean }>,
): IcebergField[] {
  return columns.map((c) => ({
    name: c.name,
    type: resolveIcebergType(c.type ?? 'String'),
    nullable: c.nullable !== false,
  }));
}

// ── Stage 1 · Fase 2 keystone — reserved row-identity columns ──
//
// Every Fase-2 Iceberg table LEADS with two reserved identity columns, namespaced
// with `__` so they never collide with a business column (the CDC path already
// uses __is_deleted / __timestamp / __lsn). They are NOT part of datasets.schema:
//   __row_index — monotonic long; the ordering + keyset-pagination cursor.
//   __row_id    — stable per-logical-row id: the Postgres dataset_rows.id for
//                 mirrored datasets, or a server-minted uuid for iceberg-native.
// MUST mirror IDENTITY_FIELDS in services/ml-runner/app/lakehouse/writer.py.
export const RESERVED_ROW_INDEX = '__row_index';
export const RESERVED_ROW_ID = '__row_id';
// __created_at — reserved row metadata (the source row's creation time), carried
// so interactive readers (datasets.browse) can surface per-row created_at without
// joining Postgres. Reserved (stripped from business rows), like the identity cols.
export const RESERVED_CREATED_AT = '__created_at';

export const RESERVED_IDENTITY_NAMES: ReadonlySet<string> = new Set<string>([
  RESERVED_ROW_INDEX,
  RESERVED_ROW_ID,
  RESERVED_CREATED_AT,
]);

export const IDENTITY_ICEBERG_FIELDS: IcebergField[] = [
  { name: RESERVED_ROW_INDEX, type: 'long', nullable: false },
  { name: RESERVED_ROW_ID, type: 'string', nullable: false },
  { name: RESERVED_CREATED_AT, type: 'timestamptz', nullable: true },
];

/** Prepend the reserved identity columns to a resolved business schema. */
export function withIdentityFields(fields: IcebergField[]): IcebergField[] {
  return [...IDENTITY_ICEBERG_FIELDS, ...fields];
}
