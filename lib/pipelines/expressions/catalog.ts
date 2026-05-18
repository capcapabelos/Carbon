// lib/pipelines/expressions/catalog.ts
// ═══════════════════════════════════════════════════════════════════
// Expression catalog — 36 curated transforms covering ~80% of the
// real-world cases (Foundry-aligned, dbt-utils intersect, Snowflake
// top functions). Declarative shape so the Expressions tab can render
// per-expression forms generically, and the compiler can dispatch by
// `id` at materialise.
// ═══════════════════════════════════════════════════════════════════

export type ParamKind = 'value' | 'enum' | 'branches';

interface BaseParam {
  name: string;
  label: string;
  required?: boolean;
  description?: string;
}

export interface ValueParam extends BaseParam {
  kind: 'value';
  // Hint for the TypeSelector default inside the slot. Not a hard
  // constraint — users can still pick any base type at fill time.
  baseType?: string;
  // Repeatable slot, used by `concat`, `greatest`, `coalesce`, etc.
  variadic?: boolean;
  // Bias the slot's PipelineConditionInput to open on this tab. Used
  // for params that are almost always literals (regex pattern, format
  // string, index, delimiter…) so the user doesn't have to click
  // through Columns first. Non-binding — the user can still switch.
  defaultTab?: 'value' | 'columns' | 'expressions';
}

export interface EnumParam extends BaseParam {
  kind: 'enum';
  options: { value: string; label: string }[];
  defaultValue?: string;
}

export interface BranchesParam extends BaseParam {
  kind: 'branches';
}

export type ExpressionParam = ValueParam | EnumParam | BranchesParam;

export type ExpressionCategory =
  | 'Conditional'
  | 'Math'
  | 'Comparison'
  | 'String'
  | 'Date & Time'
  | 'Array'
  | 'Object';

export interface ExpressionDef {
  id: string;
  name: string;
  category: ExpressionCategory;
  description: string;
  params: ExpressionParam[];
  returnType:
    | 'string'
    | 'numeric'
    | 'boolean'
    | 'date'       // returns a Date (YYYY-MM-DD)
    | 'timestamp'  // returns a Timestamp (full ISO)
    | 'datetime'   // legacy / polymorphic — collapses to Timestamp at type-alignment
    | 'array'
    | 'json'
    | 'binary';
  version: 'v1' | 'v2';
  examples?: string[];
}

// ── Shared enum option sets ────────────────────────────────────────

const DATE_UNITS = [
  { value: 'years',   label: 'Years' },
  { value: 'months',  label: 'Months' },
  { value: 'days',    label: 'Days' },
  { value: 'hours',   label: 'Hours' },
  { value: 'minutes', label: 'Minutes' },
  { value: 'seconds', label: 'Seconds' },
];

const DATE_PARTS = [
  { value: 'year',       label: 'Year' },
  { value: 'quarter',    label: 'Quarter' },
  { value: 'month',      label: 'Month' },
  { value: 'day',        label: 'Day' },
  { value: 'hour',       label: 'Hour' },
  { value: 'minute',     label: 'Minute' },
  { value: 'second',     label: 'Second' },
  { value: 'dayofweek',  label: 'Day of week' },
];

// Mirrors BASE_TYPES so cast targets stay aligned with the Foundry-
// strict set. Listed inline (not derived) so the catalog stays a pure
// data file with no cross-package imports.
const CAST_TARGETS = [
  { value: 'String',    label: 'String' },
  { value: 'Integer',   label: 'Integer' },
  { value: 'Long',      label: 'Long' },
  { value: 'Double',    label: 'Double' },
  { value: 'Decimal',   label: 'Decimal' },
  { value: 'Boolean',   label: 'Boolean' },
  { value: 'Date',      label: 'Date' },
  { value: 'Timestamp', label: 'Timestamp' },
];

// ── Catalog ────────────────────────────────────────────────────────

