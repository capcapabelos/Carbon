// lib/pipelines/conditionValueType.ts
// ═══════════════════════════════════════════════════════════════════
// Type inference + cast reconciliation for ConditionValue operands.
// Shared by every mapping surface that aligns an operand to a target
// base type (Split / Join operators, the model-inputs editor). Pure —
// no React — so the inference compiler can reuse the exact same logic.
//
//   • inferBaseTypeOfValue — the effective base type a ConditionValue
//     resolves to (literal's own type, column's normalized type, or an
//     expression's return type, resolving polymorphic ones like cast/
//     if/coalesce from their filled-in args).
//   • reconcileStaleCast(List) — when the target base type changes
//     after a column was auto-wrapped in cast(col → T), unwrap if the
//     column now matches the new target, else re-wrap to the new T.
// ═══════════════════════════════════════════════════════════════════

import { normalizeDbType } from '@/lib/types/base-types';
import { getExpression, type ExpressionDef } from '@/lib/pipelines/expressions/catalog';
import type { ConditionValue, ExpressionArg } from '@/lib/pipelines/conditionValue';

interface SchemaColumn {
  name: string;
  type: string;
  nullable: boolean;
}

/** The base type a ConditionValue resolves to, or null when it can't be
 *  determined statically (empty slot, column without a schema match). */
export function inferBaseTypeOfValue(
  value: ConditionValue,
  columns: SchemaColumn[],
): string | null {
  if (value === null) return null;
  switch (value.kind) {
    case 'value':
      return value.baseType;
    case 'column': {
      const col = columns.find((c) => c.name === value.columnName);
      return col ? normalizeDbType(col.type) : null;
    }
    case 'expression': {
      const def = getExpression(value.expressionId);
      if (!def) return null;
      const polymorphic = resolvePolymorphicReturnType(def, value.args, columns);
      if (polymorphic) return polymorphic;
      return returnTypeToBaseType(def.returnType);
    }
  }
}

/** Inspect a single value-arg to extract its base type. Recursive for
 *  nested expressions. Null when not statically determinable. */
export function inspectArgBaseType(
  arg: ExpressionArg | undefined,
  columns: SchemaColumn[],
): string | null {
  if (arg === null || arg === undefined) return null;
  if (typeof arg !== 'object' || Array.isArray(arg)) return null;
  const cv = arg as ConditionValue;
  if (cv === null) return null;
  switch (cv.kind) {
    case 'value':  return cv.baseType;
    case 'column': {
      const col = columns.find((c) => c.name === cv.columnName);
      return col ? normalizeDbType(col.type) : null;
    }
    case 'expression': {
      const def = getExpression(cv.expressionId);
      if (!def) return null;
      const polymorphic = resolvePolymorphicReturnType(def, cv.args, columns);
      if (polymorphic) return polymorphic;
      return returnTypeToBaseType(def.returnType);
    }
  }
}

/** Resolve the base type a polymorphic expression yields from its
 *  filled-in args (cast → target_type, if → then/else, coalesce/
 *  greatest/least → first resolvable value). Null otherwise. */
export function resolvePolymorphicReturnType(
  def: ExpressionDef,
  args: Record<string, ExpressionArg>,
  columns: SchemaColumn[],
): string | null {
  switch (def.id) {
    case 'cast': {
      const target = args.target_type;
      return typeof target === 'string' && target.length > 0 ? target : null;
    }
    case 'if': {
      return (
        inspectArgBaseType(args.then, columns) ??
        inspectArgBaseType(args.else, columns)
      );
    }
    case 'case': {
      return inspectArgBaseType(args.else, columns);
    }
    case 'coalesce':
    case 'greatest':
    case 'least': {
      const values = args.values;
      if (Array.isArray(values)) {
        for (const v of values) {
          const t = inspectArgBaseType(v as ExpressionArg, columns);
          if (t) return t;
        }
      }
      return null;
    }
  }
  return null;
}

/** Map a catalog returnType (compatGroup-shaped) to a representative
 *  base type. The fallback for non-polymorphic expressions. */
export function returnTypeToBaseType(rt: string): string {
  switch (rt) {
    case 'string':    return 'String';
    case 'numeric':   return 'Double';
    case 'boolean':   return 'Boolean';
    case 'datetime':  return 'Timestamp';
    case 'date':      return 'Date';
    case 'timestamp': return 'Timestamp';
    case 'array':     return 'Array';
    case 'json':      return 'Object';
    case 'binary':    return 'Binary';
    default:          return 'String';
  }
}

/** Reconcile a stale `cast` wrap whose `target_type` no longer matches
 *  the target base type. Unwraps when the inner column now matches the
 *  target directly; re-wraps to the new target otherwise. Returns the
 *  input by reference identity when nothing is stale. */
export function reconcileStaleCast(
  value: ConditionValue,
  targetBaseType: string,
  columns: SchemaColumn[],
): ConditionValue {
  if (!value || value.kind !== 'expression' || value.expressionId !== 'cast') return value;
  const target = value.args.target_type;
  if (typeof target !== 'string' || target === targetBaseType) return value;
  const innerArg = value.args.value;
  if (!innerArg || typeof innerArg !== 'object' || Array.isArray(innerArg)) return value;
  const inner = innerArg as ConditionValue;
  if (!inner || inner.kind !== 'column') return value;
  const col = columns.find((c) => c.name === inner.columnName);
  if (!col) return value;
  const colBaseType = normalizeDbType(col.type);
  if (colBaseType === targetBaseType) {
    return inner;
  }
  return {
    kind: 'expression',
    expressionId: 'cast',
    args: { value: inner, target_type: targetBaseType },
  };
}

/** reconcileStaleCast over a single value or a variadic list. Preserves
 *  reference identity when nothing changed (callers diff to decide
 *  whether to commit). */
export function reconcileStaleCastList(
  value: ConditionValue | ConditionValue[],
  targetBaseType: string,
  columns: SchemaColumn[],
): ConditionValue | ConditionValue[] {
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((v) => {
      const r = reconcileStaleCast(v, targetBaseType, columns);
      if (r !== v) changed = true;
      return r;
    });
    return changed ? next : value;
  }
  return reconcileStaleCast(value, targetBaseType, columns);
}
