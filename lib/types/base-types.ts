// lib/types/base-types.ts
// ═══════════════════════════════════════════════════════════════════
// Global Base Type System
// ═══════════════════════════════════════════════════════════════════
//
// Single source of truth for all base types in the platform.
// Used by: PropertySidebar, ColumnMapping, schema inference,
// normalizeDbType, dataset ingestion, and any future type logic.
//
// Each base type has:
//   - value:        canonical name (display + storage key)
//   - group:        visual grouping in dropdowns
//   - compatGroup:  types within the same group are interchangeable
//   - icon:         Blueprint icon name (from IconColorPicker BP map)
//   - color:        default color for rendering
//   - description:  short human-readable hint
//   - deprecated:   hide from selectors; kept for legacy lookup only

export interface BaseTypeEntry {
  value: string;
  group: string;
  compatGroup: string;
  icon: string;
  color: string;
  description: string;
  deprecated?: boolean;
  /** False ⇒ not a valid ontology property type. Used by the
   *  object_type output validator to auto-exclude columns whose
   *  (override or upstream) base type can't be persisted as an
   *  ontology property — Foundry surfaces these with a warning
   *  "Property type X is not supported by ontology". Defaults to
   *  true (most primitives are valid). Structured / blob / geo /
   *  vector / time-series types all set this to false. */
  ontologyAllowed?: boolean;
}

// ── Canonical base types ────────────────────────────────────────

// `BASE_TYPES` is the Foundry-aligned active set — these are the only
// types that should appear in any user-facing selector. Iterating
// `BASE_TYPES` anywhere in the codebase automatically inherits the
// Foundry-strict policy without per-component work.
//
// Foundry's 15 primitives map to our 13 entries as follows:
//   Byte           → collapsed into Short (we don't model 8-bit ints)
//   Map + Struct   → collapsed into Object
//   everything else → 1:1
// Plus one Node-specific addition beyond Foundry's primitives: GeoPoint
// (Geospatial, icon 'globe') — a first-class lat/lng type so synced geo
// columns (postgres `point`, etc.) persist as ontology properties and map.

// Every base type renders in one neutral gray — type icons are monochrome
// platform-wide. Recolor all of them by changing this single value.
const BASE_TYPE_COLOR = '#5c7080';

export const BASE_TYPES: BaseTypeEntry[] = [
  // ── String ──
  { value: 'String',        group: 'String',       compatGroup: 'string',   icon: 'font',           color: BASE_TYPE_COLOR, description: 'Text value' },

  // ── Numeric — integer ──
  { value: 'Short',         group: 'Numeric',      compatGroup: 'numeric',  icon: 'numerical',      color: BASE_TYPE_COLOR, description: '16-bit signed integer' },
  { value: 'Integer',       group: 'Numeric',      compatGroup: 'numeric',  icon: 'numerical',      color: BASE_TYPE_COLOR, description: '32-bit signed integer' },
  { value: 'Long',          group: 'Numeric',      compatGroup: 'numeric',  icon: 'numerical',      color: BASE_TYPE_COLOR, description: '64-bit signed integer' },

  // ── Numeric — floating point ──
  { value: 'Float',         group: 'Numeric',      compatGroup: 'numeric',  icon: 'percentage',     color: BASE_TYPE_COLOR, description: '32-bit floating point' },
  { value: 'Double',        group: 'Numeric',      compatGroup: 'numeric',  icon: 'percentage',     color: BASE_TYPE_COLOR, description: '64-bit floating point' },
  { value: 'Decimal',       group: 'Numeric',      compatGroup: 'decimal',  icon: 'percentage',     color: BASE_TYPE_COLOR, description: 'Arbitrary-precision decimal' },

  // ── Boolean ──
  { value: 'Boolean',       group: 'Boolean',      compatGroup: 'boolean',  icon: 'tick-circle',    color: BASE_TYPE_COLOR, description: 'True / False' },

  // ── Date & Time ── (separate compatGroups: Date and Timestamp
  // are not freely interchangeable in SQL — comparing them needs an
  // explicit cast. Keeping them separate makes the type-aligned
  // target render a bare editor for each instead of a Date↔Timestamp
  // TypeSelector chip which Foundry doesn't surface) ───────────────
  { value: 'Date',          group: 'Date & Time',  compatGroup: 'date',      icon: 'calendar',       color: BASE_TYPE_COLOR, description: 'Date without time' },
  { value: 'Timestamp',     group: 'Date & Time',  compatGroup: 'timestamp', icon: 'stopwatch',      color: BASE_TYPE_COLOR, description: 'Date + time with timezone' },

  // ── Structured ──
  { value: 'Object',        group: 'Structured',   compatGroup: 'json',     icon: 'code-block',     color: BASE_TYPE_COLOR, description: 'JSON object / map / struct', ontologyAllowed: false },
  { value: 'Array',         group: 'Structured',   compatGroup: 'array',    icon: 'array',          color: BASE_TYPE_COLOR, description: 'Ordered list of values',       ontologyAllowed: false },

  // ── Binary ──
  { value: 'Binary',        group: 'Binary',       compatGroup: 'binary',   icon: 'document-code',  color: BASE_TYPE_COLOR, description: 'Raw bytes / blob',             ontologyAllowed: false },

  // ── Geospatial ── (Node-specific, beyond Foundry's primitives — a
  // first-class lat/lng type so synced geo columns persist + map)
  { value: 'GeoPoint',      group: 'Geospatial',   compatGroup: 'geo',      icon: 'globe',          color: BASE_TYPE_COLOR, description: 'Latitude / longitude pair' },
];

