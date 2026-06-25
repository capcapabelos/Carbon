// lib/types/adapter-type-registry.ts
//
// Capa 1 + Capa 2 of the Base Types Mapping Engine v2.
//
// Capa 1 — Adapter Type Registry
//   Per-adapter typed maps that replace the regex-based normalizeDbType.
//   Each adapter declares its EXACT type map. Unknown types → 'String'.
//
// Capa 2 — Two-Pass Type Inference
//   For schema-less sources (CSV, Excel, APIs). Pass 1 samples N rows
//   to propose a candidate type. Pass 2 validates 100% of values match.
//   Any mismatch → fallback to 'String'. Zero tolerance for mixed columns.

// ─────────────────────────────────────────────────────────────────────
// Capa 1 — Adapter Type Registry
// ─────────────────────────────────────────────────────────────────────

type CanonicalType = string;

interface AdapterTypeMap {
  exact: Record<string, CanonicalType>;
  patterns?: Array<{ test: RegExp; type: CanonicalType }>;
}

const POSTGRES: AdapterTypeMap = {
  exact: {
    'boolean': 'Boolean', 'bool': 'Boolean',
    'smallint': 'Short', 'int2': 'Short',
    'integer': 'Integer', 'int': 'Integer', 'int4': 'Integer', 'serial': 'Integer',
    'bigint': 'Long', 'int8': 'Long', 'bigserial': 'Long',
    'real': 'Float', 'float4': 'Float',
    'double precision': 'Double', 'float8': 'Double',
    'numeric': 'Decimal', 'decimal': 'Decimal', 'money': 'Decimal',
    'character varying': 'String', 'varchar': 'String', 'text': 'String',
    'char': 'String', 'character': 'String', 'citext': 'String', 'name': 'String',
    'uuid': 'String',
    'date': 'Date',
    'time': 'Time', 'time without time zone': 'Time', 'time with time zone': 'Time',
    'timestamp': 'Timestamp', 'timestamptz': 'Timestamp',
    'timestamp without time zone': 'Timestamp', 'timestamp with time zone': 'Timestamp',
    'json': 'Object', 'jsonb': 'Object',
    'bytea': 'Binary',
    'interval': 'String',
    // Geo types ingest as String (physical) — geographic meaning is a
    // Map / ontology-layer concern, not a dataset column type.
    'point': 'String', 'geometry': 'String', 'geography': 'String',
    'polygon': 'String', 'linestring': 'String',
  },
  patterns: [
    { test: /^character varying\(\d+\)$/, type: 'String' },
    { test: /^numeric\(\d+,\s*\d+\)$/, type: 'Decimal' },
    { test: /^varchar\(\d+\)$/, type: 'String' },
    { test: /^char\(\d+\)$/, type: 'String' },
    { test: /\[\]$/, type: 'Array' },
  ],
};

const MYSQL: AdapterTypeMap = {
  exact: {
    'tinyint': 'Short', 'smallint': 'Short',
    'mediumint': 'Integer', 'int': 'Integer', 'integer': 'Integer',
    'bigint': 'Long',
    'float': 'Float', 'double': 'Double',
    'decimal': 'Decimal', 'numeric': 'Decimal',
    'bit': 'Boolean', 'boolean': 'Boolean', 'bool': 'Boolean',
    'tinyint(1)': 'Boolean',
    'char': 'String', 'varchar': 'String',
    'tinytext': 'String', 'text': 'String', 'mediumtext': 'String', 'longtext': 'String',
    'enum': 'String', 'set': 'String',
    'date': 'Date', 'time': 'Time',
    'datetime': 'Timestamp', 'timestamp': 'Timestamp',
    'year': 'Integer',
    'binary': 'Binary', 'varbinary': 'Binary',
    'tinyblob': 'Binary', 'blob': 'Binary', 'mediumblob': 'Binary', 'longblob': 'Binary',
    'json': 'Object',
    'geometry': 'String', 'point': 'String',
    'polygon': 'String', 'linestring': 'String',
  },
  patterns: [
    { test: /^varchar\(\d+\)$/, type: 'String' },
    { test: /^char\(\d+\)$/, type: 'String' },
    { test: /^decimal\(\d+,\s*\d+\)$/, type: 'Decimal' },
    { test: /^enum\(.*\)$/, type: 'String' },
    { test: /^int\(\d+\)$/, type: 'Integer' },
    { test: /^bigint\(\d+\)$/, type: 'Long' },
    { test: /^tinyint\(\d+\)$/, type: 'Short' },
  ],
};

