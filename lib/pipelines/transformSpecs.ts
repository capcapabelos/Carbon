// lib/pipelines/transformSpecs.ts
// ═══════════════════════════════════════════════════════════════════
// Transform catalog — single source of truth for the Transform path
// widget UI. Each entry declares its fields; a generic renderer in
// `PipelineTransformWidget` produces the form. The same spec drives:
//   - the picker in `PipelineTransformView`
//   - the widget body form
//   - (later) the SQL compiler in Phase C
//
// Categories follow `BASE_TYPES.group` from `lib/types/base-types.ts`
// so column-group filters map 1:1 without a translation table.
// ═══════════════════════════════════════════════════════════════════

import { BASE_TYPES, getBaseType, normalizeDbType } from '@/lib/types/base-types';
import type { CapabilityKey } from './capabilities';

// ── Domain types ─────────────────────────────────────────────────

export type Operation = 'Aggregate' | 'Cast' | 'Data preparation';

export type TypeGroup =
  | 'String'
  | 'Numeric'
  | 'Boolean'
  | 'Date & Time'
  | 'Geospatial'
  | 'Structured'
  | 'Binary'
  | 'Identity'
  | 'Series';

export type FieldType =
  | 'column'           // single column picker
  | 'columns'          // multi-column picker
  | 'enum'             // closed-list dropdown (options[] required)
  | 'text'             // freeform string
  | 'number'           // numeric input
  | 'expression'       // multi-line free expression (Phase D parses this)
  | 'pattern'          // freeform string with a presets dropdown (C.3)
  | 'aggregationList'  // ordered list of aggregations (Q.Aggregate)
  | 'columnOrLiteral'; // Phase 6 — toggle between column reference and typed literal

/** Q.Aggregate — one entry inside an `aggregationList` field.
 *  - `fn = 'Percentile'` → `column` + `percentile` (0-100).
 *  - other fns           → `column` is required.
 *  `alias` is the output column name.
 *
 *  Note: the `'Custom expression'` mode that previously allowed raw
 *  SQL was removed for security — pipeline runtime executes as a
 *  service-role pool that bypasses RLS, so a hand-typed expression
 *  could exfiltrate cross-workspace data. The `expression` field stays
 *  on the type for backward compatibility with old widget_snapshot
 *  rows but is no longer honoured by the compiler. */
export interface AggregationItem {
  id: string;
  fn: string;
  column?: string;
  /** Legacy — kept on the type only so deserialising an old snapshot
   *  doesn't break the TypeScript shape. The compiler ignores it. */
  expression?: string;
  percentile?: number;
  alias: string;
}

export interface FieldSpec {
  /** Stable id used as the key in `WidgetParams`. */
  id: string;
  label: string;
  type: FieldType;
  /** Closed list of options — only for `type: 'enum'`. */
  options?: string[];
  /** Named presets that fill the value with one click — only for
   *  `type: 'pattern'`. The dropdown also offers a synthetic
   *  "Custom" entry for freeform editing. */
  presets?: { name: string; value: string }[];
  /** Initial value when the widget is created. */
  default?: string | number;
  /** Apply stays disabled until every required field has a value. */
  required?: boolean;
  /** For `column`/`columns` only — restricts the picker to columns
   *  whose base-type group is in this list. */
  acceptsGroups?: TypeGroup[];
  /** Phase 2 — restrict to specific base types beyond `acceptsGroups`.
   *  Used when sub-group precision is needed (e.g. Bit shifts require
   *  integer-family specifically — Short/Integer/Long — not generic
   *  Numeric). Honoured by both the picker UI and the compiler-side
   *  `assertColumnType` guard. */
  acceptsTypes?: string[];
  /** Phase 2 — when true, the compiler validates that this output
   *  name doesn't collide with an existing column in the input
   *  schema. Defaults to true for fields with id 'output'; opt-out
   *  by setting explicitly to false for transforms that intentionally
   *  replace an existing column (Cast, Fill nulls, Rename column). */
  validateOutputCollision?: boolean;
  /** Phase 2 — for Structured columns whose elements have a known
   *  type group (e.g. Array max / Array min require numeric elements).
   *  Drives compiler-side guards in Phase 3. */
  acceptsArrayElement?: TypeGroup;
  placeholder?: string;
  helperText?: string;
}

export interface TransformSpec {
  /** Unique catalog name — used as `WidgetState.type` and as the
   *  display label on the widget header. */
  name: string;
  operation?: Operation;
  acceptsGroups?: TypeGroup[];
  fields: FieldSpec[];
  popular?: boolean;
  reusable?: boolean;
  udf?: boolean;
  /** Phase 5 — runtime DB capability this transform depends on. The
   *  compiler emits MISSING_CAPABILITY when the cap is absent (and
   *  capabilities have been provided to compileStack); the picker UI
   *  dims and disables entries whose capability is missing.
   *
   *  Allowed values:
   *    - `'postgis'`   — PostGIS extension (16 Geo transforms)
   *    - `'pgcrypto'`  — pgcrypto extension (3 Hash transforms)
   *    - `'pg14'`      — PostgreSQL 14+ (pg_input_is_valid for IPv4/IPv6) */
  requiresCapability?: CapabilityKey;
}

// ── Widget runtime state ─────────────────────────────────────────

export type FieldValue =
  | string
  | number
  | string[]
  | AggregationItem[]
  | ColumnOrLiteralValue
  | null;
export type WidgetParams = Record<string, FieldValue>;

/** Phase 6 — typed shape for the `columnOrLiteral` FieldType. Used by
 *  the comparison family (Equals / GT / GTE / LT / LTE) and Power of
 *  to express the right-hand side as either a column reference or a
 *  typed literal, instead of the pre-Phase-6 freeform-SQL splice. */
export interface ColumnOrLiteralValue {
  kind: 'column' | 'literal';
  value: string;
  /** Only meaningful for `kind: 'literal'`. When set, the compiler
   *  emits a typed Postgres cast (e.g. `'42'::integer`) so the
   *  downstream comparison sees the right type. Defaults to plain
   *  text quoting when omitted. */
  literalType?: 'String' | 'Integer' | 'Decimal' | 'Boolean' | 'Date' | 'Timestamp';
}

/** Type guard: distinguishes the new ColumnOrLiteralValue object shape
 *  from the legacy raw-string persistence (pre-Phase-6 `right` was a
 *  free SQL fragment, e.g. `'ES'` or just `country`). */
export function isColumnOrLiteralValue(v: unknown): v is ColumnOrLiteralValue {
  return !!v && typeof v === 'object' && !Array.isArray(v)
    && 'kind' in v && (v as any).kind !== undefined
    && 'value' in v;
}

/** Coerce a stored field value into the typed shape. Heuristic for
 *  legacy raw-string values (preserved for backward compat with
 *  pre-Phase-6 widgets):
 *    - SQL-quoted   `'foo'`             → literal String 'foo'
 *    - Boolean text `true|false`        → literal Boolean
 *    - Integer      `-?\d+`             → literal Integer
 *    - Decimal      `-?\d+\.\d+(eN)?`   → literal Decimal
 *    - ISO Date     `YYYY-MM-DD`        → literal Date
 *    - Anything else                    → column reference
 *  Empty / null inputs default to an empty literal so the UI can
 *  render the "Literal" mode with an empty text input. */
export function parseColumnOrLiteral(raw: unknown): ColumnOrLiteralValue {
  if (isColumnOrLiteralValue(raw)) return raw;
  if (raw == null) return { kind: 'literal', value: '' };
  if (typeof raw !== 'string') return { kind: 'literal', value: String(raw) };
  const trimmed = raw.trim();
  if (trimmed === '') return { kind: 'literal', value: '' };
  // Quoted string literal (legacy convention from pre-Phase-6 specs
  // where users typed `'ES'` for the right-hand side of Equals).
  if (/^'.*'$/.test(trimmed)) {
    return {
      kind: 'literal',
      value: trimmed.slice(1, -1).replace(/''/g, "'"),
      literalType: 'String',
    };
  }
  if (/^(true|false)$/i.test(trimmed)) {
    return { kind: 'literal', value: trimmed.toLowerCase(), literalType: 'Boolean' };
  }
  if (/^-?\d+$/.test(trimmed)) {
    return { kind: 'literal', value: trimmed, literalType: 'Integer' };
  }
  if (/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(trimmed)) {
    return { kind: 'literal', value: trimmed, literalType: 'Decimal' };
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return { kind: 'literal', value: trimmed, literalType: 'Date' };
  }
  // Anything else — assume column reference (the legacy convention).
  return { kind: 'column', value: trimmed };
}

/** Closed list of aggregation functions accepted by the merged
 *  Aggregate transform. Compiler maps each to SQL in Phase B. */
export const AGGREGATION_FUNCTIONS = [
  'Sum',
  'Avg',
  'Count',
  'Count distinct',
  'Min',
  'Max',
  'Stddev',
  'Variance',
  'Median',
  'Percentile',
] as const;

export type AggregationFn = typeof AGGREGATION_FUNCTIONS[number];

export interface WidgetState {
  id: string;
  /** Matches `TransformSpec.name`. */
  type: string;
  params: WidgetParams;
  /** True after the user clicks Apply on this widget AND the preview
   *  succeeds. Server-side filter `widgets.filter(w => w.applied)`
   *  uses this to decide which widgets enter the materialised chain. */
  applied: boolean;
  /** UI fold state — persisted on widget_snapshot so a re-open
   *  restores the editor exactly as the user left it. */
  collapsed?: boolean;
  /** Last error from preview / commit — persisted so a re-opened
   *  widget that errored stays red until the user re-Applies. Null/
   *  undefined when the widget is in success or fresh state. */
  errorMessage?: string | null;
}

// ── Sidebar wiring ───────────────────────────────────────────────

export const OPERATIONS: Operation[] = ['Aggregate', 'Cast', 'Data preparation'];

export const TYPE_GROUPS: TypeGroup[] = [
  'String', 'Numeric', 'Boolean', 'Date & Time', 'Geospatial',
  'Structured', 'Binary', 'Identity', 'Series',
];

export interface CategoryGroup {
  label?: string;
  items: string[];
}

export const CATEGORY_GROUPS: CategoryGroup[] = [
  { items: ['All', 'Popular', 'Reusables', 'Other'] },
  { label: 'Operations', items: OPERATIONS as unknown as string[] },
  { label: 'By type',    items: TYPE_GROUPS as unknown as string[] },
];

// ── Output naming default — works as a sentinel for transforms that
//    take 1 column and produce 1 column. The renderer leaves it as
//    free-text; the SQL compiler in Phase D substitutes `{col}` and
//    `{fn}` against the bound input column / function.
const NAMED_OUTPUT = '{col}_{fn}';

// Phase 2 — curated list of common IANA time zones used as presets in
// `Change timestamp time zone`. Covers ~95% of real-world traffic
// without overwhelming the picker. Custom zones still work via the
// `pattern` field's freeform Custom option (preserves backward
// compat for users with niche zones like Asia/Yangon).
const COMMON_TIME_ZONES: { name: string; value: string }[] = [
  { name: 'UTC',                            value: 'UTC' },
  // North America
  { name: 'America/New_York',               value: 'America/New_York' },
  { name: 'America/Chicago',                value: 'America/Chicago' },
  { name: 'America/Denver',                 value: 'America/Denver' },
  { name: 'America/Los_Angeles',            value: 'America/Los_Angeles' },
  { name: 'America/Phoenix',                value: 'America/Phoenix' },
  { name: 'America/Anchorage',              value: 'America/Anchorage' },
  { name: 'America/Honolulu',               value: 'America/Honolulu' },
  { name: 'America/Toronto',                value: 'America/Toronto' },
  { name: 'America/Vancouver',              value: 'America/Vancouver' },
  { name: 'America/Mexico_City',            value: 'America/Mexico_City' },
  // South America
  { name: 'America/Sao_Paulo',              value: 'America/Sao_Paulo' },
  { name: 'America/Argentina/Buenos_Aires', value: 'America/Argentina/Buenos_Aires' },
  { name: 'America/Lima',                   value: 'America/Lima' },
  { name: 'America/Bogota',                 value: 'America/Bogota' },
  // Europe
  { name: 'Europe/London',                  value: 'Europe/London' },
  { name: 'Europe/Paris',                   value: 'Europe/Paris' },
  { name: 'Europe/Berlin',                  value: 'Europe/Berlin' },
  { name: 'Europe/Madrid',                  value: 'Europe/Madrid' },
  { name: 'Europe/Rome',                    value: 'Europe/Rome' },
  { name: 'Europe/Amsterdam',               value: 'Europe/Amsterdam' },
  { name: 'Europe/Brussels',                value: 'Europe/Brussels' },
  { name: 'Europe/Vienna',                  value: 'Europe/Vienna' },
  { name: 'Europe/Zurich',                  value: 'Europe/Zurich' },
  { name: 'Europe/Stockholm',               value: 'Europe/Stockholm' },
  { name: 'Europe/Oslo',                    value: 'Europe/Oslo' },
  { name: 'Europe/Copenhagen',              value: 'Europe/Copenhagen' },
  { name: 'Europe/Helsinki',                value: 'Europe/Helsinki' },
  { name: 'Europe/Dublin',                  value: 'Europe/Dublin' },
  { name: 'Europe/Lisbon',                  value: 'Europe/Lisbon' },
  { name: 'Europe/Athens',                  value: 'Europe/Athens' },
  { name: 'Europe/Istanbul',                value: 'Europe/Istanbul' },
  { name: 'Europe/Warsaw',                  value: 'Europe/Warsaw' },
  { name: 'Europe/Prague',                  value: 'Europe/Prague' },
  { name: 'Europe/Moscow',                  value: 'Europe/Moscow' },
  // Asia
  { name: 'Asia/Tokyo',                     value: 'Asia/Tokyo' },
  { name: 'Asia/Shanghai',                  value: 'Asia/Shanghai' },
  { name: 'Asia/Hong_Kong',                 value: 'Asia/Hong_Kong' },
  { name: 'Asia/Singapore',                 value: 'Asia/Singapore' },
  { name: 'Asia/Seoul',                     value: 'Asia/Seoul' },
  { name: 'Asia/Bangkok',                   value: 'Asia/Bangkok' },
  { name: 'Asia/Manila',                    value: 'Asia/Manila' },
  { name: 'Asia/Jakarta',                   value: 'Asia/Jakarta' },
  { name: 'Asia/Kolkata',                   value: 'Asia/Kolkata' },
  { name: 'Asia/Karachi',                   value: 'Asia/Karachi' },
  { name: 'Asia/Dubai',                     value: 'Asia/Dubai' },
  { name: 'Asia/Riyadh',                    value: 'Asia/Riyadh' },
  { name: 'Asia/Jerusalem',                 value: 'Asia/Jerusalem' },
  // Africa
  { name: 'Africa/Cairo',                   value: 'Africa/Cairo' },
  { name: 'Africa/Johannesburg',            value: 'Africa/Johannesburg' },
  { name: 'Africa/Lagos',                   value: 'Africa/Lagos' },
  { name: 'Africa/Nairobi',                 value: 'Africa/Nairobi' },
  // Oceania
  { name: 'Australia/Sydney',               value: 'Australia/Sydney' },
  { name: 'Australia/Melbourne',            value: 'Australia/Melbourne' },
  { name: 'Australia/Perth',                value: 'Australia/Perth' },
  { name: 'Pacific/Auckland',               value: 'Pacific/Auckland' },
  { name: 'Pacific/Fiji',                   value: 'Pacific/Fiji' },
];