// Legacy / deprecated types — never surface in selectors. Kept here so
// `getBaseType`, `getCompatGroup`, and `getTypeMeta` keep resolving for
// existing data that still references them (Email columns in legacy
// schemas, etc.). New picks must come from `BASE_TYPES`.
//
// Migration intent: Email/URL/Phone/UUID/Text/Enum collapse to String;
// Attachment/Media collapse to Binary; Vector collapses to Array;
// Geohash/Geometry/TimeSeries/Time have no Foundry equivalent — store as
// Object or String at the storage layer. (GeoPoint was promoted to the
// active set as a first-class geospatial type.)

export const LEGACY_BASE_TYPES: BaseTypeEntry[] = [
  { value: 'Text',          group: 'String',       compatGroup: 'string',   icon: 'document',       color: BASE_TYPE_COLOR, description: 'Long text / multi-line', deprecated: true },
  { value: 'Enum',          group: 'String',       compatGroup: 'string',   icon: 'properties',     color: BASE_TYPE_COLOR, description: 'Fixed set of values', deprecated: true },
  { value: 'Time',          group: 'Date & Time',  compatGroup: 'datetime', icon: 'time',           color: BASE_TYPE_COLOR, description: 'Time without date', deprecated: true },
  { value: 'Geohash',       group: 'Geospatial',   compatGroup: 'geo',      icon: 'heatmap',        color: BASE_TYPE_COLOR, description: 'Geohash-encoded location', deprecated: true, ontologyAllowed: false },
  { value: 'Geometry',      group: 'Geospatial',   compatGroup: 'geo',      icon: 'path',           color: BASE_TYPE_COLOR, description: 'Polygon, line, or point', deprecated: true, ontologyAllowed: false },
  { value: 'Vector',        group: 'Structured',   compatGroup: 'array',    icon: 'scatter-plot',   color: BASE_TYPE_COLOR, description: 'Embedding / numeric array', deprecated: true, ontologyAllowed: false },
  { value: 'Attachment',    group: 'Binary',       compatGroup: 'binary',   icon: 'paperclip',      color: BASE_TYPE_COLOR, description: 'File attachment', deprecated: true, ontologyAllowed: false },
  { value: 'Media',         group: 'Binary',       compatGroup: 'binary',   icon: 'media',          color: BASE_TYPE_COLOR, description: 'Image, video, or audio', deprecated: true, ontologyAllowed: false },
  { value: 'Email',         group: 'Identity',     compatGroup: 'string',   icon: 'envelope',       color: BASE_TYPE_COLOR, description: 'Email address', deprecated: true },
  { value: 'URL',           group: 'Identity',     compatGroup: 'string',   icon: 'link',           color: BASE_TYPE_COLOR, description: 'Web link', deprecated: true },
  { value: 'Phone',         group: 'Identity',     compatGroup: 'string',   icon: 'phone',          color: BASE_TYPE_COLOR, description: 'Phone number', deprecated: true },
  { value: 'UUID',          group: 'Identity',     compatGroup: 'string',   icon: 'key',            color: BASE_TYPE_COLOR, description: 'Universally unique identifier', deprecated: true },
  { value: 'TimeSeries',    group: 'Series',       compatGroup: 'json',     icon: 'timeline-line-chart', color: BASE_TYPE_COLOR, description: 'Time-indexed sequence', deprecated: true, ontologyAllowed: false },
];