const SQLSERVER: AdapterTypeMap = {
  exact: {
    'bit': 'Boolean',
    'tinyint': 'Short', 'smallint': 'Short',
    'int': 'Integer',
    'bigint': 'Long',
    'real': 'Float', 'float': 'Double',
    'decimal': 'Decimal', 'numeric': 'Decimal', 'money': 'Decimal', 'smallmoney': 'Decimal',
    'char': 'String', 'varchar': 'String', 'text': 'String',
    'nchar': 'String', 'nvarchar': 'String', 'ntext': 'String',
    'date': 'Date', 'time': 'Time',
    'datetime': 'Timestamp', 'datetime2': 'Timestamp',
    'smalldatetime': 'Timestamp', 'datetimeoffset': 'Timestamp',
    'binary': 'Binary', 'varbinary': 'Binary', 'image': 'Binary',
    'uniqueidentifier': 'String',
    'xml': 'String',
    'geography': 'String', 'geometry': 'String',
  },
  patterns: [
    { test: /^varchar\(\d+\)$/, type: 'String' },
    { test: /^nvarchar\(\d+\)$/, type: 'String' },
    { test: /^decimal\(\d+,\s*\d+\)$/, type: 'Decimal' },
    { test: /^numeric\(\d+,\s*\d+\)$/, type: 'Decimal' },
    { test: /^float\(\d+\)$/, type: 'Double' },
    { test: /^varchar\(max\)$/i, type: 'String' },
    { test: /^nvarchar\(max\)$/i, type: 'String' },
    { test: /^varbinary\(max\)$/i, type: 'Binary' },
  ],
};

const ORACLE: AdapterTypeMap = {
  exact: {
    'number': 'Decimal', 'integer': 'Integer', 'float': 'Double',
    'binary_float': 'Float', 'binary_double': 'Double',
    'varchar2': 'String', 'nvarchar2': 'String', 'char': 'String', 'nchar': 'String',
    'clob': 'String', 'nclob': 'String', 'long': 'String',
    'date': 'Timestamp',
    'timestamp': 'Timestamp', 'timestamp(6)': 'Timestamp',
    'timestamp with time zone': 'Timestamp', 'timestamp with local time zone': 'Timestamp',
    'blob': 'Binary', 'raw': 'Binary', 'long raw': 'Binary',
    'sdo_geometry': 'String',
    'xmltype': 'String',
    'rowid': 'String', 'urowid': 'String',
  },
  patterns: [
    { test: /^varchar2\(\d+\)$/, type: 'String' },
    { test: /^number\(\d+,\s*\d+\)$/, type: 'Decimal' },
    { test: /^number\(\d+\)$/, type: 'Integer' },
    { test: /^raw\(\d+\)$/, type: 'Binary' },
    { test: /^timestamp\(\d+\)/, type: 'Timestamp' },
    { test: /^interval\b/, type: 'String' },
  ],
};

const DYNAMODB: AdapterTypeMap = {
  exact: {
    'S': 'String', 'STRING': 'String',
    'N': 'Decimal', 'NUMBER': 'Decimal',
    'B': 'Binary', 'BINARY': 'Binary',
    'BOOL': 'Boolean', 'BOOLEAN': 'Boolean',
    'NULL': 'String',
    'M': 'Object', 'MAP': 'Object',
    'L': 'Array', 'LIST': 'Array',
    'SS': 'Array', 'STRING_SET': 'Array',
    'NS': 'Array', 'NUMBER_SET': 'Array',
    'BS': 'Array', 'BINARY_SET': 'Array',
  },
};

const GENERIC_CLOUD: AdapterTypeMap = {
  exact: {
    'STRING': 'String', 'string': 'String',
    'INTEGER': 'Integer', 'integer': 'Integer', 'int': 'Integer',
    'NUMBER': 'Decimal', 'number': 'Decimal',
    'FLOAT': 'Double', 'float': 'Double', 'double': 'Double',
    'BOOLEAN': 'Boolean', 'boolean': 'Boolean', 'bool': 'Boolean',
    'DATETIME': 'Timestamp', 'datetime': 'Timestamp',
    'TIMESTAMP': 'Timestamp', 'timestamp': 'Timestamp',
    'DATE': 'Date', 'date': 'Date',
    'JSON': 'Object', 'json': 'Object', 'object': 'Object',
    'ARRAY': 'Array', 'array': 'Array',
    'BINARY': 'Binary', 'binary': 'Binary',
  },
};

export type AdapterName =
  | 'postgres' | 'mysql' | 'sqlserver' | 'oracle'
  | 'dynamodb' | 'cosmosdb' | 'excel' | 'hubspot'
  | 'woocommerce' | 'shopify' | 'generic';

export const REGISTRY: Record<string, AdapterTypeMap> = {
  postgres: POSTGRES,
  postgresql: POSTGRES,
  mysql: MYSQL,
  sqlserver: SQLSERVER,
  mssql: SQLSERVER,
  oracle: ORACLE,
  dynamodb: DYNAMODB,
  cosmosdb: GENERIC_CLOUD,
  excel: GENERIC_CLOUD,
  hubspot: GENERIC_CLOUD,
  woocommerce: GENERIC_CLOUD,
  shopify: GENERIC_CLOUD,
  generic: GENERIC_CLOUD,
};

/**
 * Resolve a raw source-database type to a canonical base type using the
 * adapter's typed registry. Falls back to 'String' for unknown types —
 * never guesses.
 */
