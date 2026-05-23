// lib/workers/pipelines/dataset-write-strategies/pk-validation.ts
// ═══════════════════════════════════════════════════════════════════
// Pre-flight validation for write modes that need primary keys
// (snapshot_replace, append_new). Runs in the materialiser BEFORE
// the strategy starts issuing SQL so the deploy task fails fast
// with a clear message rather than producing a malformed query or
// silently writing wrong rows.
//
// Phase B scope: name-level validation (does the user-picked PK
// column exist in the projected output schema after user edits?).
// Type / NULL-tolerance checks could land later if specific modes
// need them (e.g. "PK column is nullable → warn the user the
// behavior on NULL is undefined").
// ═══════════════════════════════════════════════════════════════════

import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';
import { WriteModeConfigError } from './errors';

/** Throws `WriteModeConfigError` when the user-picked primary key
 *  columns don't all exist in the projected output schema. Empty
 *  `pkColumns` is also an error since this function only runs for
 *  PK-requiring modes — the caller checks
 *  `writeModeRequiresPrimaryKeys` first.
 *
 *  Error `code` is machine-readable (`missing_primary_keys` /
 *  `pk_column_not_in_projection`) so the deploy panel can route the
 *  failure to the "go fix the Configure write mode panel" affordance
 *  instead of the generic worker-crash UI. */
export function validatePkColumns(
  pkColumns: string[],
  outputSchema: SchemaColumn[],
  outputName: string,
): SchemaColumn[] {
  if (pkColumns.length === 0) {
    throw new WriteModeConfigError(
      'missing_primary_keys',
      `Output "${outputName}": write mode requires at least one primary key column`,
    );
  }
  const byName = new Map(outputSchema.map((c) => [c.name, c] as const));
  const missing: string[] = [];
  const resolved: SchemaColumn[] = [];
  for (const pk of pkColumns) {
    const col = byName.get(pk);
    if (!col) missing.push(pk);
    else resolved.push(col);
  }
  if (missing.length > 0) {
    const list = missing.map((n) => `"${n}"`).join(', ');
    throw new WriteModeConfigError(
      'pk_column_not_in_projection',
      `Output "${outputName}": primary key column${missing.length === 1 ? '' : 's'} ${list} missing from projection — re-pick them in the Configure write mode panel`,
      missing,
    );
  }
  return resolved;
}
