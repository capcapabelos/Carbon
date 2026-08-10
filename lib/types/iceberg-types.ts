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

/**
 * ⭐ W4·2 · Iceberg → BASE_TYPE — la INVERSA, para las tablas que nacen FUERA.
 *
 * Hasta W4 el esquema siempre viajaba de Carbon hacia el lakehouse: Index sabía la
 * forma de la tabla y `resolveIcebergSchema` la traducía. Un `CREATE TABLE` desde el
 * SQL Editor invierte el sentido — **el usuario declara el esquema en Iceberg** y es
 * Index quien tiene que aprenderlo.
 *
 * ⚠️ **El mapa NO es biyectivo, y por eso esto no se genera dando la vuelta al otro.**
 * Trece BASE_TYPES colapsan en `string` (`Object`, `Map`, `Array`, `GeoPoint`,
 * `Media`…), y `Byte`/`Short`/`Integer` colapsan en `int`. Invertirlo mecánicamente
 * elegiría por orden de declaración —cualquiera de los trece podría ganar `string`—
 * así que **cada destino se elige a mano y se dice cuál es**: el tipo llano, nunca uno
 * semántico. Un `string` que volviera como `GeoPoint` haría que el lector JSON-parseara
 * texto que nadie codificó (`JSON_ENCODED_BASE_TYPES`).
 *
 * ⚠️ Se normaliza a minúsculas y **se recorta lo paramétrico** (`decimal(38,9)`,
 * `fixed[16]`): el destino depende de la familia, no de la precisión. Lo que no se
 * reconozca cae a `String`, que es el mismo suelo que la dirección contraria.
 */
const ICEBERG_TO_BASE_TYPE: Record<string, string> = {
  string: 'String',
  boolean: 'Boolean',
  int: 'Integer',
  long: 'Long',
  float: 'Float',
  double: 'Double',
  decimal: 'Decimal',
  date: 'Date',
  time: 'Time',
  timestamp: 'Timestamp',
  timestamptz: 'Timestamp',
  timestamp_ns: 'Timestamp',
  timestamptz_ns: 'Timestamp',
  uuid: 'String',
  binary: 'Binary',
  fixed: 'Binary',
};

/** El BASE_TYPE que le corresponde a un tipo Iceberg. Desconocido → `String`. */
export function baseTypeForIcebergType(icebergType: string): string {
  const familia = (icebergType ?? '')
    .trim()
    .toLowerCase()
    .replace(/[([].*$/, ''); // `decimal(38,9)` → `decimal` · `fixed[16]` → `fixed`
  return ICEBERG_TO_BASE_TYPE[familia] ?? 'String';
}

/**
 * El `schema` de un `createTable` de Iceberg REST → el `datasets.schema` de Carbon.
 *
 * ⚠️ Los tipos ANIDADOS (`struct`, `list`, `map`) llegan como objeto, no como cadena.
 * No se inventa una forma para ellos: se declaran `String`, que es lo que ya hace la
 * dirección contraria para los complejos (todos colapsan en `string`). Decir `String`
 * de algo que es una estructura es una simplificación **declarada**; adivinarle una
 * forma a Index sería una mentira.
 */
export function baseSchemaFromIcebergSchema(
  schema: unknown,
): Array<{ name: string; type: string; nullable: boolean }> {
  const fields = (schema as { fields?: unknown } | null)?.fields;
  if (!Array.isArray(fields)) return [];
  return fields
    .filter((f): f is Record<string, unknown> => !!f && typeof f === 'object')
    .map((f) => ({
      name: String(f.name ?? ''),
      type: typeof f.type === 'string' ? baseTypeForIcebergType(f.type) : 'String',
      // Iceberg declara `required`; Carbon declara `nullable`. Son contrarios, y
      // confundirlos haría que toda columna naciera obligatoria (o ninguna).
      nullable: f.required !== true,
    }))
    .filter((c) => c.name.length > 0);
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

// ── D-4 - LAS COLUMNAS DE IDENTIDAD RESERVADAS, RETIRADAS ─────────────
//
// Aqui se declaraban `__row_index`, `__row_id` y `__created_at`, que toda tabla nativa
// llevaba delante, mas `withIdentityFields()` para anteponerlas. No eran columnas: eran
// el esquema de identidad de `dataset_rows` copiado a Parquet, y con el venian su
// semantica de paginacion, su contador monotono y su forma de direccionar una fila.
//
// Retirados sus consumidores -paginacion (P-1), reserva de rangos (P-3),
// direccionamiento (P-2)-, lo que quedaba era el disfraz. Una tabla lleva ahora solo
// columnas de negocio. Espeja `native_fields` en
// services/ml-runner/app/lakehouse/writer.py. Ver seccion 0 de
// docs/architecture/legacy-plane-removal.md.