export function resolveAdapterType(
  adapter: string,
  rawType: string,
): CanonicalType {
  const map = REGISTRY[adapter.toLowerCase()] ?? REGISTRY.generic;
  const trimmed = rawType.trim().replace(/^[a-z]+:/i, '');
  const normalized = trimmed.toLowerCase();

  // Try lowercase first, then original case (for DynamoDB single-char keys like 'S', 'N')
  const exact = map.exact[normalized] ?? map.exact[trimmed];
  if (exact) return exact;

  if (map.patterns) {
    for (const p of map.patterns) {
      if (p.test.test(normalized)) return p.type;
    }
  }

  return 'String';
}

/** Check if an adapter has an explicit type registry. */
export function hasAdapterRegistry(adapter: string): boolean {
  return adapter.toLowerCase() in REGISTRY;
}

// ─────────────────────────────────────────────────────────────────────
// Capa 2 — Two-Pass Type Inference
// ─────────────────────────────────────────────────────────────────────

type InferredType =
  | 'String' | 'Integer' | 'Long' | 'Double' | 'Boolean'
  | 'Timestamp' | 'Date' | 'Object' | 'Array';

/**
 * Classify a single JS value to a candidate type.
 * Only runtime types matter — string content is NEVER parsed as numeric.
 */
function classifyValue(v: unknown): InferredType {
  if (v === null || v === undefined) return 'String';
  switch (typeof v) {
    case 'number':
      return Number.isInteger(v)
        ? (v > 2_147_483_647 || v < -2_147_483_648 ? 'Long' : 'Integer')
        : 'Double';
    case 'boolean':
      return 'Boolean';
    case 'string': {
      if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return 'Timestamp';
      if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return 'Date';
      return 'String';
    }
    case 'object':
      return Array.isArray(v) ? 'Array' : 'Object';
    default:
      return 'String';
  }
}

/**
 * Check if a value is compatible with a target type.
 * More permissive than classifyValue — allows widening (Integer→Double).
 */
function isCompatible(v: unknown, target: InferredType): boolean {
  if (v === null || v === undefined) return true;
  const actual = classifyValue(v);
  if (actual === target) return true;
  if (target === 'Double' && (actual === 'Integer' || actual === 'Long')) return true;
  if (target === 'Long' && actual === 'Integer') return true;
  if (target === 'Timestamp' && actual === 'Date') return true;
  return false;
}

/**
 * Two-pass type inference for schema-less sources.
 *
 * Pass 1 (sample): Pick the most frequent type from the first N values.
 * Pass 2 (validate): Verify that 100% of ALL values are compatible.
 *                     If any value fails → 'String'.
 *
 * @param allValues - Every value in the column (not just a sample)
 * @param sampleSize - How many values to use for the candidate proposal
 */
export function inferTypeStrict(
  allValues: unknown[],
  sampleSize: number = 100,
): CanonicalType {
  const nonNull = allValues.filter(v => v !== null && v !== undefined);
  if (nonNull.length === 0) return 'String';

  // Pass 1 — sample to propose candidate
  const sample = nonNull.slice(0, sampleSize);
  const freq = new Map<InferredType, number>();
  for (const v of sample) {
    const t = classifyValue(v);
    freq.set(t, (freq.get(t) ?? 0) + 1);
  }

  // If ANY sample value is String mixed with numerics → String immediately
  const hasString = freq.has('String');
  const hasNumeric = freq.has('Integer') || freq.has('Long') || freq.has('Double');
  if (hasString && hasNumeric) return 'String';

  // Widen numeric types: Integer+Double → Double, Integer+Long → Long
  const hasInt = freq.has('Integer');
  const hasLong = freq.has('Long');
  const hasDouble = freq.has('Double');
  let candidate: InferredType;
  if (hasDouble && (hasInt || hasLong)) {
    candidate = 'Double';
  } else if (hasLong && hasInt) {
    candidate = 'Long';
  } else {
    candidate = 'String';
    let maxCount = 0;
    for (const [t, count] of freq) {
      if (count > maxCount) {
        maxCount = count;
        candidate = t;
      }
    }
  }

  if ((candidate === 'Integer' || candidate === 'Long' || candidate === 'Double')
    && hasString) {
    return 'String';
  }

  // Pass 2 — validate ALL values against the candidate
  for (const v of nonNull) {
    if (!isCompatible(v, candidate)) {
      return 'String';
    }
  }

  return candidate;
}

/**
 * Batch-infer types for a table of rows. Returns a type per column name.
 * Used by schema-less adapters (Excel, CosmosDB, APIs).
 *
 * Geo is intentionally NOT special-cased here — geographic mappability is a
 * Map-feature concern resolved on demand by the Map layer (lib/map), not a
 * base-type the deterministic inference engine should guess.
 */
export function inferSchemaFromRows(
  rows: Record<string, unknown>[],
  sampleSize: number = 100,
): Array<{ name: string; type: CanonicalType; nullable: boolean }> {
  if (rows.length === 0) return [];

  const columnNames = Object.keys(rows[0]);
  return columnNames.map(name => {
    const allValues = rows.map(r => r[name]);
    const hasNull = allValues.some(v => v === null || v === undefined);
    return {
      name,
      type: inferTypeStrict(allValues, sampleSize),
      nullable: hasNull,
    };
  });
}
