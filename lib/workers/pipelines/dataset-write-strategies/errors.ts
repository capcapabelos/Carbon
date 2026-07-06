// lib/workers/pipelines/dataset-write-strategies/errors.ts
// ═══════════════════════════════════════════════════════════════════
// Dedicated error class for write-mode configuration problems caught
// by `validatePkColumns` (or any future pre-flight validator).
//
// Splitting these out of generic `Error` lets the deploy panel
// render them with the "fix your config" UI affordance instead of
// the catch-all worker-error treatment. The `code` field is the
// machine-readable discriminator; `message` stays human-readable
// for the panel's task-failure row.
//
// Worker error-handler should do:
//   try { ... }
//   catch (e) {
//     if (e instanceof WriteModeConfigError) {
//       // tag the deploy task with `kind: 'config'` so the UI knows
//       // to point the user back at the Configure write mode panel
//     } else {
//       // generic worker failure
//     }
//   }
// ═══════════════════════════════════════════════════════════════════

export type WriteModeConfigErrorCode =
  | 'missing_primary_keys'
  | 'pk_column_not_in_projection'
  /** Object_type only — append_new re-deploy detected a PK column
   *  swap vs. the previously-stored `object_types.primary_key_column`.
   *  Historical objects would be orphaned from the new identity, so
   *  the deploy fails fast and the user is asked to either revert
   *  the pick or switch to snapshot_replace. */
  | 'primary_key_column_changed'
  /** Dataset output — a NEW output dataset was deployed with no Warehouse
   *  location set ("Select location"). The build fails for that output
   *  instead of silently defaulting to main.default, so the user decides
   *  the catalog.schema the dataset lives under. */
  | 'missing_warehouse_location';

export class WriteModeConfigError extends Error {
  override readonly name = 'WriteModeConfigError';
  readonly code: WriteModeConfigErrorCode;
  /** Names of the columns the user picked that failed validation.
   *  Empty for the `missing_primary_keys` variant — there were no
   *  columns to validate in the first place. */
  readonly columns: string[];

  constructor(code: WriteModeConfigErrorCode, message: string, columns: string[] = []) {
    super(message);
    this.code = code;
    this.columns = columns;
    // Preserve stack trace in Node (V8). Skipping this in non-V8 envs
    // is fine — the message + code are still useful.
    if (typeof Error.captureStackTrace === 'function') {
      Error.captureStackTrace(this, WriteModeConfigError);
    }
  }
}
