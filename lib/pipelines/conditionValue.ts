// lib/pipelines/conditionValue.ts
// ═══════════════════════════════════════════════════════════════════
// Data model for condition operands — the discriminated union shared
// by every "column / value / expression" slot in the pipeline editor
// (Split's left & right, Filter's predicates, any future operator
// builder). Lives in lib/ so server-side compilers / validators can
// reason about the shape without taking a dependency on the UI layer.
//
// The shape is JSON-stable: every variant serialises losslessly to
// `transform_paths.widget_snapshot` and round-trips through
// JSON.parse/JSON.stringify without information loss. The recursive
// expression kind enables arbitrarily-nested literals (a `coalesce`
// arg can be another `cast`, whose arg is a column, etc.).
// ═══════════════════════════════════════════════════════════════════

export type ConditionValue =
  | { kind: 'value';      baseType: string; value: string }
  | { kind: 'column';     columnName: string }
  | { kind: 'expression'; expressionId: string; args: Record<string, ExpressionArg> }
  | null;

/** Per-param argument shape inside `{ kind: 'expression' }.args`. The
 *  kind is implicit — the catalog's `ExpressionParam` declares which
 *  shape each param expects, so consumers cast as needed. */
export type ExpressionArg =
  | ConditionValue       // 'value' single param
  | ConditionValue[]     // 'value' variadic param
  | string               // 'enum' param (chosen option value)
  | boolean              // 'boolean' param (toggle, e.g. "Ignore case")
  | CaseBranch[];        // 'branches' param (case only)

export interface CaseBranch {
  when: ConditionValue;
  then: ConditionValue;
}
