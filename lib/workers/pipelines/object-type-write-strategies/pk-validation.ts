// lib/workers/pipelines/object-type-write-strategies/pk-validation.ts
// ═══════════════════════════════════════════════════════════════════
// Pre-flight PK validators for object_type materialise. Two checks:
//
//   1. `validateObjectTypePkColumns` — the user-picked PK column
//      (from `writeModePrimaryKeys[0]`) must exist in the projected
//      property schema. Reuses the dataset family's
//      `WriteModeConfigError` so the deploy panel can dispatch both
//      kinds of failures to the same "go fix the Configure write
//      mode panel" affordance.
//
//   2. `validatePkColumnUnchanged` — for `append_new` re-deploys
//      ONLY, the upstream column backing the PK must match the
//      previous deploy's `object_types.primary_key_column`. Changing
//      it mid-flight breaks the identity of every existing object
//      (their stored `primary_key` text was sourced from the OLD
//      column; the new dataset rows would be compared against the
//      NEW column, so collisions wouldn't be detected and the
//      "append only new" guarantee silently breaks). We block the
//      deploy rather than silently downgrading to snapshot_replace.
//      The user has two clean paths forward: revert the PK change,
//      or switch the mode to snapshot_replace (which accepts the
//      identity flip + merge semantics).
//
// Compared with the dataset PK validator: object_types are
// single-column by design (`object_types.primary_key_column` is a
// single TEXT field), so this validator accepts a single string
// rather than a `string[]`. The popover's `max: 1` constraint keeps
// the user's input shape compatible.
// ═══════════════════════════════════════════════════════════════════

import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';
import { WriteModeConfigError } from '../dataset-write-strategies/errors';

/** Resolve a user-picked PK column (output-side name) to its
 *  SchemaColumn from the projected property schema. Returns `null`
 *  when no PK was picked — the caller is expected to fall back to
 *  the heuristic (`detectPrimaryKeyIndex`) in that case.
 *
 *  Throws `WriteModeConfigError` only when the user picked a
 *  column AND that column isn't in the projection. Empty input is
 *  not an error here — it's a legitimate "use the heuristic" signal. */
export function validateObjectTypePkColumn(
  pkColumns: string[],
  propertySchema: SchemaColumn[],
  outputName: string,
): SchemaColumn | null {
  if (pkColumns.length === 0) return null;
  // Single-column PKs only — the UI enforces `max: 1`, but if a
  // multi-PK array sneaks in via a malformed spec we'd silently
  // ignore everything past index 0. Surfacing the limit as an
  // error is cheaper than debugging a "why is my second PK being
  // ignored" ticket later.
  if (pkColumns.length > 1) {
    throw new WriteModeConfigError(
      'pk_column_not_in_projection',
      `Output "${outputName}": object_type write modes support a single primary key column; received ${pkColumns.length}`,
      pkColumns.slice(1),
    );
  }
  const name = pkColumns[0]!;
  const col = propertySchema.find((c) => c.name === name);
  if (!col) {
    throw new WriteModeConfigError(
      'pk_column_not_in_projection',
      `Output "${outputName}": primary key column "${name}" missing from projection — re-pick it in the Configure write mode panel, or remove the override to let the heuristic pick`,
      [name],
    );
  }
  return col;
}

/** Block `append_new` re-deploys whose newly-resolved PK column
 *  differs from the one stored on the existing `object_types` row.
 *
 *  Both arguments are UPSTREAM column names — the materialiser maps
 *  the user-picked output-side name back to its upstream via
 *  `columnNames`-inverse before calling. A rename without an
 *  underlying column change (e.g. `id` → `customer_id` while still
 *  reading from the upstream `id` column) leaves both sides equal,
 *  so a pure rename does NOT trigger this error — only an actual
 *  switch of the backing column does. */
export function validatePkColumnUnchanged(
  newUpstreamPk: string,
  previousUpstreamPk: string | null,
  outputName: string,
): void {
  if (previousUpstreamPk == null) return; // First deploy — nothing to compare against.
  if (newUpstreamPk === previousUpstreamPk) return;
  throw new WriteModeConfigError(
    'primary_key_column_changed',
    `Output "${outputName}": append_new can't run because the primary key column changed from "${previousUpstreamPk}" to "${newUpstreamPk}" since the previous deploy — historical objects would be orphaned. Switch to Snapshot replace to accept the new identity, or revert the PK pick.`,
    [newUpstreamPk],
  );
}