export const EXPRESSIONS: ExpressionDef[] = [
  // ── Conditional & null ───────────────────────────────────────────
  {
    id: 'if', name: 'If', category: 'Conditional', version: 'v2',
    description: 'Return one value when the condition is true, another when it is false.',
    returnType: 'string',
    params: [
      { name: 'condition', label: 'Condition', kind: 'value', baseType: 'Boolean', required: true },
      { name: 'then',      label: 'Then',      kind: 'value', required: true },
      { name: 'else',      label: 'Else',      kind: 'value', required: true },
    ],
    examples: ['if(amount > 100, "high", "low")'],
  },
  {
    id: 'case', name: 'Case', category: 'Conditional', version: 'v1',
    description: 'Evaluate multiple conditions in order and return the value for the first match.',
    returnType: 'string',
    params: [
      { name: 'branches', label: 'When / Then', kind: 'branches', required: true },
      { name: 'else',     label: 'Else',        kind: 'value',    required: true },
    ],
  },
  {
    id: 'coalesce', name: 'Coalesce', category: 'Conditional', version: 'v2',
    description: 'Return the first non-null value from the list of inputs.',
    returnType: 'string',
    params: [
      { name: 'values', label: 'Values', kind: 'value', variadic: true, required: true },
    ],
  },
  {
    id: 'is_null', name: 'Is null', category: 'Conditional', version: 'v2',
    description: 'Return true if the value is null.',
    returnType: 'boolean',
    params: [
      { name: 'value', label: 'Value', kind: 'value', required: true },
    ],
  },
  {
    id: 'cast', name: 'Cast', category: 'Conditional', version: 'v2',
    description: 'Convert a value to a different base type.',
    returnType: 'string',
    params: [
      { name: 'value',       label: 'Value',       kind: 'value', required: true },
      { name: 'target_type', label: 'Target type', kind: 'enum', options: CAST_TARGETS, defaultValue: 'String', required: true },
    ],
  },

  // ── Math ─────────────────────────────────────────────────────────
  {
    id: 'absolute_value', name: 'Absolute value', category: 'Math', version: 'v2',
    description: 'Return the absolute (non-negative) value of a number.',
    returnType: 'numeric',
    params: [
      { name: 'value', label: 'Value', kind: 'value', baseType: 'Double', required: true },
    ],
  },
  {
    id: 'round', name: 'Round', category: 'Math', version: 'v2',
    description: 'Round a number to a given number of decimal places.',
    returnType: 'numeric',
    params: [
      { name: 'value',    label: 'Value',    kind: 'value', baseType: 'Double',  required: true },
      { name: 'decimals', label: 'Decimals', kind: 'value', baseType: 'Integer', defaultTab: 'value' },
    ],
  },
  {
    id: 'ceil', name: 'Ceil', category: 'Math', version: 'v2',
    description: 'Round a number up to the nearest integer.',
    returnType: 'numeric',
    params: [
      { name: 'value', label: 'Value', kind: 'value', baseType: 'Double', required: true },
    ],
  },
  {
    id: 'floor', name: 'Floor', category: 'Math', version: 'v2',
    description: 'Round a number down to the nearest integer.',
    returnType: 'numeric',
    params: [
      { name: 'value', label: 'Value', kind: 'value', baseType: 'Double', required: true },
    ],
  },
  {
    id: 'power', name: 'Power', category: 'Math', version: 'v2',
    description: 'Raise a base to the given exponent.',
    returnType: 'numeric',
    params: [
      { name: 'base',     label: 'Base',     kind: 'value', baseType: 'Double', required: true },
      { name: 'exponent', label: 'Exponent', kind: 'value', baseType: 'Double', required: true },
    ],
  },

  // ── Comparison & aggregate-row ───────────────────────────────────
  {
    id: 'between', name: 'Between', category: 'Comparison', version: 'v2',
    description: 'Return true if a value lies in the inclusive range [lower, upper].',
    returnType: 'boolean',
    params: [
      { name: 'value', label: 'Value', kind: 'value', required: true },
      { name: 'lower', label: 'Lower', kind: 'value', required: true },
      { name: 'upper', label: 'Upper', kind: 'value', required: true },
    ],
  },
  {
    id: 'greatest', name: 'Greatest', category: 'Comparison', version: 'v2',
    description: 'Return the largest value from the inputs.',
    returnType: 'numeric',
    params: [
      { name: 'values', label: 'Values', kind: 'value', variadic: true, required: true },
    ],
  },
  {
    id: 'least', name: 'Least', category: 'Comparison', version: 'v2',
    description: 'Return the smallest value from the inputs.',
    returnType: 'numeric',
    params: [
      { name: 'values', label: 'Values', kind: 'value', variadic: true, required: true },
    ],
  },

  // ── String ───────────────────────────────────────────────────────
  {
    id: 'concat', name: 'Concat strings', category: 'String', version: 'v2',
    description: 'Join string values into a single string, in order.',
    returnType: 'string',
    params: [
      { name: 'values', label: 'Values', kind: 'value', baseType: 'String', variadic: true, required: true },
    ],
  },
  {
    id: 'substring', name: 'Substring', category: 'String', version: 'v2',
    description: 'Extract a substring starting at a position, optionally limited in length.',
    returnType: 'string',
    params: [
      { name: 'string', label: 'String', kind: 'value', baseType: 'String',  required: true },
      { name: 'start',  label: 'Start',  kind: 'value', baseType: 'Integer', required: true, defaultTab: 'value' },
      { name: 'length', label: 'Length', kind: 'value', baseType: 'Integer', defaultTab: 'value' },
    ],
  },
  {
    id: 'length', name: 'Length', category: 'String', version: 'v2',
    description: 'Return the number of characters in a string.',
    returnType: 'numeric',
    params: [
      { name: 'string', label: 'String', kind: 'value', baseType: 'String', required: true },
    ],
  },
  {
    id: 'upper', name: 'Upper case', category: 'String', version: 'v2',
    description: 'Convert a string to upper case.',
    returnType: 'string',
    params: [
      { name: 'string', label: 'String', kind: 'value', baseType: 'String', required: true },
    ],
  },
  {
    id: 'lower', name: 'Lower case', category: 'String', version: 'v2',
    description: 'Convert a string to lower case.',
    returnType: 'string',
    params: [
      { name: 'string', label: 'String', kind: 'value', baseType: 'String', required: true },
    ],
  },
  {
    id: 'trim', name: 'Trim', category: 'String', version: 'v2',
    description: 'Remove leading and trailing characters (whitespace by default).',
    returnType: 'string',
    params: [
      { name: 'string', label: 'String', kind: 'value', baseType: 'String', required: true },
      { name: 'chars',  label: 'Chars',  kind: 'value', baseType: 'String', defaultTab: 'value' },
    ],
  },
  {
    id: 'replace', name: 'Replace', category: 'String', version: 'v2',
    description: 'Replace every occurrence of a substring with another.',
    returnType: 'string',
    params: [
      { name: 'string',      label: 'String',      kind: 'value', baseType: 'String', required: true },
      { name: 'search',      label: 'Search',      kind: 'value', baseType: 'String', required: true, defaultTab: 'value' },
      { name: 'replacement', label: 'Replacement', kind: 'value', baseType: 'String', required: true, defaultTab: 'value' },
    ],
  },
  {
    id: 'regex_replace', name: 'Regex replace', category: 'String', version: 'v2',
    description: 'Replace text that matches a regular expression pattern.',
    returnType: 'string',
    params: [
      { name: 'string',      label: 'String',      kind: 'value', baseType: 'String', required: true },
      { name: 'pattern',     label: 'Pattern',     kind: 'value', baseType: 'String', required: true, defaultTab: 'value' },
      { name: 'replacement', label: 'Replacement', kind: 'value', baseType: 'String', required: true, defaultTab: 'value' },
    ],
  },
  {
    id: 'contains', name: 'Contains', category: 'String', version: 'v2',
    description: 'Return true if the string contains the search substring.',
    returnType: 'boolean',
    params: [
      { name: 'string', label: 'String', kind: 'value', baseType: 'String', required: true },
      { name: 'search', label: 'Search', kind: 'value', baseType: 'String', required: true },
    ],
  },
  {
    id: 'split', name: 'Split', category: 'String', version: 'v2',
    description: 'Split a string into an array of substrings using a delimiter.',
    returnType: 'array',
    params: [
      { name: 'string',    label: 'String',    kind: 'value', baseType: 'String', required: true },
      { name: 'delimiter', label: 'Delimiter', kind: 'value', baseType: 'String', required: true, defaultTab: 'value' },
    ],
  },

  // ── Date & Time ──────────────────────────────────────────────────
  {
    id: 'current_timestamp', name: 'Current timestamp', category: 'Date & Time', version: 'v2',
    description: 'Return the current timestamp when the query runs.',
    returnType: 'timestamp',
    params: [],
  },
  {
    id: 'current_date', name: 'Current date', category: 'Date & Time', version: 'v2',
    description: 'Return the current date when the query runs.',
    returnType: 'date',
    params: [],
  },
  {
    id: 'add_to_date', name: 'Add to date', category: 'Date & Time', version: 'v2',
    description: 'Add a number of time units to a date or timestamp.',
    returnType: 'timestamp',
    params: [
      { name: 'date',   label: 'Date',   kind: 'value', baseType: 'Timestamp', required: true },
      { name: 'amount', label: 'Amount', kind: 'value', baseType: 'Integer',   required: true },
      { name: 'unit',   label: 'Unit',   kind: 'enum',  options: DATE_UNITS, defaultValue: 'days', required: true },
    ],
  },
  {
    id: 'date_diff', name: 'Date diff', category: 'Date & Time', version: 'v2',
    description: 'Return the difference between two dates in the chosen unit.',
    returnType: 'numeric',
    params: [
      { name: 'start', label: 'Start', kind: 'value', baseType: 'Timestamp', required: true },
      { name: 'end',   label: 'End',   kind: 'value', baseType: 'Timestamp', required: true },
      { name: 'unit',  label: 'Unit',  kind: 'enum',  options: DATE_UNITS, defaultValue: 'days', required: true },
    ],
  },
  {
    id: 'date_part', name: 'Date part', category: 'Date & Time', version: 'v2',
    description: 'Extract a part (year, month, day…) from a date or timestamp.',
    returnType: 'numeric',
    params: [
      { name: 'date', label: 'Date', kind: 'value', baseType: 'Timestamp', required: true },
      { name: 'part', label: 'Part', kind: 'enum',  options: DATE_PARTS, defaultValue: 'year', required: true },
    ],
  },
  {
    id: 'format_timestamp', name: 'Format timestamp', category: 'Date & Time', version: 'v2',
    description: 'Render a timestamp as a string using a format pattern.',
    returnType: 'string',
    params: [
      { name: 'timestamp', label: 'Timestamp', kind: 'value', baseType: 'Timestamp', required: true },
      { name: 'format',    label: 'Format',    kind: 'value', baseType: 'String',    required: true, defaultTab: 'value' },
    ],
  },

  // ── Array ────────────────────────────────────────────────────────
  {
    id: 'array_contains', name: 'Array contains', category: 'Array', version: 'v2',
    description: 'Return true if the array contains the given element.',
    returnType: 'boolean',
    params: [
      { name: 'array',   label: 'Array',   kind: 'value', baseType: 'Array', required: true },
      { name: 'element', label: 'Element', kind: 'value', required: true },
    ],
  },
  {
    id: 'array_length', name: 'Array length', category: 'Array', version: 'v2',
    description: 'Return the number of elements in an array.',
    returnType: 'numeric',
    params: [
      { name: 'array', label: 'Array', kind: 'value', baseType: 'Array', required: true },
    ],
  },
  {
    id: 'array_element', name: 'Array element', category: 'Array', version: 'v2',
    description: 'Return the element at the given index (zero-based).',
    returnType: 'string',
    params: [
      { name: 'array', label: 'Array', kind: 'value', baseType: 'Array',   required: true },
      { name: 'index', label: 'Index', kind: 'value', baseType: 'Integer', required: true, defaultTab: 'value' },
    ],
  },
  {
    id: 'array_distinct', name: 'Array distinct', category: 'Array', version: 'v2',
    description: 'Return a new array with duplicate elements removed.',
    returnType: 'array',
    params: [
      { name: 'array', label: 'Array', kind: 'value', baseType: 'Array', required: true },
    ],
  },

  // ── Object / Map ─────────────────────────────────────────────────
  {
    id: 'get_field', name: 'Get field', category: 'Object', version: 'v2',
    description: 'Return the value of a field from an object or map.',
    returnType: 'string',
    params: [
      { name: 'object', label: 'Object', kind: 'value', baseType: 'Object', required: true },
      { name: 'field',  label: 'Field',  kind: 'value', baseType: 'String', required: true, defaultTab: 'value' },
    ],
  },
  {
    id: 'has_key', name: 'Has key', category: 'Object', version: 'v2',
    description: 'Return true if the object contains the given key.',
    returnType: 'boolean',
    params: [
      { name: 'object', label: 'Object', kind: 'value', baseType: 'Object', required: true },
      { name: 'key',    label: 'Key',    kind: 'value', baseType: 'String', required: true, defaultTab: 'value' },
    ],
  },
  {
    id: 'json_parse', name: 'Parse JSON', category: 'Object', version: 'v2',
    description: 'Parse a JSON string into an object value.',
    returnType: 'json',
    params: [
      { name: 'string', label: 'String', kind: 'value', baseType: 'String', required: true },
    ],
  },
];

// ── Lookup helpers ────────────────────────────────────────────────

const _byId = new Map<string, ExpressionDef>();
for (const e of EXPRESSIONS) _byId.set(e.id, e);

export function getExpression(id: string): ExpressionDef | undefined {
  return _byId.get(id);
}

export const EXPRESSION_CATEGORIES: ExpressionCategory[] = [
  'Conditional',
  'Math',
  'Comparison',
  'String',
  'Date & Time',
  'Array',
  'Object',
];

export function getExpressionsByCategory(): Array<{ category: ExpressionCategory; items: ExpressionDef[] }> {
  return EXPRESSION_CATEGORIES.map((category) => ({
    category,
    items: EXPRESSIONS.filter((e) => e.category === category),
  }));
}
