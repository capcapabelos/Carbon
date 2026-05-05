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

export interface BaseTypeEntry {
  value: string;
  group: string;
  compatGroup: string;
  icon: string;
  color: string;
  description: string;
}

// ── Canonical base types ────────────────────────────────────────

export const BASE_TYPES: BaseTypeEntry[] = [
  // ── String ──
  { value: 'String',        group: 'String',       compatGroup: 'string',   icon: 'font',           color: '#5c7080', description: 'Text value' },
  { value: 'Text',          group: 'String',       compatGroup: 'string',   icon: 'document',       color: '#5c7080', description: 'Long text / multi-line' },
  { value: 'Enum',          group: 'String',       compatGroup: 'string',   icon: 'properties',     color: '#5c7080', description: 'Fixed set of values' },

  // ── Numeric — integer ──
  { value: 'Short',         group: 'Numeric',      compatGroup: 'numeric',  icon: 'numerical',      color: '#2965cc', description: '16-bit signed integer' },
  { value: 'Integer',       group: 'Numeric',      compatGroup: 'numeric',  icon: 'numerical',      color: '#2965cc', description: '32-bit signed integer' },
  { value: 'Long',          group: 'Numeric',      compatGroup: 'numeric',  icon: 'numerical',      color: '#2965cc', description: '64-bit signed integer' },

  // ── Numeric — floating point ──
  { value: 'Float',         group: 'Numeric',      compatGroup: 'numeric',  icon: 'percentage',     color: '#634dbf', description: '32-bit floating point' },
  { value: 'Double',        group: 'Numeric',      compatGroup: 'numeric',  icon: 'percentage',     color: '#634dbf', description: '64-bit floating point' },
  { value: 'Decimal',       group: 'Numeric',      compatGroup: 'numeric',  icon: 'percentage',     color: '#634dbf', description: 'Arbitrary-precision decimal' },

  // ── Boolean ──
  { value: 'Boolean',       group: 'Boolean',      compatGroup: 'boolean',  icon: 'tick-circle',    color: '#0d8050', description: 'True / False' },

  // ── Date & Time ──
  { value: 'Date',          group: 'Date & Time',  compatGroup: 'datetime', icon: 'calendar',       color: '#d9822b', description: 'Date without time' },
  { value: 'Time',          group: 'Date & Time',  compatGroup: 'datetime', icon: 'time',           color: '#d9822b', description: 'Time without date' },
  { value: 'Timestamp',     group: 'Date & Time',  compatGroup: 'datetime', icon: 'stopwatch',      color: '#d9822b', description: 'Date + time with timezone' },

  // ── Geo ──
  { value: 'GeoPoint',      group: 'Geo',          compatGroup: 'geo',      icon: 'map-marker',     color: '#c23030', description: 'Latitude / longitude pair' },
  { value: 'Geohash',       group: 'Geo',          compatGroup: 'geo',      icon: 'heatmap',        color: '#c23030', description: 'Geohash-encoded location' },
  { value: 'Geometry',      group: 'Geo',          compatGroup: 'geo',      icon: 'path',           color: '#c23030', description: 'Polygon, line, or point' },

  // ── Structured ──
  { value: 'Object',        group: 'Structured',   compatGroup: 'json',     icon: 'code-block',     color: '#5c7080', description: 'JSON object / map' },
  { value: 'Array',         group: 'Structured',   compatGroup: 'array',    icon: 'array',          color: '#5c7080', description: 'Ordered list of values' },
  { value: 'Vector',        group: 'Structured',   compatGroup: 'array',    icon: 'scatter-plot',   color: '#634dbf', description: 'Embedding / numeric array' },

  // ── Binary ──
  { value: 'Binary',        group: 'Binary',       compatGroup: 'binary',   icon: 'document-code',  color: '#5c7080', description: 'Raw bytes / blob' },
  { value: 'Attachment',    group: 'Binary',       compatGroup: 'binary',   icon: 'paperclip',      color: '#5c7080', description: 'File attachment' },
  { value: 'Media',         group: 'Binary',       compatGroup: 'binary',   icon: 'media',          color: '#5c7080', description: 'Image, video, or audio' },

  // ── Identity / Contact ──
  { value: 'Email',         group: 'Identity',     compatGroup: 'string',   icon: 'envelope',       color: '#9179f2', description: 'Email address' },
  { value: 'URL',           group: 'Identity',     compatGroup: 'string',   icon: 'link',           color: '#2b95d6', description: 'Web link' },
  { value: 'Phone',         group: 'Identity',     compatGroup: 'string',   icon: 'phone',          color: '#9179f2', description: 'Phone number' },
  { value: 'UUID',          group: 'Identity',     compatGroup: 'string',   icon: 'key',            color: '#5c7080', description: 'Universally unique identifier' },

  // ── Series ──
  { value: 'TimeSeries',    group: 'Series',       compatGroup: 'json',     icon: 'timeline-line-chart', color: '#d9822b', description: 'Time-indexed sequence' },
];

// ── Lookup helpers ─────────────────────────────────────────────

const _byValue = new Map<string, BaseTypeEntry>();
for (const bt of BASE_TYPES) _byValue.set(bt.value, bt);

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

const FALLBACK_META = { icon: 'property', color: '#8a9ba8' };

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
// Converts raw database column types to canonical base type values.
// Used during dataset ingestion and schema inference.

export function normalizeDbType(raw: string): string {
  // Adapter outputs are sometimes namespaced (e.g. polling worker's
  // postgres adapter emits 'postgres:int8', mysql:'int4', oracle:
  // 'NUMBER'). Strip a leading `<word>:` prefix so the alias lookup
  // and the pattern matchers below see only the type token. Without
  // this, 'postgres:int8' falls through `t === 'int8'` and lands on
  // the generic `t.includes('int')` → 'Integer' branch, when the
  // correct answer is 'Long'.
  const t = raw.toLowerCase().trim().replace(/^[a-z]+:/, '');

  // Direct alias hit
  if (ALIAS_TO_CANONICAL[t]) return ALIAS_TO_CANONICAL[t];

  // Pattern matching for compound types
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

  return 'String'; // safe fallback
}

// ── Value inference ────────────────────────────────────────────
// Infers a canonical base type from sample values.

export function inferType(values: any[]): string {
  if (values.length === 0) return 'String';

  const types = values.map(v => {
    if (typeof v === 'number') return Number.isInteger(v) ? 'Integer' : 'Double';
    if (typeof v === 'boolean') return 'Boolean';
    if (typeof v === 'string') {
      if (/^\d{4}-\d{2}-\d{2}T/.test(v)) return 'Timestamp';
      if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return 'Date';
      if (/^\d{2}:\d{2}/.test(v)) return 'Time';
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return 'Email';
      if (/^https?:\/\//.test(v)) return 'URL';
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) return 'UUID';
      if (/^[\+]?[(]?[0-9]{1,4}[)]?[-\s./0-9]{6,}$/.test(v)) return 'Phone';
      if (/^-?\d+$/.test(v) && v.length < 15) return 'Integer';
      if (/^-?\d+(\.\d+)?$/.test(v) && v.length < 20) return 'Double';
      return 'String';
    }
    if (Array.isArray(v)) return 'Array';
    if (typeof v === 'object' && v !== null) return 'Object';
    return 'String';
  });

  const freq: Record<string, number> = {};
  for (const t of types) freq[t] = (freq[t] || 0) + 1;
  return Object.entries(freq).sort((a, b) => b[1] - a[1])[0][0];
}
