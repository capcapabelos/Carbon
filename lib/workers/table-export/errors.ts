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
  | 'fk_referenced'           // can't clear the target: its rows are referenced by a FK
  | 'no_primary_key';         // Merge mode but the target has no primary key to match on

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
  const message = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  return { code: 'unknown', message, columns: [] };
}
