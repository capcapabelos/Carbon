// lib/pipelines/dataExpectations.ts
// ═══════════════════════════════════════════════════════════════════
// Data expectations — output-dataset build-time checks
// ═══════════════════════════════════════════════════════════════════
//
// Expectations are assertions on an output dataset that run when the
// pipeline builds it. A failed expectation fails the build, so bad data
// never reaches downstream consumers. Catalog mirrors the Foundry set
// (the most-used subset); each type carries its own parameters, so the
// model is a discriminated union. Single source of truth for both the
// popover editor and the future deploy-time evaluator.

import type { ConditionValue } from './conditionValue';
import { getExpression } from './expressions/catalog';

export type ExpectationType =
  | 'primary_key'
  | 'row_level'
  | 'row_count'
  | 'value_is_one_of'
  | 'value_is_not_null'
  | 'floats_and_doubles_are_not_nan';

// What happens when an expectation isn't met during a build.
export type ExpectationErrorBehavior = 'fail' | 'warn';

export const ERROR_BEHAVIORS: { value: ExpectationErrorBehavior; label: string; description: string }[] = [
  { value: 'fail', label: 'Fail', description: "Fail the entire build when an expectation isn't met" },
  { value: 'warn', label: 'Warn', description: "Warn when an expectation isn't met and continue the build" },
];

// Every expectation carries an id, a fail/warn behavior, and its
// type-specific params. `id` is stable for React keys + draft diffing.
type ExpectationBase = { id: string; errorBehavior: ExpectationErrorBehavior };

// Discriminated union — each variant only adds the params its type needs.
export type DataExpectation =
  | (ExpectationBase & { type: 'primary_key';       columns: string[] })
  | (ExpectationBase & { type: 'row_level';         condition: ConditionValue })
  | (ExpectationBase & { type: 'row_count';         min: number | null; max: number | null })
  | (ExpectationBase & { type: 'value_is_one_of';   column: string; values: string[] })
  | (ExpectationBase & { type: 'value_is_not_null'; columns: string[] })
  | (ExpectationBase & { type: 'floats_and_doubles_are_not_nan'; columns: string[] });

export interface ExpectationCatalogEntry {
  value: ExpectationType;
  label: string;
  description: string;
  // Retired from the "Add data expectation" menu but kept in the
  // catalog so already-saved expectations of this type still resolve
  // their label/description and render in the editor.
  hidden?: boolean;
}

// The active catalog — every entry surfaces in the "Add data
// expectation" menu, in catalog order. Descriptions lifted from
// Foundry's own copy so the two products read the same.
export const EXPECTATION_CATALOG: ExpectationCatalogEntry[] = [
  { value: 'primary_key',       label: 'Primary key',       description: 'Verifies the given columns constitute a primary key — unique together and all non-null.' },
  { value: 'row_level',         label: 'Row-level',         description: 'Takes a column expression returning a boolean and runs that condition against every row of the dataset.' },
  { value: 'row_count',         label: 'Row count',         description: 'Verifies the row count is within a certain range.' },
  { value: 'value_is_one_of',   label: 'Value is one of',   description: 'Asserts the value of the provided column is one of the provided values for every row.', hidden: true },
  { value: 'value_is_not_null', label: 'Value is not null', description: 'Asserts the value of the provided column is not null for any row in the dataset.' },
  { value: 'floats_and_doubles_are_not_nan', label: 'Floats and Doubles are not NaN', description: 'Verifies the specified float or double columns do not contain NaN values. Objects with NaN values will fail to index.' },
];

const _byType = new Map(EXPECTATION_CATALOG.map((e) => [e.value, e]));

export function expectationEntry(type: ExpectationType): ExpectationCatalogEntry | undefined {
  return _byType.get(type);
}

export function expectationLabel(type: ExpectationType): string {
  return _byType.get(type)?.label ?? type;
}

export function newExpectationId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `exp_${Math.random().toString(36).slice(2)}`;
}

/** Build a fresh expectation of `type`, seeding sensible defaults.
 *  Column-scoped types seed the first upstream column; row_count seeds
 *  a `>= 0` floor (Foundry's default — the user raises it). */