// ── Transform catalog ────────────────────────────────────────────

export const TRANSFORMS: TransformSpec[] = [
  // ────────────────────────────────────────────────── Aggregate
  // Q.Aggregate — single transform that replaces the legacy "Aggregate"
  // and "Aggregate multiple columns" pair. The aggregations field holds
  // an ordered list of {fn, column?, expression?, percentile?, alias}.
  // Legacy widget params are accepted at compile time via
  // `coerceAggregations` so persisted state survives the merge.
  {
    name: 'Aggregate', operation: 'Aggregate', popular: true,
    fields: [
      { id: 'group_by',     label: 'Group by',     type: 'columns' },
      { id: 'aggregations', label: 'Aggregations', type: 'aggregationList', required: true,
        helperText: 'Add one or more aggregations. Each row produces one output column.' },
    ],
  },
  {
    name: 'Pivot', operation: 'Aggregate', popular: true,
    fields: [
      { id: 'index',        label: 'Row dimensions',           type: 'columns', required: true,
        helperText: 'Columns kept as-is (rows of the pivoted output).' },
      { id: 'pivot',        label: 'Pivot column',             type: 'column',  required: true,
        helperText: 'Each value listed below becomes one output column.' },
      { id: 'pivot_values', label: 'Pivot values (JSON array)', type: 'expression', required: true,
        placeholder: '["ES", "FR", "DE"]',
        helperText: 'Each value generates one output column. Other values are ignored. Cap: 50 values.' },
      { id: 'value',        label: 'Value column',             type: 'column',  required: true },
      { id: 'fn',           label: 'Aggregation',              type: 'enum',    default: 'Sum',
        options: ['Sum','Avg','Count','Min','Max'] },
      { id: 'prefix',       label: 'Output column prefix',     type: 'text',
        helperText: 'Optional. Empty = column name = raw pivot value.' },
    ],
  },
  {
    name: 'Unpivot', operation: 'Aggregate',
    fields: [
      { id: 'id_columns',      label: 'Keep columns',      type: 'columns' },
      { id: 'unpivot_columns', label: 'Unpivot columns',   type: 'columns', required: true },
      { id: 'name_column',     label: 'Name column',       type: 'text', default: 'variable' },
      { id: 'value_column',    label: 'Value column',      type: 'text', default: 'value' },
    ],
  },
  {
    name: 'Rollup', operation: 'Aggregate',
    fields: [
      { id: 'group_by', label: 'Group by (hierarchy)', type: 'columns', required: true },
      { id: 'fn',       label: 'Function',             type: 'enum', required: true,
        options: ['Sum','Avg','Count','Min','Max'] },
      { id: 'column',   label: 'Column',               type: 'column', required: true },
      { id: 'output',   label: 'Output column name',   type: 'text', default: NAMED_OUTPUT },
    ],
  },
  {
    name: 'Top rows', operation: 'Aggregate', popular: true,
    fields: [
      { id: 'group_by',  label: 'Per group',  type: 'columns' },
      { id: 'order_by',  label: 'Order by',   type: 'column', required: true },
      { id: 'direction', label: 'Direction',  type: 'enum', default: 'Descending',
        options: ['Ascending','Descending'] },
      { id: 'nulls',     label: 'Nulls',      type: 'enum', default: 'Default',
        options: ['Default', 'NULLS FIRST', 'NULLS LAST'],
        helperText: 'Default: NULLS LAST for ASC, NULLS FIRST for DESC (Postgres default).' },
      { id: 'n',         label: 'Top N',      type: 'number', default: 10, required: true },
    ],
  },
  {
    name: 'Window', operation: 'Aggregate',
    fields: [
      { id: 'partition_by', label: 'Partition by', type: 'columns' },
      { id: 'order_by',     label: 'Order by',     type: 'column' },
      { id: 'fn',           label: 'Function',     type: 'enum', required: true,
        options: ['Row number','Rank','Dense rank','Lag','Lead','Sum','Avg','First value','Last value'] },
      { id: 'column',       label: 'Column',       type: 'column' },
      { id: 'output',       label: 'Output column name', type: 'text', default: 'window_value' },
    ],
  },

  // ────────────────────────────────────────────────── Cast
  // String cast always succeeds at the SQL level — no `on_error`
  // toggle needed. The other six accept `on_error: Abort | Set to NULL`
  // (Phase C.2): when "Set to NULL", the compiler emits a regex-
  // validated CASE WHEN so a single bad row can't abort the run.
  { name: 'Cast as String',    operation: 'Cast', popular: true,
    fields: [{ id: 'columns', label: 'Columns', type: 'columns', required: true }] },
  { name: 'Cast as Integer',   operation: 'Cast', popular: true,
    fields: [
      { id: 'columns',  label: 'Columns', type: 'columns', required: true,
        acceptsGroups: ['String','Numeric'] },
      { id: 'on_error', label: 'On bad value', type: 'enum', default: 'Abort',
        options: ['Abort', 'Set to NULL', 'Set to default'],
        helperText: 'What to do when a row contains a value that cannot be cast' },
      { id: 'default_value', label: 'Default value', type: 'text', placeholder: '0',
        helperText: 'Used when "Set to default" is selected. Must be castable to the target type.' },
    ] },
  { name: 'Cast as Double',    operation: 'Cast',
    fields: [
      { id: 'columns',  label: 'Columns', type: 'columns', required: true,
        acceptsGroups: ['String','Numeric'] },
      { id: 'on_error', label: 'On bad value', type: 'enum', default: 'Abort',
        options: ['Abort', 'Set to NULL', 'Set to default'] },
      { id: 'default_value', label: 'Default value', type: 'text', placeholder: '0.0' },
    ] },
  { name: 'Cast as Decimal',   operation: 'Cast',
    fields: [
      { id: 'columns',   label: 'Columns',   type: 'columns', required: true,
        acceptsGroups: ['String','Numeric'] },
      { id: 'precision', label: 'Precision', type: 'number', default: 18 },
      { id: 'scale',     label: 'Scale',     type: 'number', default: 2 },
      { id: 'on_error',  label: 'On bad value', type: 'enum', default: 'Abort',
        options: ['Abort', 'Set to NULL', 'Set to default'] },
      { id: 'default_value', label: 'Default value', type: 'text', placeholder: '0.00' },
    ] },
  { name: 'Cast as Boolean',   operation: 'Cast',
    fields: [
      { id: 'columns',  label: 'Columns', type: 'columns', required: true },
      { id: 'on_error', label: 'On bad value', type: 'enum', default: 'Abort',
        options: ['Abort', 'Set to NULL', 'Set to default'] },
      { id: 'default_value', label: 'Default value', type: 'text', placeholder: 'false' },
    ] },
  { name: 'Cast as Date',      operation: 'Cast',
    fields: [
      { id: 'columns',  label: 'Columns', type: 'columns', required: true,
        acceptsGroups: ['String','Date & Time'] },
      { id: 'format',   label: 'Date format', type: 'pattern', placeholder: 'YYYY-MM-DD',
        presets: [
          { name: 'Default (ISO 8601)', value: '' },
          { name: 'US (MM/DD/YYYY)',    value: 'MM/DD/YYYY' },
          { name: 'EU (DD/MM/YYYY)',    value: 'DD/MM/YYYY' },
          { name: 'Compact (YYYYMMDD)', value: 'YYYYMMDD' },
        ] },
      { id: 'on_error', label: 'On bad value', type: 'enum', default: 'Abort',
        options: ['Abort', 'Set to NULL', 'Set to default'],
        helperText: 'Lenient/default modes require the default ISO format (no custom pattern)' },
      { id: 'default_value', label: 'Default value', type: 'text', placeholder: '1970-01-01' },
    ] },
  { name: 'Cast as Timestamp', operation: 'Cast',
    fields: [
      { id: 'columns',  label: 'Columns', type: 'columns', required: true,
        acceptsGroups: ['String','Date & Time'] },
      { id: 'format',   label: 'Timestamp format', type: 'pattern',
        placeholder: 'YYYY-MM-DD HH24:MI:SS',
        presets: [
          { name: 'Default (ISO 8601)',     value: '' },
          { name: 'ISO with timezone',      value: 'YYYY-MM-DD"T"HH24:MI:SSOF' },
          { name: 'US date + time',         value: 'MM/DD/YYYY HH24:MI:SS' },
          { name: 'EU date + time',         value: 'DD/MM/YYYY HH24:MI:SS' },
          { name: 'Date only (no time)',    value: 'YYYY-MM-DD' },
        ] },
      { id: 'on_error', label: 'On bad value', type: 'enum', default: 'Abort',
        options: ['Abort', 'Set to NULL', 'Set to default'],
        helperText: 'Lenient/default modes require the default ISO format (no custom pattern)' },
      { id: 'default_value', label: 'Default value', type: 'text', placeholder: '1970-01-01 00:00:00' },
    ] },

  // ────────────────────────────────────────────────── Data preparation
  {
    name: 'Filter rows', operation: 'Data preparation', popular: true,
    fields: [
      { id: 'column', label: 'Column', type: 'column', required: true },
      { id: 'operator', label: 'Operator', type: 'enum', required: true,
        default: '=',
        options: [
          '=', '!=', '>', '<', '>=', '<=',
          'IS NULL', 'IS NOT NULL',
          'IN', 'NOT IN',
          'CONTAINS', 'STARTS WITH', 'ENDS WITH',
        ] },
      { id: 'value', label: 'Value', type: 'text',
        placeholder: 'e.g. 18 — or "a,b,c" for IN — empty for IS NULL',
        helperText: 'Comma-separated for IN / NOT IN. Substring for CONTAINS / STARTS WITH / ENDS WITH. Leave empty for IS NULL / IS NOT NULL.' },
    ],
  },
  {
    name: 'Drop column', operation: 'Data preparation', popular: true,
    fields: [{ id: 'columns', label: 'Columns to drop', type: 'columns', required: true }],
  },
  {
    name: 'Rename column', operation: 'Data preparation', popular: true,
    fields: [
      { id: 'column',   label: 'Column',   type: 'column', required: true },
      { id: 'new_name', label: 'New name', type: 'text',   required: true },
    ],
  },
  {
    name: 'Add constant column', operation: 'Data preparation',
    fields: [
      { id: 'name',  label: 'Column name', type: 'text', required: true },
      { id: 'value', label: 'Value',       type: 'text', required: true },
    ],
  },
  {
    name: 'Fill nulls', operation: 'Data preparation', popular: true,
    fields: [
      { id: 'columns', label: 'Columns',           type: 'columns', required: true },
      { id: 'value',   label: 'Replacement value', type: 'text',    required: true },
    ],
  },
  {
    name: 'Drop duplicates', operation: 'Data preparation', popular: true,
    fields: [{ id: 'columns', label: 'Based on columns', type: 'columns',
      helperText: 'Empty = compare entire rows' }],
  },
  {
    name: 'Coalesce', operation: 'Data preparation', popular: true,
    fields: [
      { id: 'columns', label: 'Columns (in priority order)', type: 'columns', required: true },
      { id: 'output',  label: 'Output column name', type: 'text', required: true },
    ],
  },
  {
    name: 'Order by', operation: 'Data preparation', popular: true,
    fields: [
      { id: 'column',    label: 'Column',    type: 'column', required: true },
      { id: 'direction', label: 'Direction', type: 'enum', default: 'Ascending',
        options: ['Ascending','Descending'] },
      { id: 'nulls',     label: 'Nulls',     type: 'enum', default: 'Default',
        options: ['Default', 'NULLS FIRST', 'NULLS LAST'],
        helperText: 'Default: NULLS LAST for ASC, NULLS FIRST for DESC (Postgres default).' },
    ],
  },
  {
    name: 'Limit', operation: 'Data preparation', popular: true,
    fields: [{ id: 'n', label: 'Number of rows', type: 'number', default: 100, required: true }],
  },
  {
    // Phase 2 — `seed` field removed: it was declared in the spec but
    // ignored by the compiler (UI lie). Sampling is now plainly
    // documented as Bernoulli (non-deterministic between runs).
    // Reproducible sampling requires session-level setseed() which
    // can't be guaranteed across CTE chains; deferred to a future
    // Sample-by-hash variant if needed.
    name: 'Sample', operation: 'Data preparation',
    fields: [
      { id: 'fraction', label: 'Fraction (0–1)',  type: 'number', default: 0.1, required: true,
        helperText: 'Bernoulli sampling — each row passes with this probability. Non-deterministic between runs.' },
    ],
  },
  {
    name: 'If condition', operation: 'Data preparation', popular: true,
    fields: [
      // Safe predicate: column + operator + value (no raw SQL splice).
      // Mirrors the Filter rows pattern — see the compiler header for
      // the security rationale.
      { id: 'column', label: 'Column', type: 'column', required: true },
      { id: 'operator', label: 'Operator', type: 'enum', required: true,
        default: '=',
        options: [
          '=', '!=', '>', '<', '>=', '<=',
          'IS NULL', 'IS NOT NULL',
          'IN', 'NOT IN',
          'CONTAINS', 'STARTS WITH', 'ENDS WITH',
        ] },
      { id: 'value', label: 'Value', type: 'text',
        placeholder: 'e.g. "active" — comma-separated for IN — empty for IS NULL' },
      { id: 'then_value', label: 'Then',  type: 'text', required: true },
      { id: 'else_value', label: 'Else',  type: 'text' },
      { id: 'output',     label: 'Output column name', type: 'text', required: true },
    ],
  },
  // ── Foundry parity additions: cover gaps that mid-size analysts hit
  // every day (sentinel cleanup, categorical recoding, dirty CSV
  // headers, JSON-in-string columns).
  {
    name: 'Create null value', operation: 'Data preparation',
    fields: [
      { id: 'columns', label: 'Columns', type: 'columns', required: true },
      { id: 'values',  label: 'Values to NULL (JSON array)', type: 'expression', required: true,
        placeholder: '["N/A", "-", "unknown", ""]',
        helperText: 'JSON array. Each occurrence of these values is replaced with NULL in place.' },
    ],
  },
  {
    name: 'Map values', operation: 'Data preparation',
    fields: [
      { id: 'column',         label: 'Column', type: 'column', required: true },
      { id: 'mappings',       label: 'Mappings (JSON object)', type: 'expression', required: true,
        placeholder: '{"M":"Male","F":"Female"}',
        helperText: 'JSON object mapping original values to replacement values.' },
      { id: 'on_error',       label: 'Unmapped values', type: 'enum', default: 'Keep original',
        options: ['Keep original', 'Set to NULL', 'Set to default'],
        helperText: 'What to do with values that aren\'t in the mappings table' },
      { id: 'default_value',  label: 'Default value', type: 'text',
        placeholder: 'unknown',
        helperText: 'Used when "Set to default" is selected.' },
      { id: 'output',         label: 'Output column name', type: 'text', default: '{col}_mapped' },
    ],
  },
  {
    name: 'Normalize column names', operation: 'Data preparation',
    fields: [
      { id: 'strategy', label: 'Strategy', type: 'enum', required: true, default: 'snake_case',
        options: ['snake_case', 'camelCase', 'lower', 'upper', 'kebab-case'],
        helperText: 'Applies to every column in the dataset.' },
    ],
  },
  {
    name: 'Parse JSON string', operation: 'Data preparation',
    fields: [
      { id: 'column',        label: 'String column',       type: 'column', required: true,
        acceptsGroups: ['String'] },
      { id: 'on_error',      label: 'On invalid JSON',     type: 'enum', default: 'Abort',
        options: ['Abort', 'Set to NULL'],
        helperText: 'Lenient mode replaces unparseable rows with NULL instead of aborting' },
      { id: 'output',        label: 'Output column name',  type: 'text', default: '{col}_parsed' },
    ],
  },

  // ── Q.DataPrep — Foundry parity additions ──────────────────────────
  {
    name: 'Clean string', operation: 'Data preparation',
    fields: [
      { id: 'column', label: 'Column', type: 'column', required: true, acceptsGroups: ['String'] },
      { id: 'trim',   label: 'Trim leading/trailing whitespace', type: 'enum', default: 'Yes',
        options: ['Yes', 'No'] },
      { id: 'collapse_whitespace', label: 'Collapse internal whitespace runs', type: 'enum', default: 'Yes',
        options: ['Yes', 'No'],
        helperText: 'Multiple spaces/tabs/newlines → single space.' },
      { id: 'remove_control_chars', label: 'Remove control characters', type: 'enum', default: 'No',
        options: ['Yes', 'No'],
        helperText: 'Strips non-printable bytes (NUL, BEL, etc.). Useful for messy CSV imports.' },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_clean' },
    ],
  },
  {
    name: 'Rename columns', operation: 'Data preparation',
    fields: [
      { id: 'mappings', label: 'Mappings (JSON object)', type: 'expression', required: true,
        placeholder: '{"old_name": "new_name", "fname": "first_name"}',
        helperText: 'JSON object {old → new}. Renames N columns at once; columns not in the map are unchanged.' },
    ],
  },
  {
    name: 'Unicode normalize', operation: 'Data preparation',
    fields: [
      { id: 'column', label: 'Column', type: 'column', required: true, acceptsGroups: ['String'] },
      { id: 'form',   label: 'Form',   type: 'enum', default: 'NFC',
        options: ['NFC', 'NFD', 'NFKC', 'NFKD'],
        helperText: 'NFC = canonical composed (most common). NFKD = compatibility decomposition (best for search/match keys).' },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_normalized' },
    ],
  },

  // ────────────────────────────────────────────────── String
  { name: 'Lower case', acceptsGroups: ['String'], popular: true,
    fields: [
      { id: 'column', label: 'Column', type: 'column', required: true, acceptsGroups: ['String'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_lower' },
    ] },
  { name: 'Upper case', acceptsGroups: ['String'],
    fields: [
      { id: 'column', label: 'Column', type: 'column', required: true, acceptsGroups: ['String'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_upper' },
    ] },
  { name: 'Trim', acceptsGroups: ['String'], popular: true,
    fields: [
      { id: 'column', label: 'Column', type: 'column', required: true, acceptsGroups: ['String'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_trimmed' },
    ] },
  { name: 'Substring', acceptsGroups: ['String'],
    fields: [
      { id: 'column', label: 'Column',                  type: 'column', required: true, acceptsGroups: ['String'] },
      { id: 'start',  label: 'Start position (1-based)', type: 'number', default: 1, required: true },
      { id: 'length', label: 'Length',                  type: 'number', required: true },
      { id: 'output', label: 'Output column name',      type: 'text', default: '{col}_substr' },
    ] },
  { name: 'Length', acceptsGroups: ['String'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true, acceptsGroups: ['String'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_length' },
    ] },
  { name: 'Concatenate strings', acceptsGroups: ['String'],
    fields: [
      { id: 'columns',   label: 'Columns',             type: 'columns', required: true, acceptsGroups: ['String'] },
      { id: 'separator', label: 'Separator',           type: 'text', default: '' },
      { id: 'output',    label: 'Output column name',  type: 'text', required: true },
    ] },
  { name: 'Replace', acceptsGroups: ['String'],
    fields: [
      { id: 'column',      label: 'Column',             type: 'column', required: true, acceptsGroups: ['String'] },
      { id: 'pattern',     label: 'Find',               type: 'text', required: true },
      { id: 'replacement', label: 'Replace with',       type: 'text' },
      { id: 'regex',       label: 'Pattern type',       type: 'enum', default: 'Literal',
        options: ['Literal', 'Regex'],
        helperText: 'Regex mode interprets Find as a Postgres regex (replaces all matches).' },
      { id: 'output',      label: 'Output column name', type: 'text', default: '{col}_replaced' },
    ] },
  { name: 'Match regex', acceptsGroups: ['String'],
    fields: [
      { id: 'column',  label: 'Column',             type: 'column', required: true, acceptsGroups: ['String'] },
      { id: 'pattern', label: 'Regex pattern',      type: 'text', required: true },
      { id: 'output',  label: 'Output column name', type: 'text', default: '{col}_match' },
    ] },

  // ── Foundry parity additions (Q.String iteration). Daily-use
  // string ops a mid-size data scientist needs: predicates, casing,
  // delimiter splits, padding, regex extraction, encoding utilities.
  { name: 'Starts with', acceptsGroups: ['String'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true, acceptsGroups: ['String'] },
      { id: 'prefix', label: 'Prefix',             type: 'text', required: true },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_starts_with' },
    ] },
  { name: 'Ends with', acceptsGroups: ['String'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true, acceptsGroups: ['String'] },
      { id: 'suffix', label: 'Suffix',             type: 'text', required: true },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_ends_with' },
    ] },
  { name: 'String contains', acceptsGroups: ['String'],
    fields: [
      { id: 'column',    label: 'Column',             type: 'column', required: true, acceptsGroups: ['String'] },
      { id: 'substring', label: 'Substring',          type: 'text', required: true },
      { id: 'case_sensitive', label: 'Case sensitive', type: 'enum', default: 'Yes',
        options: ['Yes', 'No'] },
      { id: 'output',    label: 'Output column name', type: 'text', default: '{col}_contains' },
    ] },
  { name: 'Title case', acceptsGroups: ['String'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true, acceptsGroups: ['String'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_titled' },
    ] },
  { name: 'Nullify empty string', acceptsGroups: ['String'],
    fields: [
      { id: 'columns', label: 'Columns', type: 'columns', required: true, acceptsGroups: ['String'],
        helperText: 'Replaces empty strings ("") with NULL in place.' },
      { id: 'trim', label: 'Trim whitespace first', type: 'enum', default: 'Yes',
        options: ['Yes', 'No'],
        helperText: 'When Yes, strings that are only whitespace also become NULL.' },
    ] },
  { name: 'Split string', acceptsGroups: ['String'],
    fields: [
      { id: 'column',    label: 'Column',             type: 'column', required: true, acceptsGroups: ['String'] },
      { id: 'delimiter', label: 'Delimiter',          type: 'text', required: true, default: ',' },
      { id: 'output',    label: 'Output column name', type: 'text', default: '{col}_parts' },
    ] },
  { name: 'Left of delimiter', acceptsGroups: ['String'],
    fields: [
      { id: 'column',    label: 'Column',             type: 'column', required: true, acceptsGroups: ['String'] },
      { id: 'delimiter', label: 'Delimiter',          type: 'text', required: true },
      { id: 'output',    label: 'Output column name', type: 'text', default: '{col}_left' },
    ] },
  { name: 'Right of delimiter', acceptsGroups: ['String'],
    fields: [
      { id: 'column',    label: 'Column',             type: 'column', required: true, acceptsGroups: ['String'] },
      { id: 'delimiter', label: 'Delimiter',          type: 'text', required: true },
      { id: 'output',    label: 'Output column name', type: 'text', default: '{col}_right' },
    ] },
  { name: 'Left pad', acceptsGroups: ['String'],
    fields: [
      { id: 'column',    label: 'Column',             type: 'column', required: true, acceptsGroups: ['String'] },
      { id: 'length',    label: 'Total length',       type: 'number', required: true },
      { id: 'fill',      label: 'Fill character',     type: 'text', default: ' ' },
      { id: 'output',    label: 'Output column name', type: 'text', default: '{col}_lpad' },
    ] },
  { name: 'Right pad', acceptsGroups: ['String'],
    fields: [
      { id: 'column',    label: 'Column',             type: 'column', required: true, acceptsGroups: ['String'] },
      { id: 'length',    label: 'Total length',       type: 'number', required: true },
      { id: 'fill',      label: 'Fill character',     type: 'text', default: ' ' },
      { id: 'output',    label: 'Output column name', type: 'text', default: '{col}_rpad' },
    ] },
  { name: 'Regex extract', acceptsGroups: ['String'],
    fields: [
      { id: 'column',  label: 'Column',             type: 'column', required: true, acceptsGroups: ['String'] },
      { id: 'pattern', label: 'Regex pattern',      type: 'text', required: true,
        helperText: 'Use parentheses for capture groups. The first group is returned; if none, the whole match.' },
      { id: 'group',   label: 'Capture group',      type: 'number', default: 1,
        helperText: 'Which capture group to return (1-based). Use 0 for the full match.' },
      { id: 'output',  label: 'Output column name', type: 'text', default: '{col}_extracted' },
    ] },
  { name: 'URL encode', acceptsGroups: ['String'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true, acceptsGroups: ['String'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_encoded' },
    ] },
  { name: 'Hash SHA-256', acceptsGroups: ['String'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true, acceptsGroups: ['String'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_hash' },
    ] },
  { name: 'Hash MD5', acceptsGroups: ['String'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true, acceptsGroups: ['String'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_md5',
        helperText: 'MD5 is fast and stable for dedup / change-detection. Not suitable for cryptographic security.' },
    ] },
  { name: 'Hash SHA-1', acceptsGroups: ['String'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true, acceptsGroups: ['String'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_sha1',
        helperText: 'SHA-1 is faster than SHA-256 and stable. Not suitable for cryptographic security.' },
    ] },

  // ────────────────────────────────────────────────── Numeric
  { name: 'Add numbers', acceptsGroups: ['Numeric'],
    fields: [
      { id: 'columns', label: 'Columns',             type: 'columns', required: true, acceptsGroups: ['Numeric'] },
      { id: 'output',  label: 'Output column name',  type: 'text', required: true },
    ] },
  { name: 'Subtract', acceptsGroups: ['Numeric'],
    fields: [
      { id: 'left',   label: 'Left',                type: 'column', required: true, acceptsGroups: ['Numeric'] },
      { id: 'right',  label: 'Right',               type: 'column', required: true, acceptsGroups: ['Numeric'] },
      { id: 'output', label: 'Output column name',  type: 'text', required: true },
    ] },
  { name: 'Multiply', acceptsGroups: ['Numeric'],
    fields: [
      { id: 'columns', label: 'Columns',             type: 'columns', required: true, acceptsGroups: ['Numeric'] },
      { id: 'output',  label: 'Output column name',  type: 'text', required: true },
    ] },
  { name: 'Divide', acceptsGroups: ['Numeric'],
    fields: [
      { id: 'numerator',   label: 'Numerator',          type: 'column', required: true, acceptsGroups: ['Numeric'] },
      { id: 'denominator', label: 'Denominator',        type: 'column', required: true, acceptsGroups: ['Numeric'] },
      { id: 'output',      label: 'Output column name', type: 'text', required: true },
    ] },
  { name: 'Round', acceptsGroups: ['Numeric'], popular: true,
    fields: [
      { id: 'column',   label: 'Column',             type: 'column', required: true, acceptsGroups: ['Numeric'] },
      { id: 'decimals', label: 'Decimal places',     type: 'number', default: 0 },
      { id: 'output',   label: 'Output column name', type: 'text', default: '{col}_rounded' },
    ] },
  { name: 'Absolute value', acceptsGroups: ['Numeric'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true, acceptsGroups: ['Numeric'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_abs' },
    ] },
  { name: 'Modulo', acceptsGroups: ['Numeric'],
    fields: [
      { id: 'column',  label: 'Column',             type: 'column', required: true, acceptsGroups: ['Numeric'] },
      { id: 'divisor', label: 'Divisor',            type: 'number', required: true },
      { id: 'output',  label: 'Output column name', type: 'text', default: '{col}_mod' },
    ] },
  { name: 'Format number', acceptsGroups: ['Numeric'],
    fields: [
      { id: 'column',  label: 'Column',             type: 'column', required: true, acceptsGroups: ['Numeric'] },
      { id: 'pattern', label: 'Format pattern',     type: 'pattern', default: 'FM999,999.00', required: true,
        presets: [
          { name: 'Decimal (2dp)',            value: 'FM999,999.00' },
          { name: 'Integer with thousands',   value: 'FM999,999,999' },
          { name: 'Currency USD',             value: '$FM999,999,999.00' },
          { name: 'Currency EUR',             value: 'FM999,999,999.00 EUR' },
          { name: 'Percentage',               value: 'FM999.00%' },
          { name: 'Scientific',               value: '9.99EEEE' },
        ],
        helperText: 'Postgres TO_CHAR pattern. FM strips leading/trailing spaces.' },
      { id: 'output',  label: 'Output column name', type: 'text', default: '{col}_formatted' },
    ] },

  // ── Q.Numeric Phase A — math basics ───────────────────────────────
  // Phase 6 — `exponent` migrated to columnOrLiteral. The picker
  // restricts column-mode picks to Numeric via `acceptsGroups`;
  // literal mode accepts any numeric string and emits a typed cast.
  { name: 'Power of', acceptsGroups: ['Numeric'],
    fields: [
      { id: 'column',   label: 'Base column',        type: 'column', required: true, acceptsGroups: ['Numeric'] },
      { id: 'exponent', label: 'Exponent',           type: 'columnOrLiteral', required: true,
        acceptsGroups: ['Numeric'],
        helperText: 'Column reference (Numeric) or numeric literal (e.g. 2, 0.5).' },
      { id: 'output',   label: 'Output column name', type: 'text',   default: '{col}_pow' },
    ] },
  // Phase 4 — `on_error` enables lenient mode for math-domain
  // failures (SQRT of negative, LN/LOG of zero/negative). With
  // 'Set to NULL' the compiler wraps the call in a CASE-WHEN guard
  // and emits a `runtimeFallbacks` entry so the preview badge can
  // count rows that triggered it.
  { name: 'Square root', acceptsGroups: ['Numeric'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true, acceptsGroups: ['Numeric'] },
      { id: 'on_error', label: 'On invalid input', type: 'enum', default: 'Abort',
        options: ['Abort', 'Set to NULL'],
        helperText: 'SQRT of a negative number throws. Lenient mode returns NULL instead.' },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_sqrt' },
    ] },
  { name: 'Exponential', acceptsGroups: ['Numeric'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true, acceptsGroups: ['Numeric'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_exp',
        helperText: 'Computes e^x using EXP(col).' },
    ] },
  { name: 'Ceil', acceptsGroups: ['Numeric'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true, acceptsGroups: ['Numeric'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_ceil' },
    ] },
  { name: 'Floor', acceptsGroups: ['Numeric'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true, acceptsGroups: ['Numeric'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_floor' },
    ] },
  { name: 'Negate', acceptsGroups: ['Numeric'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true, acceptsGroups: ['Numeric'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_neg' },
    ] },

  // ── Q.Numeric Phase B — logarithms ────────────────────────────────
  // Phase 4 — `on_error` for LN/LOG which throw on x ≤ 0.
  { name: 'Logarithm', acceptsGroups: ['Numeric'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true, acceptsGroups: ['Numeric'] },
      { id: 'on_error', label: 'On invalid input', type: 'enum', default: 'Abort',
        options: ['Abort', 'Set to NULL'],
        helperText: 'LN of zero or negative throws. Lenient mode returns NULL instead.' },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_ln',
        helperText: 'Natural logarithm (base e). Use "Logarithm with base" for log10/log2.' },
    ] },
  { name: 'Logarithm with base', acceptsGroups: ['Numeric'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true, acceptsGroups: ['Numeric'] },
      { id: 'base',   label: 'Base',               type: 'number', default: 10, required: true,
        helperText: '10 for log10, 2 for log2, etc.' },
      { id: 'on_error', label: 'On invalid input', type: 'enum', default: 'Abort',
        options: ['Abort', 'Set to NULL'],
        helperText: 'LOG of zero or negative throws. Lenient mode returns NULL instead.' },
      { id: 'output', label: 'Output column name', type: 'text',   default: '{col}_log' },
    ] },

  // ── Q.Numeric Phase C — positive modulo ───────────────────────────
  { name: 'Positive modulo', acceptsGroups: ['Numeric'],
    fields: [
      { id: 'column',  label: 'Column',             type: 'column', required: true, acceptsGroups: ['Numeric'] },
      { id: 'divisor', label: 'Divisor',            type: 'number', required: true,
        helperText: 'Result is always non-negative: ((col % d) + d) % d' },
      { id: 'output',  label: 'Output column name', type: 'text', default: '{col}_pmod' },
    ] },

  // ── Q.Numeric Phase D — unit conversions ──────────────────────────
  { name: 'Convert between distance units', acceptsGroups: ['Numeric'],
    fields: [
      { id: 'column', label: 'Column', type: 'column', required: true, acceptsGroups: ['Numeric'] },
      { id: 'from',   label: 'From',   type: 'enum',   required: true,
        options: ['Meters', 'Kilometers', 'Centimeters', 'Millimeters', 'Miles', 'Feet', 'Inches', 'Yards'] },
      { id: 'to',     label: 'To',     type: 'enum',   required: true,
        options: ['Meters', 'Kilometers', 'Centimeters', 'Millimeters', 'Miles', 'Feet', 'Inches', 'Yards'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_converted' },
    ] },
  { name: 'Convert between weight units', acceptsGroups: ['Numeric'],
    fields: [
      { id: 'column', label: 'Column', type: 'column', required: true, acceptsGroups: ['Numeric'] },
      { id: 'from',   label: 'From',   type: 'enum',   required: true,
        options: ['Grams', 'Kilograms', 'Milligrams', 'Pounds', 'Ounces', 'Metric tons'] },
      { id: 'to',     label: 'To',     type: 'enum',   required: true,
        options: ['Grams', 'Kilograms', 'Milligrams', 'Pounds', 'Ounces', 'Metric tons'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_converted' },
    ] },

  // ────────────────────────────────────────────────── Boolean
  { name: 'And', acceptsGroups: ['Boolean'],
    fields: [
      { id: 'columns', label: 'Columns',             type: 'columns', required: true, acceptsGroups: ['Boolean'] },
      { id: 'output',  label: 'Output column name',  type: 'text', required: true },
    ] },
  { name: 'Or', acceptsGroups: ['Boolean'],
    fields: [
      { id: 'columns', label: 'Columns',             type: 'columns', required: true, acceptsGroups: ['Boolean'] },
      { id: 'output',  label: 'Output column name',  type: 'text', required: true },
    ] },
  { name: 'Not', acceptsGroups: ['Boolean'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true, acceptsGroups: ['Boolean'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_not' },
    ] },
  // Phase 6 — `right` migrated from freeform `text` to the typed
  // `columnOrLiteral` FieldType. The persisted shape is
  // `{ kind, value, literalType? }`; the compiler emits a clean
  // ident or typed literal cast instead of splicing raw SQL.
  // Pre-Phase-6 raw-string persistence is recovered by
  // `parseColumnOrLiteral` (see transformSpecs.ts).
  { name: 'Equals', popular: true,
    fields: [
      { id: 'left',   label: 'Left',                type: 'column', required: true },
      { id: 'right',  label: 'Right',               type: 'columnOrLiteral', required: true,
        helperText: 'Column reference or typed literal value.' },
      { id: 'output', label: 'Output column name',  type: 'text', required: true },
    ] },
  { name: 'Greater than',
    fields: [
      { id: 'left',   label: 'Left',               type: 'column', required: true },
      { id: 'right',  label: 'Right',              type: 'columnOrLiteral', required: true,
        helperText: 'Column reference or typed literal value.' },
      { id: 'output', label: 'Output column name', type: 'text', required: true },
    ] },
  { name: 'Greater than or equals',
    fields: [
      { id: 'left',   label: 'Left',               type: 'column', required: true },
      { id: 'right',  label: 'Right',              type: 'columnOrLiteral', required: true,
        helperText: 'Column reference or typed literal value.' },
      { id: 'output', label: 'Output column name', type: 'text', required: true },
    ] },
  { name: 'Less than',
    fields: [
      { id: 'left',   label: 'Left',               type: 'column', required: true },
      { id: 'right',  label: 'Right',              type: 'columnOrLiteral', required: true,
        helperText: 'Column reference or typed literal value.' },
      { id: 'output', label: 'Output column name', type: 'text', required: true },
    ] },
  { name: 'Less than or equals',
    fields: [
      { id: 'left',   label: 'Left',               type: 'column', required: true },
      { id: 'right',  label: 'Right',              type: 'columnOrLiteral', required: true,
        helperText: 'Column reference or typed literal value.' },
      { id: 'output', label: 'Output column name', type: 'text', required: true },
    ] },
  // Q.Boolean Phase B — set / range scalars.
  { name: 'Is in',
    fields: [
      { id: 'column', label: 'Column',                       type: 'column', required: true },
      { id: 'values', label: 'Values (JSON array)',          type: 'expression', required: true,
        placeholder: '["ES", "FR", "DE"]',
        helperText: 'JSON array. Each value is compared as text against the column.' },
      { id: 'output', label: 'Output column name',           type: 'text', required: true },
    ] },
  { name: 'Least',
    fields: [
      { id: 'columns', label: 'Columns',             type: 'columns', required: true,
        helperText: 'Returns the smallest non-NULL value across these columns per row.' },
      { id: 'output',  label: 'Output column name',  type: 'text', required: true },
    ] },
  { name: 'Greatest',
    fields: [
      { id: 'columns', label: 'Columns',             type: 'columns', required: true,
        helperText: 'Returns the largest non-NULL value across these columns per row.' },
      { id: 'output',  label: 'Output column name',  type: 'text', required: true },
    ] },
  { name: 'Is null', popular: true,
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_is_null' },
    ] },
  { name: 'Is not null',
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_is_not_null' },
    ] },
  // Q.Boolean Phase E — "Not any" composition. Predicate that returns
  // TRUE iff none of the input booleans is TRUE. Cheaper to express
  // than chaining And+Not pairs.
  { name: 'Not any', acceptsGroups: ['Boolean'],
    fields: [
      { id: 'columns', label: 'Columns',             type: 'columns', required: true,
        acceptsGroups: ['Boolean'] },
      { id: 'output',  label: 'Output column name',  type: 'text', required: true },
    ] },

  // ────────────────────────────────────────────────── Date & Time
  { name: 'Date difference', acceptsGroups: ['Date & Time'], popular: true,
    fields: [
      { id: 'left',   label: 'Later date',          type: 'column', required: true, acceptsGroups: ['Date & Time'] },
      { id: 'right',  label: 'Earlier date',        type: 'column', required: true, acceptsGroups: ['Date & Time'] },
      { id: 'unit',   label: 'Unit',                type: 'enum', default: 'Days',
        options: ['Seconds','Minutes','Hours','Days','Weeks','Months','Years'] },
      { id: 'output', label: 'Output column name',  type: 'text', required: true },
    ] },
  { name: 'Date format', acceptsGroups: ['Date & Time'], popular: true,
    fields: [
      { id: 'column',  label: 'Column',             type: 'column', required: true, acceptsGroups: ['Date & Time'] },
      { id: 'pattern', label: 'Format pattern',     type: 'pattern', default: 'YYYY-MM-DD',
        required: true,
        presets: [
          { name: 'ISO (YYYY-MM-DD)',           value: 'YYYY-MM-DD' },
          { name: 'ISO with time',              value: 'YYYY-MM-DD HH24:MI:SS' },
          { name: 'US (MM/DD/YYYY)',            value: 'MM/DD/YYYY' },
          { name: 'EU (DD/MM/YYYY)',            value: 'DD/MM/YYYY' },
          { name: 'Long (Month DD, YYYY)',      value: 'FMMonth DD, YYYY' },
          { name: 'Time only (HH:MM:SS)',       value: 'HH24:MI:SS' },
        ],
        helperText: 'Postgres TO_CHAR tokens: YYYY MM DD HH24 MI SS · FM strips padding' },
      { id: 'output',  label: 'Output column name', type: 'text', default: '{col}_formatted' },
    ] },
  { name: 'Add value to date', acceptsGroups: ['Date & Time'],
    fields: [
      { id: 'column', label: 'Date column',         type: 'column', required: true, acceptsGroups: ['Date & Time'] },
      { id: 'amount', label: 'Amount',              type: 'number', required: true },
      { id: 'unit',   label: 'Unit',                type: 'enum', default: 'Days',
        options: ['Seconds','Minutes','Hours','Days','Weeks','Months','Years'] },
      { id: 'output', label: 'Output column name',  type: 'text', default: '{col}_shifted' },
    ] },
  { name: 'Truncate date', acceptsGroups: ['Date & Time'],
    fields: [
      { id: 'column', label: 'Column',              type: 'column', required: true, acceptsGroups: ['Date & Time'] },
      { id: 'unit',   label: 'Truncate to',         type: 'enum', default: 'Day',
        options: ['Second','Minute','Hour','Day','Week','Month','Year'] },
      { id: 'output', label: 'Output column name',  type: 'text', default: '{col}_truncated' },
    ] },
  { name: 'Extract year', acceptsGroups: ['Date & Time'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true, acceptsGroups: ['Date & Time'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_year' },
    ] },
  { name: 'Extract month', acceptsGroups: ['Date & Time'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true, acceptsGroups: ['Date & Time'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_month' },
    ] },

  // ── Q.Date Phase A — period boundaries ────────────────────────────
  { name: 'Last day of period', acceptsGroups: ['Date & Time'],
    fields: [
      { id: 'column', label: 'Date column',        type: 'column', required: true, acceptsGroups: ['Date & Time'] },
      { id: 'period', label: 'Period',             type: 'enum', default: 'Month',
        options: ['Week', 'Month', 'Quarter', 'Year'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_last_day' },
    ] },
  { name: 'Next day', acceptsGroups: ['Date & Time'],
    fields: [
      { id: 'column',  label: 'Date column',        type: 'column', required: true, acceptsGroups: ['Date & Time'] },
      { id: 'weekday', label: 'Weekday',            type: 'enum',  required: true,
        options: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
        helperText: 'Returns the date of the next occurrence of this weekday strictly AFTER the column value.' },
      { id: 'output',  label: 'Output column name', type: 'text', default: '{col}_next' },
    ] },

  // ── Q.Date Phase B — now / current ────────────────────────────────
  // No `column` field — these emit a constant value per row.
  { name: 'Current date',
    fields: [
      { id: 'output', label: 'Output column name', type: 'text', required: true,
        helperText: 'Adds CURRENT_DATE as a new column on every row.' },
    ] },
  { name: 'Current timestamp',
    fields: [
      { id: 'output', label: 'Output column name', type: 'text', required: true,
        helperText: 'Adds NOW() as a new column on every row.' },
    ] },

  // ── Q.Date Phase C — mirror of Add + generic part extract ─────────
  { name: 'Subtract value from date', acceptsGroups: ['Date & Time'],
    fields: [
      { id: 'column', label: 'Date column',        type: 'column', required: true, acceptsGroups: ['Date & Time'] },
      { id: 'amount', label: 'Amount',             type: 'number', required: true },
      { id: 'unit',   label: 'Unit',               type: 'enum', default: 'Days',
        options: ['Seconds','Minutes','Hours','Days','Weeks','Months','Years'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_shifted' },
    ] },
  { name: 'Extract date part', acceptsGroups: ['Date & Time'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true, acceptsGroups: ['Date & Time'] },
      { id: 'part',   label: 'Part',               type: 'enum',  required: true,
        options: [
          'Year', 'Month', 'Day', 'Hour', 'Minute', 'Second',
          'Day of week', 'Day of year', 'Quarter', 'Week',
          'ISO day of week', 'ISO year',
        ],
        helperText: 'EXTRACT(...) wrapper. Day of week: Sun=0..Sat=6. ISO day of week: Mon=1..Sun=7.' },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_{part}' },
    ] },

  // ── Q.Date Phase D — timezone ─────────────────────────────────────
  // Phase 2 — `from`/`to` switched from freeform `text` to `pattern`
  // backed by `COMMON_TIME_ZONES` presets. Curated list covers ~95%
  // of zones; the `pattern` field's Custom option preserves backward
  // compat for niche zones (Asia/Yangon, Pacific/Niue, …).
  { name: 'Change timestamp time zone', acceptsGroups: ['Date & Time'],
    fields: [
      { id: 'column', label: 'Timestamp column',   type: 'column', required: true, acceptsGroups: ['Date & Time'] },
      { id: 'from',   label: 'From time zone',     type: 'pattern', required: true, default: 'UTC',
        presets: COMMON_TIME_ZONES,
        placeholder: 'UTC',
        helperText: 'IANA time zone name. Pick a common zone or enter a custom one.' },
      { id: 'to',     label: 'To time zone',       type: 'pattern', required: true,
        presets: COMMON_TIME_ZONES,
        placeholder: 'America/New_York',
        helperText: 'IANA time zone name. Pick a common zone or enter a custom one.' },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_tz' },
    ] },

  // ── Q.Date Phase E — time unit conversion ─────────────────────────
  { name: 'Convert between time units', acceptsGroups: ['Numeric'],
    fields: [
      { id: 'column', label: 'Numeric duration column', type: 'column', required: true, acceptsGroups: ['Numeric'] },
      { id: 'from',   label: 'From',                    type: 'enum',   required: true,
        options: ['Milliseconds', 'Seconds', 'Minutes', 'Hours', 'Days', 'Weeks'] },
      { id: 'to',     label: 'To',                      type: 'enum',   required: true,
        options: ['Milliseconds', 'Seconds', 'Minutes', 'Hours', 'Days', 'Weeks'] },
      { id: 'output', label: 'Output column name',      type: 'text', default: '{col}_converted' },
    ] },

  // ────────────────────────────────────────────────── Geo
  { name: 'Distance between points', acceptsGroups: ['Geospatial'],
    fields: [
      { id: 'left',   label: 'Point A',             type: 'column', required: true, acceptsGroups: ['Geospatial'] },
      { id: 'right',  label: 'Point B',             type: 'column', required: true, acceptsGroups: ['Geospatial'] },
      { id: 'unit',   label: 'Unit',                type: 'enum', default: 'Meters',
        options: ['Meters','Kilometers','Miles'] },
      { id: 'output', label: 'Output column name',  type: 'text', required: true },
    ] },
  { name: 'Within polygon', acceptsGroups: ['Geospatial'],
    fields: [
      { id: 'point',   label: 'Point column',        type: 'column', required: true, acceptsGroups: ['Geospatial'] },
      { id: 'polygon', label: 'Polygon column',      type: 'column', required: true, acceptsGroups: ['Geospatial'] },
      { id: 'output',  label: 'Output column name',  type: 'text', default: 'within_polygon' },
    ] },
  { name: 'Geohash from point', acceptsGroups: ['Geospatial'],
    fields: [
      { id: 'point',     label: 'Point column',       type: 'column', required: true, acceptsGroups: ['Geospatial'] },
      { id: 'precision', label: 'Precision',          type: 'number', default: 6 },
      { id: 'output',    label: 'Output column name', type: 'text', default: '{col}_geohash' },
    ] },

  // ── Q.Geospatial Phase A — foundational creation + measurement ────
  { name: 'Create GeoPoint', acceptsGroups: ['Geospatial'],
    fields: [
      { id: 'lat',    label: 'Latitude column',    type: 'column', required: true, acceptsGroups: ['Numeric'] },
      { id: 'lng',    label: 'Longitude column',   type: 'column', required: true, acceptsGroups: ['Numeric'] },
      { id: 'output', label: 'Output column name', type: 'text', required: true,
        helperText: 'WGS 84 (SRID 4326) point built from the two numeric columns.' },
    ] },
  { name: 'Area', acceptsGroups: ['Geospatial'],
    fields: [
      { id: 'column', label: 'Geometry column',    type: 'column', required: true, acceptsGroups: ['Geospatial'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_area_m2',
        helperText: 'Area in square metres (geographic — accounts for Earth curvature).' },
    ] },
  { name: 'Perimeter', acceptsGroups: ['Geospatial'],
    fields: [
      { id: 'column', label: 'Geometry column',    type: 'column', required: true, acceptsGroups: ['Geospatial'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_perimeter_m',
        helperText: 'Perimeter in metres (geographic).' },
    ] },
  { name: 'Geometry centroid', acceptsGroups: ['Geospatial'],
    fields: [
      { id: 'column', label: 'Geometry column',    type: 'column', required: true, acceptsGroups: ['Geospatial'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_centroid' },
    ] },

  // ── Q.Geospatial Phase B — distance / direction ───────────────────
  { name: 'Calculate destination point', acceptsGroups: ['Geospatial'],
    fields: [
      { id: 'point',    label: 'Start point',        type: 'column', required: true, acceptsGroups: ['Geospatial'] },
      { id: 'bearing',  label: 'Bearing (degrees)',  type: 'number', required: true,
        helperText: '0 = North, 90 = East, 180 = South, 270 = West.' },
      { id: 'distance', label: 'Distance (metres)',  type: 'number', required: true },
      { id: 'output',   label: 'Output column name', type: 'text', required: true },
    ] },
  { name: 'Get bearing', acceptsGroups: ['Geospatial'],
    fields: [
      { id: 'left',   label: 'Start point',         type: 'column', required: true, acceptsGroups: ['Geospatial'] },
      { id: 'right',  label: 'End point',           type: 'column', required: true, acceptsGroups: ['Geospatial'] },
      { id: 'output', label: 'Output column name',  type: 'text', required: true,
        helperText: 'Bearing in degrees (0=N, 90=E, 180=S, 270=W).' },
    ] },
  { name: 'Geometry shortest distance', acceptsGroups: ['Geospatial'],
    fields: [
      { id: 'left',   label: 'Geometry A',          type: 'column', required: true, acceptsGroups: ['Geospatial'] },
      { id: 'right',  label: 'Geometry B',          type: 'column', required: true, acceptsGroups: ['Geospatial'] },
      { id: 'unit',   label: 'Unit',                type: 'enum', default: 'Meters',
        options: ['Meters','Kilometers','Miles'] },
      { id: 'output', label: 'Output column name',  type: 'text', required: true },
    ] },

  // ── Q.Geospatial Phase C — predicates + buffer ────────────────────
  { name: 'Geometry contains', acceptsGroups: ['Geospatial'],
    fields: [
      { id: 'left',   label: 'Container geometry', type: 'column', required: true, acceptsGroups: ['Geospatial'] },
      { id: 'right',  label: 'Inner geometry',     type: 'column', required: true, acceptsGroups: ['Geospatial'] },
      { id: 'output', label: 'Output column name', type: 'text', required: true,
        helperText: 'TRUE when Container fully contains Inner.' },
    ] },
  { name: 'Geometries have intersection', acceptsGroups: ['Geospatial'],
    fields: [
      { id: 'left',   label: 'Geometry A',          type: 'column', required: true, acceptsGroups: ['Geospatial'] },
      { id: 'right',  label: 'Geometry B',          type: 'column', required: true, acceptsGroups: ['Geospatial'] },
      { id: 'output', label: 'Output column name',  type: 'text', required: true,
        helperText: 'TRUE when the two geometries share any point.' },
    ] },
  { name: 'Geometry buffer', acceptsGroups: ['Geospatial'],
    fields: [
      { id: 'column', label: 'Geometry column',     type: 'column', required: true, acceptsGroups: ['Geospatial'] },
      { id: 'radius', label: 'Radius (metres)',     type: 'number', required: true },
      { id: 'output', label: 'Output column name',  type: 'text', default: '{col}_buffer',
        helperText: 'Returns the geometry expanded by the given radius (geographic — true distance on Earth).' },
    ] },

  // ── Q.Geospatial Phase D — combine + envelope ─────────────────────
  { name: 'Geometry union', acceptsGroups: ['Geospatial'],
    fields: [
      { id: 'left',   label: 'Geometry A',          type: 'column', required: true, acceptsGroups: ['Geospatial'] },
      { id: 'right',  label: 'Geometry B',          type: 'column', required: true, acceptsGroups: ['Geospatial'] },
      { id: 'output', label: 'Output column name',  type: 'text', required: true,
        helperText: 'A ∪ B — combined area.' },
    ] },
  { name: 'Geometry intersection', acceptsGroups: ['Geospatial'],
    fields: [
      { id: 'left',   label: 'Geometry A',          type: 'column', required: true, acceptsGroups: ['Geospatial'] },
      { id: 'right',  label: 'Geometry B',          type: 'column', required: true, acceptsGroups: ['Geospatial'] },
      { id: 'output', label: 'Output column name',  type: 'text', required: true,
        helperText: 'A ∩ B — overlapping area.' },
    ] },
  { name: 'Get geometry envelope', acceptsGroups: ['Geospatial'],
    fields: [
      { id: 'column', label: 'Geometry column',     type: 'column', required: true, acceptsGroups: ['Geospatial'] },
      { id: 'output', label: 'Output column name',  type: 'text', default: '{col}_envelope',
        helperText: 'Axis-aligned bounding box rectangle.' },
    ] },

  // ────────────────────────────────────────────────── Structured
  { name: 'Add or update map', acceptsGroups: ['Structured'],
    fields: [
      { id: 'column', label: 'Map column',          type: 'column', required: true, acceptsGroups: ['Structured'] },
      { id: 'key',    label: 'Key',                 type: 'text', required: true },
      { id: 'value',  label: 'Value',               type: 'text', required: true },
      { id: 'output', label: 'Output column name',  type: 'text', default: '{col}_updated' },
    ] },
  { name: 'Add or update struct field', acceptsGroups: ['Structured'],
    fields: [
      { id: 'column', label: 'Struct column',       type: 'column', required: true, acceptsGroups: ['Structured'] },
      { id: 'field',  label: 'Field name',          type: 'text', required: true },
      { id: 'value',  label: 'Value',               type: 'text', required: true },
      { id: 'output', label: 'Output column name',  type: 'text', default: '{col}_updated' },
    ] },
  { name: 'Array contains', acceptsGroups: ['Structured'],
    fields: [
      { id: 'column', label: 'Array column',        type: 'column', required: true, acceptsGroups: ['Structured'] },
      { id: 'value',  label: 'Value to find',       type: 'text', required: true },
      { id: 'output', label: 'Output column name',  type: 'text', default: '{col}_contains' },
    ] },
  // Q.Boolean Phase D — Structured-side predicates (live here because
  // they operate on JSONB columns, mirroring `Array contains`).
  { name: 'Array contains null', acceptsGroups: ['Structured'],
    fields: [
      { id: 'column', label: 'Array column',        type: 'column', required: true, acceptsGroups: ['Structured'] },
      { id: 'output', label: 'Output column name',  type: 'text', default: '{col}_has_null' },
    ] },
  // Phase 4 — `on_error` for the 9 JSONB array-shape transforms. The
  // safe-guard is `jsonb_typeof(col) = 'array'`; rows where the
  // column isn't a JSON array return NULL in lenient mode. Closes
  // the audit gap "JSONB array-shape assumption".
  { name: 'Array elements are distinct', acceptsGroups: ['Structured'],
    fields: [
      { id: 'column', label: 'Array column',        type: 'column', required: true, acceptsGroups: ['Structured'] },
      { id: 'on_error', label: 'On non-array input', type: 'enum', default: 'Abort',
        options: ['Abort', 'Set to NULL'],
        helperText: 'Lenient mode returns NULL for rows whose column value isn\'t a JSON array.' },
      { id: 'output', label: 'Output column name',  type: 'text', default: '{col}_distinct_elements' },
    ] },
  { name: 'Arrays have intersection', acceptsGroups: ['Structured'],
    fields: [
      { id: 'left',   label: 'Left array',          type: 'column', required: true, acceptsGroups: ['Structured'] },
      { id: 'right',  label: 'Right array',         type: 'column', required: true, acceptsGroups: ['Structured'] },
      { id: 'on_error', label: 'On non-array input', type: 'enum', default: 'Abort',
        options: ['Abort', 'Set to NULL'],
        helperText: 'Lenient mode returns NULL when either column isn\'t a JSON array.' },
      { id: 'output', label: 'Output column name',  type: 'text', required: true },
    ] },
  { name: 'Is empty struct', acceptsGroups: ['Structured'],
    fields: [
      { id: 'column', label: 'Struct column',       type: 'column', required: true, acceptsGroups: ['Structured'] },
      { id: 'output', label: 'Output column name',  type: 'text', default: '{col}_is_empty' },
    ] },
  { name: 'Array distinct', acceptsGroups: ['Structured'],
    fields: [
      { id: 'column', label: 'Array column',        type: 'column', required: true, acceptsGroups: ['Structured'] },
      { id: 'on_error', label: 'On non-array input', type: 'enum', default: 'Abort',
        options: ['Abort', 'Set to NULL'] },
      { id: 'output', label: 'Output column name',  type: 'text', default: '{col}_distinct' },
    ] },
  { name: 'Array filter', acceptsGroups: ['Structured'],
    fields: [
      { id: 'column',     label: 'Array column',         type: 'column', required: true,
        acceptsGroups: ['Structured'] },
      { id: 'expression', label: 'Filter expression',    type: 'expression', required: true,
        placeholder: 'e.g. x.price > 100',
        helperText: 'Reference the element as `x` (use x.field, x.a.b, x[0]). Allowed: AND / OR / NOT, parens, =, !=, <, >, <=, >=, IS [NOT] NULL, [NOT] IN (…), [NOT] LIKE \'…\'. Casts are inferred from the literal (number → numeric, true/false → boolean). Subqueries, function calls, and explicit ::casts are not allowed.' },
      { id: 'on_error', label: 'On non-array input', type: 'enum', default: 'Abort',
        options: ['Abort', 'Set to NULL'] },
      { id: 'output',     label: 'Output column name',   type: 'text', default: '{col}_filtered' },
    ] },
  { name: 'Array length', acceptsGroups: ['Structured'],
    fields: [
      { id: 'column', label: 'Array column',        type: 'column', required: true, acceptsGroups: ['Structured'] },
      { id: 'on_error', label: 'On non-array input', type: 'enum', default: 'Abort',
        options: ['Abort', 'Set to NULL'] },
      { id: 'output', label: 'Output column name',  type: 'text', default: '{col}_length' },
    ] },
  // Phase 2 — `acceptsArrayElement: 'Numeric'` declares that the
  // array's elements must be numeric. Phase 3 will use this in the
  // compiler to wrap the unnest in a runtime guard for non-numeric
  // elements (instead of the current opaque PG cast failure).
  // Phase 4 — `on_error` for the JSONB array-shape guard.
  { name: 'Array max', acceptsGroups: ['Structured'],
    fields: [
      { id: 'column', label: 'Array column',        type: 'column', required: true,
        acceptsGroups: ['Structured'], acceptsArrayElement: 'Numeric' },
      { id: 'on_error', label: 'On non-array input', type: 'enum', default: 'Abort',
        options: ['Abort', 'Set to NULL'] },
      { id: 'output', label: 'Output column name',  type: 'text', default: '{col}_max' },
    ] },
  { name: 'Array min', acceptsGroups: ['Structured'],
    fields: [
      { id: 'column', label: 'Array column',        type: 'column', required: true,
        acceptsGroups: ['Structured'], acceptsArrayElement: 'Numeric' },
      { id: 'on_error', label: 'On non-array input', type: 'enum', default: 'Abort',
        options: ['Abort', 'Set to NULL'] },
      { id: 'output', label: 'Output column name',  type: 'text', default: '{col}_min' },
    ] },
  { name: 'All array elements satisfy', acceptsGroups: ['Structured'],
    fields: [
      { id: 'column',     label: 'Array column',        type: 'column', required: true, acceptsGroups: ['Structured'] },
      { id: 'expression', label: 'Predicate',           type: 'expression', required: true,
        placeholder: 'e.g. x.qty > 0',
        helperText: 'Element ref: `x` (x.field, x.a.b, x[0]). Same grammar as Array filter. Returns TRUE for empty arrays (vacuous truth).' },
      { id: 'on_error', label: 'On non-array input', type: 'enum', default: 'Abort',
        options: ['Abort', 'Set to NULL'] },
      { id: 'output',     label: 'Output column name',  type: 'text', default: '{col}_all' },
    ] },
  { name: 'Any array element satisfies', acceptsGroups: ['Structured'],
    fields: [
      { id: 'column',     label: 'Array column',        type: 'column', required: true, acceptsGroups: ['Structured'] },
      { id: 'expression', label: 'Predicate',           type: 'expression', required: true,
        placeholder: 'e.g. x.status = \'active\'',
        helperText: 'Element ref: `x` (x.field, x.a.b, x[0]). Same grammar as Array filter. Returns FALSE for empty arrays.' },
      { id: 'on_error', label: 'On non-array input', type: 'enum', default: 'Abort',
        options: ['Abort', 'Set to NULL'] },
      { id: 'output',     label: 'Output column name',  type: 'text', default: '{col}_any' },
    ] },

  // ── Q.Structured Phase A — field extraction ───────────────────────
  { name: 'Get struct field', acceptsGroups: ['Structured'], popular: true,
    fields: [
      { id: 'column',  label: 'Struct column',       type: 'column', required: true, acceptsGroups: ['Structured'] },
      { id: 'field',   label: 'Field path',          type: 'text',   required: true,
        placeholder: 'address.city',
        helperText: 'Dot-notation path. Numeric segments are array indices: items.0.price' },
      { id: 'as_type', label: 'Return as',           type: 'enum',   default: 'Text',
        options: ['Text', 'JSON'],
        helperText: 'Text returns a String; JSON preserves the subtree as Object for downstream chains.' },
      { id: 'output',  label: 'Output column name',  type: 'text', default: '{col}_{field}' },
    ] },
  { name: 'Extract many struct fields', acceptsGroups: ['Structured'],
    fields: [
      { id: 'column',  label: 'Struct column',         type: 'column', required: true, acceptsGroups: ['Structured'] },
      { id: 'fields',  label: 'Fields (JSON array)',   type: 'expression', required: true,
        placeholder: '["name", "address.city", "items.0.price"]',
        helperText: 'JSON array of field paths. Each becomes a new sibling column.' },
      { id: 'prefix',  label: 'Output name prefix',   type: 'text',
        helperText: 'Prepended to each output column. Empty = use the path with dots → underscores.' },
      { id: 'as_type', label: 'Return as',            type: 'enum',   default: 'Text',
        options: ['Text', 'JSON'] },
    ] },

  // ── Q.Structured Phase B — construction + rename ──────────────────
  { name: 'Create struct column',
    fields: [
      { id: 'mappings', label: 'Field mappings (JSON object)', type: 'expression', required: true,
        placeholder: '{"name":"customer_name","city":"address_city"}',
        helperText: 'JSON object — keys become struct field names, values are source column names.' },
      { id: 'output',   label: 'Output column name', type: 'text', required: true },
    ] },
  { name: 'Rename struct field', acceptsGroups: ['Structured'],
    fields: [
      { id: 'column',   label: 'Struct column',     type: 'column', required: true, acceptsGroups: ['Structured'] },
      { id: 'old_name', label: 'Old field name',    type: 'text',   required: true },
      { id: 'new_name', label: 'New field name',    type: 'text',   required: true },
      { id: 'output',   label: 'Output column name', type: 'text', default: '{col}_renamed',
        helperText: 'Missing keys are passed through unchanged (no error).' },
    ] },

  // ── Q.Structured Phase C — flatten (schema-changing) ──────────────
  { name: 'Flatten struct', acceptsGroups: ['Structured'],
    fields: [
      { id: 'column',  label: 'Struct column',         type: 'column', required: true, acceptsGroups: ['Structured'] },
      { id: 'fields',  label: 'Fields (JSON array)',   type: 'expression', required: true,
        placeholder: '["name", "email", "address.city"]',
        helperText: 'JSON array of paths. The struct column is REPLACED by these N flattened columns.' },
      { id: 'prefix',  label: 'Output name prefix',   type: 'text',
        helperText: 'Empty = use the path with dots → underscores. Useful when fields collide with existing columns.' },
      { id: 'as_type', label: 'Return as',            type: 'enum',   default: 'Text',
        options: ['Text', 'JSON'] },
    ] },

  // ────────────────────────────────────────────────── Binary
  { name: 'Binary length', acceptsGroups: ['Binary'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true, acceptsGroups: ['Binary'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_length' },
    ] },
  { name: 'Encode base64', acceptsGroups: ['Binary'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true, acceptsGroups: ['Binary'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_b64' },
    ] },
  // Phase 4 — `on_error` for codecs that throw on malformed input
  // (Decode base64 / hex with invalid chars, Decode base64 to string
  // with invalid UTF-8). Lenient mode pre-validates the syntax via
  // regex and emits NULL for rows that wouldn't decode cleanly.
  { name: 'Decode base64', acceptsGroups: ['Binary'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true, acceptsGroups: ['Binary'] },
      { id: 'on_error', label: 'On invalid input', type: 'enum', default: 'Abort',
        options: ['Abort', 'Set to NULL'],
        helperText: 'Lenient mode pre-validates the base64 alphabet (A-Z, a-z, 0-9, +/=) and returns NULL for malformed rows.' },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_decoded' },
    ] },
  { name: 'Decode base64 to string', acceptsGroups: ['Binary', 'String'],
    fields: [
      { id: 'column',   label: 'Column',             type: 'column', required: true,
        acceptsGroups: ['Binary', 'String'] },
      { id: 'encoding', label: 'Text encoding',      type: 'enum', default: 'UTF8',
        options: ['UTF8', 'LATIN1', 'WIN1252'] },
      { id: 'on_error', label: 'On invalid input', type: 'enum', default: 'Abort',
        options: ['Abort', 'Set to NULL'],
        helperText: 'Pre-validates base64 syntax in lenient mode. UTF-8 byte-sequence errors are not pre-validated (rare; Postgres surfaces them at runtime).' },
      { id: 'output',   label: 'Output column name', type: 'text', default: '{col}_decoded_text' },
    ] },

  // ── Q.Binary Phase A — bit shifts ─────────────────────────────────
  // Postgres `<<` / `>>` only operate on integer family (smallint /
  // integer / bigint). Phase 2 — `acceptsTypes` enforces this in
  // both the picker and compile-time `assertColumnType` check. Float
  // / Double / Decimal are rejected up front instead of failing at
  // SQL runtime with an opaque "operator does not exist" error.
  { name: 'Bit shift left', acceptsGroups: ['Numeric'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true,
        acceptsGroups: ['Numeric'], acceptsTypes: ['Short', 'Integer', 'Long'] },
      { id: 'bits',   label: 'Bits to shift',      type: 'number', required: true, default: 1,
        helperText: 'Shifts left by N bit positions. Multiplies by 2^N for unsigned ints.' },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_shl' },
    ] },
  { name: 'Bit shift right', acceptsGroups: ['Numeric'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true,
        acceptsGroups: ['Numeric'], acceptsTypes: ['Short', 'Integer', 'Long'] },
      { id: 'bits',   label: 'Bits to shift',      type: 'number', required: true, default: 1,
        helperText: 'Shifts right by N bit positions. Divides by 2^N (floor) for unsigned ints.' },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_shr' },
    ] },

  // ── Q.Binary Phase B — hex codecs ─────────────────────────────────
  // Encode hex accepts Binary or String (text gets cast to bytea so the
  // hex represents the UTF-8 byte view). Decode hex parses a hex string
  // back to bytes.
  { name: 'Encode hex', acceptsGroups: ['Binary', 'String'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true,
        acceptsGroups: ['Binary', 'String'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_hex' },
    ] },
  { name: 'Decode hex', acceptsGroups: ['String'],
    fields: [
      { id: 'column', label: 'Hex column',         type: 'column', required: true, acceptsGroups: ['String'] },
      { id: 'on_error', label: 'On invalid input', type: 'enum', default: 'Abort',
        options: ['Abort', 'Set to NULL'],
        helperText: 'Lenient mode validates the hex alphabet (0-9, a-f, A-F) and returns NULL for malformed rows.' },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_decoded' },
    ] },

  // ── Q.Binary Phase C — Skip bytes ─────────────────────────────────
  { name: 'Skip bytes', acceptsGroups: ['Binary'],
    fields: [
      { id: 'column', label: 'Binary column',      type: 'column', required: true, acceptsGroups: ['Binary'] },
      { id: 'n',      label: 'Bytes to skip',      type: 'number', required: true, default: 0,
        helperText: 'Drops the first N bytes. Useful for stripping fixed-size headers / magic bytes.' },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_stripped' },
    ] },

  // ────────────────────────────────────────────────── Identity
  { name: 'Validate email format', acceptsGroups: ['Identity'],
    fields: [
      { id: 'column', label: 'Email column',        type: 'column', required: true, acceptsGroups: ['Identity'] },
      { id: 'output', label: 'Output column name',  type: 'text', default: '{col}_is_valid' },
    ] },
  { name: 'Extract domain from URL', acceptsGroups: ['Identity'],
    fields: [
      { id: 'column', label: 'URL column',          type: 'column', required: true, acceptsGroups: ['Identity'] },
      { id: 'output', label: 'Output column name',  type: 'text', default: '{col}_domain' },
    ] },
  { name: 'URL decode', acceptsGroups: ['Identity', 'String'],
    fields: [
      { id: 'column', label: 'URL-encoded column',  type: 'column', required: true,
        acceptsGroups: ['Identity', 'String'] },
      { id: 'on_error', label: 'On invalid input', type: 'enum', default: 'Abort',
        options: ['Abort', 'Set to NULL'],
        helperText: 'Lenient mode rejects rows with malformed percent-escapes (%ZZ, %A) and returns NULL.' },
      { id: 'output', label: 'Output column name',  type: 'text', default: '{col}_decoded' },
    ] },
  // Phase 2 — `format` field removed. It declared E.164/National/
  // International options but the compiler ignored the value entirely
  // (UI lie). Behavior is unchanged: strip non-digits, keep `+`.
  // Locale-aware formatting requires `pg_libphonenumber` and is
  // deferred to a future phase.
  { name: 'Format phone number', acceptsGroups: ['Identity'],
    fields: [
      { id: 'column', label: 'Phone column',        type: 'column', required: true, acceptsGroups: ['Identity'] },
      { id: 'output', label: 'Output column name',  type: 'text', default: '{col}_formatted',
        helperText: 'Strips non-digit characters (keeps the leading +). For E.164 / National / International formats, install pg_libphonenumber.' },
    ] },
  { name: 'Generate UUID v4', acceptsGroups: ['Identity'],
    fields: [
      { id: 'output', label: 'Output column name', type: 'text', required: true },
    ] },
  // ── Q.Identity Phase A — predicate validators ─────────────────────
  { name: 'Is valid URL', acceptsGroups: ['Identity', 'String'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true,
        acceptsGroups: ['Identity', 'String'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_is_valid_url',
        helperText: 'Matches http/https/ftp URLs.' },
    ] },
  { name: 'Is valid phone', acceptsGroups: ['Identity', 'String'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true,
        acceptsGroups: ['Identity', 'String'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_is_valid_phone',
        helperText: 'Permissive: accepts common formats like (555) 123-4567 or +1 555-1234.' },
    ] },

  // ── Q.Identity Phase B — multi-part extracts ──────────────────────
  { name: 'Extract URL parts', acceptsGroups: ['Identity', 'String'],
    fields: [
      { id: 'column', label: 'URL column',         type: 'column', required: true,
        acceptsGroups: ['Identity', 'String'] },
      { id: 'parts',  label: 'Parts (JSON array)', type: 'expression', required: true,
        placeholder: '["protocol", "host", "path", "query"]',
        helperText: 'Allowed: protocol, host, port, path, query, fragment.' },
      { id: 'prefix', label: 'Output name prefix', type: 'text',
        helperText: 'Prepended to each output column. Empty = use the part name. Recommended on collisions.' },
    ] },
  { name: 'Extract email parts', acceptsGroups: ['Identity', 'String'],
    fields: [
      { id: 'column', label: 'Email column',       type: 'column', required: true,
        acceptsGroups: ['Identity', 'String'] },
      { id: 'prefix', label: 'Output name prefix', type: 'text',
        helperText: 'Prepended to "local" and "domain". Empty = use bare names (recommended: set prefix to avoid collisions).' },
    ] },

  // ── Q.Cyber (folded into Identity) — IP validators + canonical form
  { name: 'Is valid IPv4', acceptsGroups: ['Identity', 'String'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true,
        acceptsGroups: ['Identity', 'String'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_is_valid_ipv4',
        helperText: 'TRUE when the value parses as an IPv4 address (PG "inet" family = 4).' },
    ] },
  { name: 'Is valid IPv6', acceptsGroups: ['Identity', 'String'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true,
        acceptsGroups: ['Identity', 'String'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_is_valid_ipv6',
        helperText: 'TRUE when the value parses as an IPv6 address (PG "inet" family = 6).' },
    ] },
  { name: 'IPv6 to canonical format', acceptsGroups: ['Identity', 'String'],
    fields: [
      { id: 'column', label: 'IPv6 column',        type: 'column', required: true,
        acceptsGroups: ['Identity', 'String'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_canonical',
        helperText: 'RFC 5952 canonical form (lowercase, leading zeros stripped, longest zero-run compressed). Invalid → NULL.' },
    ] },
  // Q.Boolean Phase E — UUID validation predicate. Lives in Identity
  // group alongside the other validators (mirrors `Validate email`).
  { name: 'Is valid uuid', acceptsGroups: ['Identity', 'String'],
    fields: [
      { id: 'column', label: 'Column',             type: 'column', required: true,
        acceptsGroups: ['Identity', 'String'] },
      { id: 'output', label: 'Output column name', type: 'text', default: '{col}_is_valid_uuid' },
    ] },

  // ────────────────────────────────────────────────── Series
  { name: 'Resample series', acceptsGroups: ['Series'],
    fields: [
      { id: 'time_column',  label: 'Time column',         type: 'column', required: true, acceptsGroups: ['Date & Time'] },
      { id: 'value_column', label: 'Value column',        type: 'column', required: true, acceptsGroups: ['Numeric'] },
      { id: 'frequency',    label: 'Frequency',           type: 'enum', default: 'Daily',
        options: ['Hourly','Daily','Weekly','Monthly','Quarterly','Yearly'] },
      { id: 'fn',           label: 'Aggregation',         type: 'enum', default: 'Avg',
        options: ['Sum','Avg','Min','Max','Count'] },
      { id: 'group_by',     label: 'Per-entity (optional)', type: 'columns',
        helperText: 'Columns to partition the resample by. Empty = aggregate all rows together.' },
      { id: 'output',       label: 'Output column name',  type: 'text', default: '{col}_resampled' },
    ] },
  { name: 'Rolling average', acceptsGroups: ['Series'],
    fields: [
      { id: 'column',       label: 'Column',              type: 'column', required: true, acceptsGroups: ['Numeric'] },
      { id: 'window',       label: 'Window size',         type: 'number', default: 7, required: true },
      { id: 'order_by',     label: 'Order by',            type: 'column', required: true },
      { id: 'partition_by', label: 'Per-entity (optional)', type: 'columns',
        helperText: 'Columns to partition the window by. Empty = single global window.' },
      { id: 'output',       label: 'Output column name',  type: 'text', default: '{col}_rolling_avg' },
    ] },
  // ── Q.Series Phase B — rolling family extension ───────────────────
  { name: 'Rolling sum', acceptsGroups: ['Series'],
    fields: [
      { id: 'column',       label: 'Column',              type: 'column', required: true, acceptsGroups: ['Numeric'] },
      { id: 'window',       label: 'Window size',         type: 'number', default: 7, required: true },
      { id: 'order_by',     label: 'Order by',            type: 'column', required: true },
      { id: 'partition_by', label: 'Per-entity (optional)', type: 'columns' },
      { id: 'output',       label: 'Output column name',  type: 'text', default: '{col}_rolling_sum' },
    ] },
  { name: 'Rolling min', acceptsGroups: ['Series'],
    fields: [
      { id: 'column',       label: 'Column',              type: 'column', required: true, acceptsGroups: ['Numeric'] },
      { id: 'window',       label: 'Window size',         type: 'number', default: 7, required: true },
      { id: 'order_by',     label: 'Order by',            type: 'column', required: true },
      { id: 'partition_by', label: 'Per-entity (optional)', type: 'columns' },
      { id: 'output',       label: 'Output column name',  type: 'text', default: '{col}_rolling_min' },
    ] },
  // ── Q.Series Phase C — cumulative + time-shift family ─────────────
  { name: 'Cumulative sum', acceptsGroups: ['Series'],
    fields: [
      { id: 'column',       label: 'Column',              type: 'column', required: true, acceptsGroups: ['Numeric'] },
      { id: 'order_by',     label: 'Order by',            type: 'column', required: true },
      { id: 'partition_by', label: 'Per-entity (optional)', type: 'columns',
        helperText: 'Empty = single running total. With cols = one running total per entity.' },
      { id: 'output',       label: 'Output column name',  type: 'text', default: '{col}_cum' },
    ] },
  { name: 'Time-shift delta', acceptsGroups: ['Series'],
    fields: [
      { id: 'column',       label: 'Column',              type: 'column', required: true, acceptsGroups: ['Numeric'] },
      { id: 'order_by',     label: 'Order by',            type: 'column', required: true },
      { id: 'periods',      label: 'Periods to shift back', type: 'number', default: 1, required: true,
        helperText: '1 = previous row, 7 = 7 rows back, etc. Result is col - col[t-N].' },
      { id: 'partition_by', label: 'Per-entity (optional)', type: 'columns' },
      { id: 'output',       label: 'Output column name',  type: 'text', default: '{col}_delta' },
    ] },
  { name: 'Percentage change', acceptsGroups: ['Series'],
    fields: [
      { id: 'column',       label: 'Column',              type: 'column', required: true, acceptsGroups: ['Numeric'] },
      { id: 'order_by',     label: 'Order by',            type: 'column', required: true },
      { id: 'periods',      label: 'Periods to shift back', type: 'number', default: 1, required: true,
        helperText: 'Returns a fraction (0.05 = 5%). Multiply ×100 to display as percent.' },
      { id: 'partition_by', label: 'Per-entity (optional)', type: 'columns' },
      { id: 'output',       label: 'Output column name',  type: 'text', default: '{col}_pct_change' },
    ] },
];

// ── Phase 5: capability tagging ──────────────────────────────────
// Post-construction tag of transforms that depend on optional PG
// extensions or modern PG features. Done declaratively in one place
// so the per-spec entries stay focused on their UI shape; the
// compileStack enforcement and the picker UI both honour these tags.

const POSTGIS_TRANSFORMS = new Set<string>([
  'Distance between points', 'Within polygon', 'Geohash from point',
  'Create GeoPoint', 'Area', 'Perimeter', 'Geometry centroid',
  'Calculate destination point', 'Get bearing', 'Geometry shortest distance',
  'Geometry contains', 'Geometries have intersection', 'Geometry buffer',
  'Geometry union', 'Geometry intersection', 'Get geometry envelope',
]);
const PGCRYPTO_TRANSFORMS = new Set<string>([
  'Hash SHA-256', 'Hash MD5', 'Hash SHA-1',
]);
const PG14_TRANSFORMS = new Set<string>([
  'Is valid IPv4', 'Is valid IPv6', 'IPv6 to canonical format',
]);

for (const t of TRANSFORMS) {
  if (t.requiresCapability) continue;
  if (POSTGIS_TRANSFORMS.has(t.name))       t.requiresCapability = 'postgis';
  else if (PGCRYPTO_TRANSFORMS.has(t.name)) t.requiresCapability = 'pgcrypto';
  else if (PG14_TRANSFORMS.has(t.name))     t.requiresCapability = 'pg14';
}

// ── Helpers ──────────────────────────────────────────────────────

const _byName = new Map<string, TransformSpec>();
for (const t of TRANSFORMS) _byName.set(t.name, t);

export function getTransformSpec(name: string): TransformSpec | undefined {
  return _byName.get(name);
}

/** Initial params for a fresh widget — honours `default` per field, or
 *  picks an empty value compatible with the field type. */
export function defaultParams(spec: TransformSpec): WidgetParams {
  const out: WidgetParams = {};
  for (const f of spec.fields) {
    if (f.default !== undefined) {
      out[f.id] = f.default;
      continue;
    }
    switch (f.type) {
      case 'columns':         out[f.id] = []; break;
      case 'aggregationList': out[f.id] = []; break;
      case 'text':
      case 'expression':
      case 'pattern':         out[f.id] = ''; break;
      case 'number':
      case 'column':
      case 'enum':            out[f.id] = null; break;
      case 'columnOrLiteral':
        // Phase 6 — fresh widgets start in literal mode with an
        // empty value; the user can flip to column mode in the UI.
        out[f.id] = { kind: 'literal', value: '' } satisfies ColumnOrLiteralValue;
        break;
    }
  }
  return out;
}

/** Lightweight column shape — just enough to evaluate compatibility.
 *  Avoids a circular import on `SchemaColumn` from sqlCompiler. */
export interface ColumnLike {
  name: string;
  type: string;
}

/** Phase C.5 — verify a single column reference is compatible with the
 *  field's `acceptsGroups`. Returns null when compatible, an empty
 *  schema, or no constraint declared. */
function checkColumnCompat(
  field: FieldSpec,
  colName: string,
  columns?: ColumnLike[],
): string | null {
  if (!columns || !field.acceptsGroups || field.acceptsGroups.length === 0) return null;
  const col = columns.find((c) => c.name === colName);
  if (!col) return null;
  const grp = getColumnGroup(col.type);
  // Unknown column types (no entry in BASE_TYPES) we can't classify —
  // silently allow rather than false-flagging an opaque type.
  if (!grp) return null;
  if (field.acceptsGroups.includes(grp)) return null;
  return (
    `Column "${col.name}" is ${grp} — incompatible. ` +
    `Accepts: ${field.acceptsGroups.join(', ')}.`
  );
}

/** Per-field error message — `null` when the field is valid. Drives
 *  the inline red borders + helper text in the widget UI.
 *
 *  When `columns` is supplied, the helper also runs the Phase C.5
 *  compatibility check: a `column`/`columns` field referencing a
 *  schema column whose base-type group isn't in `acceptsGroups` is
 *  flagged with a clear "incompatible" message. Picker filtering
 *  prevents it for fresh selections, but persisted state, schema
 *  drift, or AI-generated params can still produce mismatches. */
export function fieldError(
  field: FieldSpec,
  value: FieldValue,
  columns?: ColumnLike[],
): string | null {
  // 1. Required-presence check (Phase H.2)
  if (field.required) {
    switch (field.type) {
      case 'column':
        if (value == null || value === '') return 'Pick a column';
        break;
      case 'enum':
        if (value == null || value === '') return 'Choose an option';
        break;
      case 'columns':
        if (!Array.isArray(value) || value.length === 0) return 'Pick at least one column';
        break;
      case 'text':
      case 'pattern':
        if (typeof value !== 'string' || value.trim() === '') return 'Required';
        break;
      case 'expression':
        if (typeof value !== 'string' || value.trim() === '') return 'Expression is required';
        break;
      case 'number':
        if (value === null || value === undefined || (typeof value === 'string' && value === '')) {
          return 'Enter a number';
        }
        break;
      case 'aggregationList':
        if (!Array.isArray(value) || value.length === 0) {
          return 'Add at least one aggregation';
        }
        break;
      case 'columnOrLiteral': {
        // Phase 6 — value can be the new ColumnOrLiteralValue shape
        // OR a legacy raw string. `parseColumnOrLiteral` normalises
        // both — we just check the resulting `value` is non-empty.
        const ref = parseColumnOrLiteral(value);
        if (!ref.value || ref.value.trim() === '') {
          return ref.kind === 'column' ? 'Pick a column' : 'Required';
        }
        break;
      }
    }
  }

  // 2. Type compatibility check (Phase C.5) — only when we have the
  // schema. Optional `columns` argument keeps the helper backward
  // compatible with callers that haven't been updated.
  if (field.type === 'column' && typeof value === 'string' && value) {
    const compatErr = checkColumnCompat(field, value, columns);
    if (compatErr) return compatErr;
  }
  if (field.type === 'columns' && Array.isArray(value)) {
    for (const name of value as string[]) {
      const compatErr = checkColumnCompat(field, name, columns);
      if (compatErr) return compatErr;
    }
  }

  // Phase 6 — when the value is a column reference, run the same
  // acceptsGroups check the `column` FieldType uses.
  if (field.type === 'columnOrLiteral') {
    const ref = parseColumnOrLiteral(value);
    if (ref.kind === 'column' && ref.value) {
      const compatErr = checkColumnCompat(field, ref.value, columns);
      if (compatErr) return compatErr;
    }
  }

  // 3. Per-item validation for aggregationList (Q.Aggregate)
  if (field.type === 'aggregationList' && Array.isArray(value) && value.length > 0) {
    const items = value as AggregationItem[];
    const seenAliases = new Set<string>();
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const label = `Aggregation #${i + 1}`;
      if (!it || typeof it !== 'object') return `${label}: invalid entry`;
      if (!it.fn || !AGGREGATION_FUNCTIONS.includes(it.fn as AggregationFn)) {
        return `${label}: choose a function`;
      }
      const alias = (it.alias ?? '').trim();
      if (!alias) return `${label}: alias is required`;
      if (seenAliases.has(alias)) return `${label}: alias "${alias}" is duplicated`;
      seenAliases.add(alias);

      if (it.fn === 'Percentile') {
        if (!it.column) return `${label}: pick a column`;
        const p = typeof it.percentile === 'number' ? it.percentile : NaN;
        if (!Number.isFinite(p) || p < 0 || p > 100) {
          return `${label}: percentile must be between 0 and 100`;
        }
      } else {
        // 'Custom expression' was removed from AGGREGATION_FUNCTIONS for
        // security (see header note on AggregationItem) so the earlier
        // `includes(AGGREGATION_FUNCTIONS)` guard already rejects it
        // here. Remaining functions all require a column.
        if (!it.column) return `${label}: pick a column`;
      }

      // Compat check: column must be in acceptsGroups when supplied.
      if (columns && it.column) {
        const compatErr = checkColumnCompat(field, it.column, columns);
        if (compatErr) return `${label}: ${compatErr}`;
      }
    }
  }

  return null;
}

/** Apply gate — true iff every required field has a non-empty value
 *  AND every column reference is compatible with `acceptsGroups`. */
export function isParamsValid(
  spec: TransformSpec,
  params: WidgetParams,
  columns?: ColumnLike[],
): boolean {
  for (const f of spec.fields) {
    if (fieldError(f, params[f.id] ?? null, columns) !== null) return false;
  }
  return true;
}

/** Map of `fieldId → error message` for invalid required fields and
 *  type-incompatible column references. Used by the widget UI to
 *  render per-field feedback. */
export function getFieldErrors(
  spec: TransformSpec,
  params: WidgetParams,
  columns?: ColumnLike[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of spec.fields) {
    const err = fieldError(f, params[f.id] ?? null, columns);
    if (err) out[f.id] = err;
  }
  return out;
}

/** Resolve a raw column type to its canonical `BASE_TYPES.group`. Used
 *  by column pickers to filter options when the field has
 *  `acceptsGroups`. Falls back via `normalizeDbType` for raw DB types
 *  ('varchar', 'int8', etc.). */
export function getColumnGroup(rawType: string): TypeGroup | null {
  const direct = getBaseType(rawType);
  if (direct) return direct.group as TypeGroup;
  const canonical = normalizeDbType(rawType);
  const entry = getBaseType(canonical);
  return entry ? (entry.group as TypeGroup) : null;
}

// ── Q.Aggregate — legacy params migration ────────────────────────

/** Apply `{col}` / `{fn}` placeholders. Mirrors `applyOutputPattern`
 *  in `compilers/_helpers` but lives here to avoid an import cycle
 *  (compilers depend on this module, not the other way). */
function applyOutputPatternLite(pattern: string, col: string, fn: string): string {
  return pattern.replace(/\{col\}/g, col).replace(/\{fn\}/g, fn.toLowerCase());
}

/** Normalize widget params to the new `aggregations` list shape.
 *  Accepts:
 *    1. Already-new shape: `{ aggregations: AggregationItem[], group_by? }`
 *    2. Legacy single Aggregate: `{ fn, column, output, group_by? }`
 *    3. Legacy multi: `{ fn, columns, output, group_by? }`
 *  Returns `[]` when nothing recognizable is present (caller decides
 *  whether that's a hard error). */
export function coerceAggregations(params: WidgetParams): AggregationItem[] {
  const list = params.aggregations;
  if (Array.isArray(list) && list.length > 0 && typeof list[0] === 'object') {
    return list as AggregationItem[];
  }

  const fn = typeof params.fn === 'string' ? params.fn : '';
  if (!fn) return [];
  const pattern = typeof params.output === 'string' && params.output
    ? params.output
    : '{col}_{fn}';

  if (typeof params.column === 'string' && params.column) {
    const col = params.column;
    return [{
      id: 'legacy_0',
      fn,
      column: col,
      alias: applyOutputPatternLite(pattern, col, fn),
    }];
  }

  if (Array.isArray(params.columns) && params.columns.length > 0) {
    return (params.columns as string[]).map((col, i) => ({
      id: `legacy_${i}`,
      fn,
      column: col,
      alias: applyOutputPatternLite(pattern, col, fn),
    }));
  }

  return [];
}

// Re-export for catalog consumers that don't care about the BASE_TYPES
// import path.
export { BASE_TYPES };