// ── Lookup helpers ─────────────────────────────────────────────

const _byValue = new Map<string, BaseTypeEntry>();
for (const bt of BASE_TYPES)         _byValue.set(bt.value, bt);
for (const bt of LEGACY_BASE_TYPES)  _byValue.set(bt.value, bt);

/** Get a base type entry by its canonical value. Case-sensitive. */
export function getBaseType(value: string): BaseTypeEntry | undefined {
  return _byValue.get(value);
}

/** Get the compatibility group for a type string (handles aliases). */
export function getCompatGroup(type: string): string {
  const entry = _byValue.get(type);
  if (entry) return entry.compatGroup;
  // Fallback aliases for raw / lowercase types from inference
  return ALIAS_COMPAT[type.toLowerCase()] || 'unknown';
}

/** Default literal value for a base type — what the right-hand of an
 *  operator should seed itself with when the left is type-aligned and
 *  the right has nothing committed yet (operand type alignment).
 *  Returns the stringified form that the per-type editor (Number /
 *  Boolean / Date / Timestamp / …) renders directly. */
export function getDefaultValueForBaseType(baseType: string): string {
  switch (baseType) {
    case 'Short':
    case 'Integer':
    case 'Long':
    case 'Float':
    case 'Double':
    case 'Decimal':
      return '0';
    case 'Boolean':
      return 'false';
    case 'Date': {
      // Current date as YYYY-MM-DD. Foundry's parity: when a user
      // picks a Date type the trigger immediately shows today, not
      // an empty stub or a Y2K anchor.
      const d = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    }
    case 'Timestamp':
      // Current ISO 8601 timestamp with `Z` (UTC). Captured at seed
      // time — the literal is constant after that, mirroring Foundry's
      // "relative selections are not dynamic" semantics.
      return new Date().toISOString();
    case 'Array':
      // Seed with one Null element so the picker has a starting slot
      // (matches Foundry — empty array editors are confusing).
      return '[null]';
    case 'String':
    case 'Object':
    case 'Binary':
    default:
      return '';
  }
}

/** Get icon + color for a type. Falls back gracefully. */
export function getTypeMeta(type: string): { icon: string; color: string } {
  const entry = _byValue.get(type);
  if (entry) return { icon: entry.icon, color: entry.color };
  // Try alias
  const canonical = ALIAS_TO_CANONICAL[type.toLowerCase()];
  if (canonical) {
    const e = _byValue.get(canonical);
    if (e) return { icon: e.icon, color: e.color };
  }
  return FALLBACK_META;
}

/** Resolve a type string (canonical or SQL alias) to the canonical
 *  `value` from BASE_TYPES / LEGACY_BASE_TYPES. Returns the input
 *  verbatim when no match is found so the caller can surface it
 *  literally in error messages (e.g. parametric types like
 *  `Decimal(10,2)` that we can't currently model). */
export function toCanonicalName(type: string): string {
  if (_byValue.has(type)) return type;
  const canonical = ALIAS_TO_CANONICAL[type.toLowerCase()];
  return canonical ?? type;
}

/** Whether a type can be persisted as an ontology property. Used by
 *  the object_type output validator. Unknown types default to `true`
 *  (be permissive — we don't want to block users on types we haven't
 *  catalogued yet). Aliases resolve through the canonical entry. */
export function isOntologyAllowed(type: string): boolean {
  const entry = _byValue.get(type);
  if (entry) return entry.ontologyAllowed !== false;
  const canonical = ALIAS_TO_CANONICAL[type.toLowerCase()];
  if (canonical) {
    const e = _byValue.get(canonical);
    if (e) return e.ontologyAllowed !== false;
  }
  return true;
}

const FALLBACK_META = { icon: 'property', color: BASE_TYPE_COLOR };

// ── Alias maps ────────────────────────────────────────────────
// Maps raw DB types / lowercase variants → canonical base type value

