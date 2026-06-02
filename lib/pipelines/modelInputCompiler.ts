// lib/pipelines/modelInputCompiler.ts
// ═══════════════════════════════════════════════════════════════════
// Compile a model node's inputMappings into a SELECT projection that
// yields the model's signature-named, signature-typed input columns
// over the upstream __source__ CTE. Recycles the transforms SQL
// compiler (compileConditionValue) for every operand — column / value /
// expression / cast — so there is NO JS instance-building.
//
// Before emitting SQL it validates, in order: required-input coverage,
// column existence (the gap compileConditionValue does not cover — it
// emits a bare identifier for any column name), and type compatibility
// (reusing validateMapping, the same verdict the editor shows). A bad
// mapping therefore surfaces as a clean config problem, not an opaque
// PG error at predict time.
// ═══════════════════════════════════════════════════════════════════

import { compileConditionValue, type CompileCtx } from './compilers/split';
import { SQL_CAST, JSONB_BASE_TYPES } from './sourceCte';
import { validateMapping } from './mappingValidation';
import { signatureTypeToBaseType } from '@/lib/ml/registry/signature-types';
import type { ConditionValue, ExpressionArg, CaseBranch } from './conditionValue';

export interface SchemaColumn {
  name: string;
  type: string;
  nullable: boolean;
}

export interface ModelSignatureInput {
  name: string;
  type: string;
  optional?: boolean;
  nullable?: boolean;
}

export interface ModelInputProblem {
  inputName: string | null;
  code: 'MISSING_REQUIRED' | 'COLUMN_NOT_FOUND' | 'TYPE_MISMATCH' | 'COMPILE_ERROR';
  message: string;
}

export interface CompiledModelInput {
  name: string;
  baseType: string;
  /** `<expr>::<sqlType> AS "<inputName>"` */
  sql: string;
}

export interface ModelInputProjection {
  /** SELECT-list fragment joining every compiled input. */
  projectionSql: string;
  compiledInputs: CompiledModelInput[];
  problems: ModelInputProblem[];
}

function isRequired(f: ModelSignatureInput): boolean {
  return !(f.optional ?? f.nullable ?? false);
}

function isMapped(v: ConditionValue | undefined): boolean {
  if (!v) return false;
  switch (v.kind) {
    case 'value':      return v.value.trim() !== '';
    case 'column':     return !!v.columnName;
    case 'expression': return !!v.expressionId;
    default:           return false;
  }
}

function collectColumnRefs(v: ConditionValue, acc: string[]): void {
  if (!v) return;
  if (v.kind === 'column') { acc.push(v.columnName); return; }
  if (v.kind !== 'expression') return;
  for (const a of Object.values(v.args)) collectFromArg(a, acc);
}

function collectFromArg(arg: ExpressionArg | undefined, acc: string[]): void {
  if (arg === null || arg === undefined || typeof arg === 'string') return;
  if (Array.isArray(arg)) {
    for (const item of arg) {
      if (item && typeof item === 'object' && 'when' in item) {
        const b = item as CaseBranch;
        collectColumnRefs(b.when, acc);
        collectColumnRefs(b.then, acc);
      } else {
        collectColumnRefs(item as ConditionValue, acc);
      }
    }
    return;
  }
  collectColumnRefs(arg as ConditionValue, acc);
}

function sqlAlias(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/** Compile inputMappings → a typed, signature-named projection over the
 *  upstream source CTE (`sourceRef`). Optional inputs left unmapped are
 *  skipped (the model receives no value for them). */
export function compileModelInputProjection(
  inputMappings: Record<string, ConditionValue>,
  signatureInputs: ModelSignatureInput[],
  upstreamSchema: SchemaColumn[],
  sourceRef = '__source__',
): ModelInputProjection {
  const problems: ModelInputProblem[] = [];
  const compiledInputs: CompiledModelInput[] = [];
  const columnNames = new Set(upstreamSchema.map((c) => c.name));
  const ctx: CompileCtx = { sourceRef, schema: upstreamSchema };

  for (const input of signatureInputs) {
    const mapping = inputMappings[input.name] ?? null;
    const baseType = signatureTypeToBaseType(input.type);

    if (!isMapped(mapping)) {
      if (isRequired(input)) {
        problems.push({
          inputName: input.name,
          code: 'MISSING_REQUIRED',
          message: `Required model input "${input.name}" is not mapped.`,
        });
      }
      continue;
    }

    const refs: string[] = [];
    collectColumnRefs(mapping, refs);
    const missing = refs.filter((c) => !columnNames.has(c));
    if (missing.length > 0) {
      problems.push({
        inputName: input.name,
        code: 'COLUMN_NOT_FOUND',
        message: `Model input "${input.name}" references column(s) not in the upstream dataset: ${missing.join(', ')}.`,
      });
      continue;
    }

    const typeProblem = validateMapping(mapping, baseType, upstreamSchema);
    if (typeProblem) {
      problems.push({ inputName: input.name, code: 'TYPE_MISMATCH', message: typeProblem.message });
      continue;
    }

    let fragment: string;
    try {
      fragment = compileConditionValue(mapping, ctx);
    } catch (err) {
      const message =
        err && typeof err === 'object' && 'message' in err
          ? String((err as { message: unknown }).message)
          : 'Failed to compile mapping.';
      problems.push({ inputName: input.name, code: 'COMPILE_ERROR', message: `Model input "${input.name}": ${message}` });
      continue;
    }

    const projected = JSONB_BASE_TYPES.has(baseType)
      ? fragment
      : `(${fragment})::${SQL_CAST[baseType] ?? 'text'}`;
    compiledInputs.push({ name: input.name, baseType, sql: `${projected} AS ${sqlAlias(input.name)}` });
  }

  return {
    projectionSql: compiledInputs.map((c) => c.sql).join(',\n  '),
    compiledInputs,
    problems,
  };
}
