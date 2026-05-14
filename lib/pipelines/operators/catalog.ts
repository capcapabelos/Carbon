// lib/pipelines/operators/catalog.ts
// ═══════════════════════════════════════════════════════════════════
// Operator catalog — 9 declarative comparators aligned with Foundry.
// Operators stay tiny and orthogonal; transformations (contains,
// starts_with, regex, …) live in the expressions catalog and are
// composed via the left-hand expression slot.
//
// Labels are compatGroup-aware: `gt` reads "after" for datetimes and
// "greater than" for numerics. The picker filters by the left-hand's
// inferred compatGroup so users only see operators applicable to the
// type they're comparing.
// ═══════════════════════════════════════════════════════════════════

export type OperatorCardinality =
  | 'unary'      // no right-hand input — is_null / is_not_null
  | 'single'     // one right-hand value — eq / neq / gt / gte / lt / lte
  | 'variadic';  // list of right-hand values — one_of

export type LeftCompatGroup =
  | 'string'
  | 'numeric'
  | 'decimal'
  | 'boolean'
  | 'date'
  | 'timestamp'
  | 'array'
  | 'json'
  | 'binary'
  | 'geo';

export interface OperatorDef {
  id: string;
  // Adaptive label table. `universal` (if set) is used regardless of
  // group — for ops that read the same in all contexts. Otherwise a
  // per-group label is required; missing entries mean "not applicable
  // to that type" and the operator is filtered out of the picker.
  labels: {
    universal?: string;
  } & Partial<Record<LeftCompatGroup, string>>;
  // Inline glyph next to the label (UTF-8 chars for now — swap to BP
  // icons later if we want sharper rendering).
  glyph: string;
  cardinality: OperatorCardinality;
}

// ── Catalog ────────────────────────────────────────────────────────

export const OPERATORS: OperatorDef[] = [
  // ── Null checks (universal, unary) ───────────────────────────────
  { id: 'is_null',     labels: { universal: 'is null' },         glyph: '∅', cardinality: 'unary'  },
  { id: 'is_not_null', labels: { universal: 'is not null' },     glyph: '⊕', cardinality: 'unary'  },

  // ── Equality (universal, single) ─────────────────────────────────
  { id: 'eq',          labels: { universal: 'is equal to' },     glyph: '=', cardinality: 'single' },
  { id: 'neq',         labels: { universal: 'is not equal to' }, glyph: '≠', cardinality: 'single' },

  // ── Set membership (universal, variadic) ─────────────────────────
  { id: 'one_of',      labels: { universal: 'is one of' },       glyph: '∈', cardinality: 'variadic' },

  // ── Comparison (date/timestamp + numeric + decimal, single) ──────
  // Labels swap based on the left's compatGroup: dates read
  // "after/before"; numbers read "greater than/less than". Decimal
  // shares the same comparator semantics as numeric. Date and
  // Timestamp share the temporal labels.
  { id: 'gt',  labels: { date: 'after',         timestamp: 'after',         numeric: 'greater than',          decimal: 'greater than' },          glyph: '>', cardinality: 'single' },
  { id: 'gte', labels: { date: 'on or after',   timestamp: 'on or after',   numeric: 'greater than or equal', decimal: 'greater than or equal' }, glyph: '≥', cardinality: 'single' },
  { id: 'lt',  labels: { date: 'before',        timestamp: 'before',        numeric: 'less than',             decimal: 'less than' },             glyph: '<', cardinality: 'single' },
  { id: 'lte', labels: { date: 'on or before',  timestamp: 'on or before',  numeric: 'less than or equal',    decimal: 'less than or equal' },    glyph: '≤', cardinality: 'single' },
];

// ── Lookup helpers ────────────────────────────────────────────────

const _byId = new Map<string, OperatorDef>();
for (const op of OPERATORS) _byId.set(op.id, op);

export function getOperator(id: string): OperatorDef | undefined {
  return _byId.get(id);
}

/** Resolve the display label for an operator given the left-hand's
 *  compat group. Returns the universal label if defined, otherwise
 *  the group-specific label, otherwise null (meaning the operator
 *  is not applicable to that type). */
export function operatorLabelFor(op: OperatorDef, group: LeftCompatGroup | null): string | null {
  if (op.labels.universal) return op.labels.universal;
  if (group && op.labels[group]) return op.labels[group]!;
  return null;
}

/** Operators applicable to a given left-hand compat group. When the
 *  group is null/unknown (no left committed yet), only universal
 *  operators are returned — anything type-specific stays hidden until
 *  the user picks a left so the picker can never lie about
 *  applicability. */
export function operatorsForGroup(group: LeftCompatGroup | null): OperatorDef[] {
  return OPERATORS.filter((op) => operatorLabelFor(op, group) !== null);
}

/** Reshape the right-hand value when the operator cardinality changes,
 *  preserving as much user intent as possible:
 *    unary    → keep prev as-is (irrelevant but non-destructive)
 *    single   → first item if prev was a list, else prev unchanged
 *    variadic → wrap prev in a list (or filter null elements if
 *               already a list) so the user starts with their previous
 *               value as the first chip. */
export function reshapeRight(
  prev: any,
  nextCardinality: OperatorCardinality,
): any {
  const asList = Array.isArray(prev) ? prev : [prev];
  switch (nextCardinality) {
    case 'unary':
      return prev;
    case 'single':
      return asList[0] ?? null;
    case 'variadic':
      return asList.filter((v) => v !== null);
  }
}
