// lib/workers/table-export/errors.ts
// Structured, machine-readable errors for the table-export engine. The code
// + affected columns are persisted on table_export_runs so the Build tab can
// render the Foundry-style error chips (type mismatch, missing columns, …).

export type TableExportErrorCode =
  | 'config_invalid'          // export config is incomplete / unusable
  | 'credential_missing'      // source credential not found / undecryptable
  | 'unsupported_destination' // destination service has no export writer yet
  | 'connection_failed'       // couldn't connect to the destination database
  | 'table_not_found'         // destination schema.table does not exist
  | 'column_name_mismatch'    // a mapped destination column doesn't exist (case-sensitive)
  | 'missing_columns'         // required destination columns are not mapped
  | 'type_mismatch'           // base type of source ≠ destination for a mapping
  | 'unsupported_type'        // a source base type can't be exported to a relational column
  | 'file_format'             // source dataset has no usable rows/schema
  | 'not_append'              // fail-if-not-append guard tripped (snapshot/update/delete)
  | 'fk_referenced'           // can't clear the target / a FK is violated
  | 'no_primary_key'          // Merge mode but the target has no primary key to match on
  | 'not_null_violation'      // a NOT NULL destination column received an empty value
  | 'unique_violation'        // a duplicate violates a unique constraint
  | 'value_too_long'          // a string value doesn't fit the destination column length
  | 'numeric_out_of_range';   // a number has more digits than the destination precision allows

export class TableExportError extends Error {
  override readonly name = 'TableExportError';
  readonly code: TableExportErrorCode;
  /** Columns the error is about (for the Build tab's column-highlight chips). */
  readonly columns: string[];

  constructor(code: TableExportErrorCode, message: string, columns: string[] = []) {
    super(message);
    this.code = code;
    this.columns = columns;
    if (typeof Error.captureStackTrace === 'function') {
      Error.captureStackTrace(this, TableExportError);
    }
  }
}

/** Narrow any thrown value to a structured export error shape. */
export function asTableExportError(err: unknown): { code: TableExportErrorCode | 'unknown'; message: string; columns: string[] } {
  if (err instanceof TableExportError) {
    return { code: err.code, message: err.message, columns: err.columns };
  }
  // Duck-type across module identity edge cases.
  if (err && typeof err === 'object' && (err as { name?: unknown }).name === 'TableExportError') {
    const e = err as { code?: TableExportErrorCode; message?: string; columns?: string[] };
    return { code: e.code ?? 'unknown', message: e.message ?? 'Export failed', columns: e.columns ?? [] };
  }
  // Map common Postgres write-path SQLSTATEs to actionable, structured errors.
  const pgMapped = mapPgWriteError(err);
  if (pgMapped) return pgMapped;
  const message = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  return { code: 'unknown', message, columns: [] };
}

// Postgres errors carry a SQLSTATE `code` plus `column`/`table`/`constraint`/
// `detail`. Translate the ones the export commonly trips into a clear "here's
// what to fix" message instead of the raw driver text.
function mapPgWriteError(err: unknown): { code: TableExportErrorCode; message: string; columns: string[] } | null {
  const pg = err as { code?: string; column?: string; table?: string; constraint?: string; detail?: string; message?: string };
  switch (pg?.code) {
    case '23502': { // not_null_violation
      const col = pg.column;
      const at = pg.table ? ` of "${pg.table}"` : '';
      return {
        code: 'not_null_violation',
        message: `Destination column "${col}"${at} is NOT NULL, but the export is sending an empty value. Map a source column to "${col}" (with no blank rows), or make the column nullable / give it a default in your database.`,
        columns: col ? [col] : [],
      };
    }
    case '23505': { // unique_violation
      const c = pg.constraint ? ` ("${pg.constraint}")` : '';
      const d = pg.detail ? ` — ${pg.detail}` : '';
      return {
        code: 'unique_violation',
        message: `A duplicate value violates a unique constraint${c} on the destination${d}. Use the "Merge" export mode to update existing rows instead of inserting duplicates.`,
        columns: [],
      };
    }
    case '23503': { // foreign_key_violation on insert/upsert
      const c = pg.constraint ? ` ("${pg.constraint}")` : '';
      const d = pg.detail ? ` — ${pg.detail}` : '';
      return {
        code: 'fk_referenced',
        message: `A value violates a foreign key${c} on the destination${d}. The referenced row must exist in the parent table before this one can be written.`,
        columns: [],
      };
    }
    case '22001': { // string_data_right_truncation
      const at = pg.table ? ` in "${pg.table}"` : '';
      // The per-cell diagnoser (diagnose.ts) usually localises this to a column,
      // row and value before we get here. As a fallback, lift the limit out of
      // the driver text ("…character varying(255)") so the message still carries
      // the actual number.
      const lim = /character (?:varying)?\s*\((\d+)\)/i.exec(pg.message || '')?.[1];
      const limClause = lim ? ` The column holds at most ${lim} characters.` : '';
      return {
        code: 'value_too_long',
        message: `A value is too long for a destination column${at}.${limClause} Widen the column type in your database, or trim the source data.`,
        columns: [],
      };
    }
    case '22003': { // numeric_value_out_of_range
      const at = pg.table ? ` in "${pg.table}"` : '';
      return {
        code: 'numeric_out_of_range',
        message: `A number is out of range for a destination column${at}. Increase the column's precision in your database, or scale the source value down.`,
        columns: [],
      };
    }
    default:
      return null;
  }
}