export function makeExpectation(type: ExpectationType, columns: string[]): DataExpectation {
  const base = { id: newExpectationId(), errorBehavior: 'fail' as const };
  const first = columns[0] ?? '';
  switch (type) {
    case 'primary_key':       return { ...base, type, columns: [] };
    case 'row_level':         return { ...base, type, condition: null };
    case 'row_count':         return { ...base, type, min: 0, max: null };
    case 'value_is_one_of':   return { ...base, type, column: first, values: [] };
    case 'value_is_not_null': return { ...base, type, columns: [] };
    case 'floats_and_doubles_are_not_nan': return { ...base, type, columns: [] };
  }
}

/** A single expectation is committable when its required params are
 *  filled (and, for row_count, the range is coherent). */
export function expectationValid(e: DataExpectation): boolean {
  switch (e.type) {
    case 'primary_key':       return e.columns.length > 0;
    case 'row_level':         return conditionComplete(e.condition);
    case 'row_count':         return (e.min != null || e.max != null)
      && (e.min == null || e.max == null || e.min <= e.max);
    case 'value_is_one_of':   return e.column.length > 0 && e.values.length > 0;
    case 'value_is_not_null': return e.columns.length > 0;
    case 'floats_and_doubles_are_not_nan': return e.columns.length > 0;
  }
}

export function expectationsValid(list: DataExpectation[]): boolean {
  return list.every(expectationValid);
}

/** A row-level condition is committable once a source is picked and
 *  minimally filled: a column chosen, a literal typed, or — for an
 *  expression — every REQUIRED param recursively filled (so the red
 *  "incomplete" indicator clears only when the whole tree is ready). */
function conditionComplete(c: ConditionValue): boolean {
  if (!c) return false;
  if (c.kind === 'value')  return c.value.trim().length > 0;
  if (c.kind === 'column') return c.columnName.length > 0;
  // expression
  const def = getExpression(c.expressionId);
  if (!def) return c.expressionId.length > 0;
  return def.params.every((p) => {
    if (!p.required) return true;
    const arg = c.args[p.name];
    if (p.kind === 'enum')     return typeof arg === 'string' && arg.length > 0;
    if (p.kind === 'boolean')  return true; // toggle always has a value
    if (p.kind === 'branches') return true; // branches editor pending
    // value param
    if (p.variadic) {
      const arr = Array.isArray(arg) ? (arg as ConditionValue[]) : [];
      return arr.length > 0 && arr.every(conditionComplete);
    }
    return conditionComplete((arg as ConditionValue) ?? null);
  });
}

function summarizeCondition(c: ConditionValue): string {
  if (!c) return '';
  if (c.kind === 'value')      return c.value;
  if (c.kind === 'column')     return c.columnName;
  if (c.kind === 'expression') return c.expressionId;
  return '';
}

/** Human summary — row subtitle + the section-row label when exactly
 *  one expectation is configured. */
export function summarizeExpectation(e: DataExpectation): string {
  switch (e.type) {
    case 'primary_key':       return e.columns.length ? `Primary key · ${e.columns.join(', ')}` : 'Primary key';
    case 'row_level': {
      const s = summarizeCondition(e.condition);
      return s ? `Row-level · ${s}` : 'Row-level';
    }
    case 'row_count':         return `Row count · ${e.min ?? '−∞'}–${e.max ?? '∞'}`;
    case 'value_is_one_of':   return e.column ? `Value is one of · ${e.column}` : 'Value is one of';
    case 'value_is_not_null': return e.columns.length ? `Value is not null · ${e.columns.join(', ')}` : 'Value is not null';
    case 'floats_and_doubles_are_not_nan': return e.columns.length ? `Floats and Doubles are not NaN · ${e.columns.join(', ')}` : 'Floats and Doubles are not NaN';
  }
}

/** Order-sensitive, id-insensitive signature used to detect whether a
 *  draft differs from what's persisted (id varies per session). */
export function serializeExpectations(list: DataExpectation[]): string {
  return JSON.stringify(list.map((e) => ({ ...e, id: undefined })));
}