export const ALIAS_TO_CANONICAL: Record<string, string> = {
  // String
  string: 'String', text: 'Text', varchar: 'String', char: 'String',
  nvarchar: 'String', nchar: 'String', citext: 'String', name: 'String',
  enum: 'Enum',
  // Numeric
  short: 'Short', smallint: 'Short', tinyint: 'Short',
  int: 'Integer', integer: 'Integer', int4: 'Integer', serial: 'Integer',
  long: 'Long', bigint: 'Long', int8: 'Long', bigserial: 'Long',
  float: 'Float', float4: 'Float', real: 'Float',
  double: 'Double', float8: 'Double', 'double precision': 'Double',
  decimal: 'Decimal', numeric: 'Decimal', money: 'Decimal', number: 'Decimal',
  byte: 'Short',
  // Boolean
  boolean: 'Boolean', bool: 'Boolean', bit: 'Boolean', 'yes/no': 'Boolean',
  // Date & Time
  date: 'Date', time: 'Time',
  timestamp: 'Timestamp', 'timestamp with time zone': 'Timestamp',
  'timestamp without time zone': 'Timestamp', timestamptz: 'Timestamp',
  datetime: 'Timestamp', 'date & time': 'Timestamp',
  // Geo
  geopoint: 'GeoPoint', geohash: 'Geohash',
  geometry: 'Geometry', geography: 'Geometry', point: 'GeoPoint',
  polygon: 'Geometry', linestring: 'Geometry',
  // Structured
  json: 'Object', jsonb: 'Object', object: 'Object', map: 'Object',
  struct: 'Object', record: 'Object',
  array: 'Array', vector: 'Vector',
  // Binary
  binary: 'Binary', bytea: 'Binary', blob: 'Binary', varbinary: 'Binary',
  attachment: 'Attachment', media: 'Media', image: 'Media',
  // Identity
  email: 'Email', url: 'URL', uri: 'URL', phone: 'Phone',
  uuid: 'UUID', guid: 'UUID',
  // Series
  timeseries: 'TimeSeries',
};

const ALIAS_COMPAT: Record<string, string> = {};
for (const [alias, canonical] of Object.entries(ALIAS_TO_CANONICAL)) {
  const entry = _byValue.get(canonical);
  if (entry) ALIAS_COMPAT[alias] = entry.compatGroup;
}

// ── DB type normalization ──────────────────────────────────────
// Delegates to the adapter type registry (Capa 1) when an adapter
// prefix is present (e.g. 'postgres:int8'). Falls back to the
// ALIAS_TO_CANONICAL map + legacy pattern matching for unnamespaced
// types. New code should use resolveAdapterType() directly.

import { resolveAdapterType } from './adapter-type-registry';

export function normalizeDbType(raw: string): string {
  const prefixMatch = raw.match(/^([a-z]+):/i);
  if (prefixMatch) {
    return resolveAdapterType(prefixMatch[1], raw);
  }

  const t = raw.toLowerCase().trim();

  if (ALIAS_TO_CANONICAL[t]) return ALIAS_TO_CANONICAL[t];

  // Legacy pattern matching for callers that don't pass adapter prefix
  if (t.includes('varchar') || t.includes('char') || t.includes('text') || t === 'citext' || t === 'name') return 'String';
  if (t.includes('serial')) return t.includes('big') ? 'Long' : 'Integer';
  if (t.includes('smallint') || t.includes('tinyint') || t === 'int2') return 'Short';
  if (t.includes('bigint') || t === 'int8') return 'Long';
  if (t.includes('int')) return 'Integer';
  if (t.includes('numeric') || t.includes('decimal') || t.includes('money')) return 'Decimal';
  if (t.includes('double') || t.includes('float8')) return 'Double';
  if (t.includes('float') || t.includes('real')) return 'Float';
  if (t.includes('bool')) return 'Boolean';
  if (t.includes('timestamptz') || t.includes('timestamp')) return 'Timestamp';
  if (t.includes('date')) return 'Date';
  if (t.includes('time')) return 'Time';
  if (t.includes('interval')) return 'String';
  if (t === 'json' || t === 'jsonb') return 'Object';
  if (t.includes('[]') || t === 'array') return 'Array';
  if (t === 'bytea' || t.includes('blob') || t.includes('binary')) return 'Binary';
  if (t.includes('geometry') || t.includes('geography') || t === 'point' || t === 'polygon') return 'Geometry';
  if (t === 'uuid') return 'UUID';
  if (t.includes('vector') || t.includes('embedding')) return 'Vector';

  return 'String';
}

// ── Value inference ────────────────────────────────────────────
// Delegates to inferTypeStrict (Capa 2) from the adapter type registry.
// Kept for backward compatibility — new code should use inferTypeStrict
// or inferSchemaFromRows directly.

import { inferTypeStrict } from './adapter-type-registry';

export function inferType(values: any[]): string {
  return inferTypeStrict(values);
}
