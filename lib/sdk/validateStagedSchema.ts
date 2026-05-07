// lib/sdk/validateStagedSchema.ts
//
// Phase 4 of schema enforcement — pure helper that decides whether
// a strict-mode SDK commit may proceed.
//
// Inputs:
//   · `stagedRows`: a sample of the rows currently in
//                   dataset_row_staging for the txn (caller pulls
//                   first N).
//   · `declared`:   the dataset's current `datasets.schema` jsonb
//                   array (canonical types after Phase 1; we still
//                   normalise here as defense-in-depth in case some
//                   row escaped canonicalisation).
//
// Output: either {ok: true, inferred} or {ok: false, details} with
// the column-level breakdown of what didn't fit.
//
// Strict mode rules:
//   · Columns in staged but not in declared → extraColumns.
//   · Columns declared non-nullable but missing in staged → missingRequired.
//   · Columns in both with cross-compatGroup types → typeMismatches.
//
// Bootstrap: when declared is empty (first write to a fresh dataset),
// strict still seeds — we return ok with the inferred shape so the
// caller can persist it as v1 of the schema.

import { getCompatGroup, inferType, normalizeDbType } from '@/lib/types/base-types';
import type { SchemaMismatchDetails } from './types';

export interface InferredColumn {
  name: string;
  type: string; // canonical
  nullable: boolean;
}

export interface DeclaredColumn {
  name: string;
  type: string;
  nullable?: boolean;
  isPrimaryKey?: boolean;
  [k: string]: unknown;
}

/**
 * Build a list of inferred columns from a sample of staged rows.
 * Each row is a JSON object; the union of keys across rows defines
 * the column set; per-key inferType() returns canonical types.
 */
export function inferStagedColumns(
  stagedRows: Array<Record<string, unknown>>,
): InferredColumn[] {
  const valuesByName = new Map<string, unknown[]>();
  for (const row of stagedRows) {
    if (!row || typeof row !== 'object') continue;
    for (const key of Object.keys(row)) {
      if (!valuesByName.has(key)) valuesByName.set(key, []);
      valuesByName.get(key)!.push(row[key]);
    }
  }
  const out: InferredColumn[] = [];
  for (const [name, values] of valuesByName.entries()) {
    out.push({
      name,
      type: inferType(values),
      nullable: values.some((v) => v === null || v === undefined),
    });
  }
  return out;
}

export type StrictValidationResult =
  | { ok: true; inferred: InferredColumn[]; declaredWasEmpty: boolean }
  | { ok: false; inferred: InferredColumn[]; details: SchemaMismatchDetails };

/**
 * Run strict-mode validation. The caller decides whether to attach
 * the inferred shape on success (bootstrap path) or to leave the
 * declared schema untouched (steady-state path).
 */
export function validateStrict(
  stagedRows: Array<Record<string, unknown>>,
  declared: DeclaredColumn[] | null | undefined,
): StrictValidationResult {
  const inferred = inferStagedColumns(stagedRows);
  const declaredArr = Array.isArray(declared) ? declared : [];

  // Bootstrap: empty/null declared schema means "the first write
  // defines the contract". Subsequent commits will be strict against
  // the schema this commit seeds.
  if (declaredArr.length === 0) {
    return { ok: true, inferred, declaredWasEmpty: true };
  }

  // Defense-in-depth: normalize declared types in case some
  // historical row hasn't been canonicalised. (Phase 1's backfill
  // should have aligned them, but we don't trust it blindly.)
  const declaredCanonical = declaredArr
    .filter(
      (c): c is DeclaredColumn & { name: string } =>
        !!c && typeof (c as { name?: unknown }).name === 'string',
    )
    .map((c) => ({
      name: c.name,
      type: typeof c.type === 'string' ? normalizeDbType(c.type) : 'String',
      nullable: c.nullable !== false,
    }));

  const declaredByName = new Map(declaredCanonical.map((c) => [c.name, c]));
  const inferredByName = new Map(inferred.map((c) => [c.name, c]));

  const extraColumns: string[] = [];
  const typeMismatches: SchemaMismatchDetails['typeMismatches'] = [];
  const missingRequired: string[] = [];

  for (const inf of inferred) {
    const decl = declaredByName.get(inf.name);
    if (!decl) {
      extraColumns.push(inf.name);
      continue;
    }
    const declGroup = getCompatGroup(decl.type);
    const infGroup = getCompatGroup(inf.type);
    // Empty values infer 'String' as a default; if the declared
    // column is, say, Integer and every staged value was null, we
    // shouldn't flag a mismatch — we have no signal. Skip when ALL
    // values are null (nullable column, no data this round).
    const allNull = inf.nullable && stagedRowsAllNullForColumn(stagedRows, inf.name);
    if (allNull) continue;
    if (declGroup !== infGroup || declGroup === 'unknown') {
      typeMismatches.push({
        column: inf.name,
        declared: decl.type,
        received: inf.type,
      });
    }
  }

  for (const decl of declaredCanonical) {
    if (decl.nullable === false && !inferredByName.has(decl.name)) {
      missingRequired.push(decl.name);
    }
  }

  if (
    extraColumns.length === 0 &&
    typeMismatches.length === 0 &&
    missingRequired.length === 0
  ) {
    return { ok: true, inferred, declaredWasEmpty: false };
  }

  return {
    ok: false,
    inferred,
    details: { extraColumns, missingRequired, typeMismatches },
  };
}

function stagedRowsAllNullForColumn(
  rows: Array<Record<string, unknown>>,
  name: string,
): boolean {
  let saw = false;
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    if (!(name in row)) continue;
    saw = true;
    if (row[name] !== null && row[name] !== undefined) return false;
  }
  return saw;
}

/**
 * Format a SCHEMA_MISMATCH details payload as a one-line human
 * message suitable for the SDK error.
 */
export function summarizeMismatch(details: SchemaMismatchDetails): string {
  const parts: string[] = [];
  if (details.extraColumns.length > 0) {
    parts.push(`${details.extraColumns.length} extra column(s)`);
  }
  if (details.missingRequired.length > 0) {
    parts.push(`${details.missingRequired.length} missing required`);
  }
  if (details.typeMismatches.length > 0) {
    parts.push(`${details.typeMismatches.length} type mismatch(es)`);
  }
  return parts.length > 0
    ? `Staged rows mismatch declared schema: ${parts.join(', ')}.`
    : 'Staged rows mismatch declared schema.';
}
