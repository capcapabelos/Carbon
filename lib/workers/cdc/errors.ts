// lib/workers/cdc/errors.ts
// Structured, machine-readable errors for the CDC streaming engine — the
// sibling of table-export's errors.ts. The code + message are persisted on
// cdc_sync_runs (and denormalised onto cdc_syncs.last_error) so the source's
// CDC syncs tab can surface what went wrong (a missing prerequisite on the
// source DB, a slot conflict, a connection failure, …).

export type CdcSyncErrorCode =
  | 'config_invalid'        // sync config is incomplete / unusable
  | 'credential_missing'    // source credential not found / undecryptable
  | 'unsupported_service'   // CDC engine only implements PostgreSQL so far
  | 'connection_failed'     // couldn't connect to the source database
  | 'prerequisite_failed'   // source not configured for logical replication (wal_level / grants)
  | 'slot_conflict'         // the replication slot is held by another consumer
  | 'slot_failed'           // couldn't create/read the replication slot
  | 'publication_failed'    // couldn't create/find the publication
  | 'table_not_found'       // captured table no longer exists on the source
  | 'snapshot_failed'       // initial snapshot SELECT failed
  | 'stream_failed';        // the WAL stream tail errored

export class CdcSyncError extends Error {
  override readonly name = 'CdcSyncError';
  readonly code: CdcSyncErrorCode;

  constructor(code: CdcSyncErrorCode, message: string) {
    super(message);
    this.code = code;
    if (typeof Error.captureStackTrace === 'function') {
      Error.captureStackTrace(this, CdcSyncError);
    }
  }
}

/** Narrow any thrown value to a structured CDC error shape. */
export function asCdcSyncError(err: unknown): { code: CdcSyncErrorCode | 'unknown'; message: string } {
  if (err instanceof CdcSyncError) {
    return { code: err.code, message: err.message };
  }
  // Duck-type across module-identity edge cases (tsx re-imports).
  if (err && typeof err === 'object' && (err as { name?: unknown }).name === 'CdcSyncError') {
    const e = err as { code?: CdcSyncErrorCode; message?: string };
    return { code: e.code ?? 'unknown', message: e.message ?? 'CDC sync failed' };
  }
  const pgMapped = mapPgSetupError(err);
  if (pgMapped) return pgMapped;
  const message = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  return { code: 'unknown', message };
}

// Postgres setup errors carry a SQLSTATE `code`. Translate the ones the slot /
// publication lifecycle commonly trips into an actionable, structured error
// (the source DBA usually has to fix these — wal_level, grants).
function mapPgSetupError(err: unknown): { code: CdcSyncErrorCode; message: string } | null {
  const pg = err as { code?: string; message?: string };
  switch (pg?.code) {
    case '42501': // insufficient_privilege
      return {
        code: 'prerequisite_failed',
        message: 'The connection user lacks the privileges for logical replication. Grant REPLICATION on the database and SELECT on the table (and CREATE if you use auto-create publication).',
      };
    case '55000': // object_not_in_prerequisite_state — typically wal_level
      return {
        code: 'prerequisite_failed',
        message: 'The source database is not configured for logical replication. Set wal_level = logical (and max_replication_slots / max_wal_senders ≥ 1 per sync) and restart Postgres.',
      };
    case '53400': // configuration_limit_exceeded — max_replication_slots
      return {
        code: 'slot_failed',
        message: 'The source database has no free replication slots. Raise max_replication_slots, or drop unused slots, then try again.',
      };
    case '42P01': // undefined_table
      return { code: 'table_not_found', message: 'The captured table no longer exists on the source database.' };
    case '42710': // duplicate_object (publication/slot already exists)
      return { code: 'publication_failed', message: 'A publication or slot with that name already exists on the source database.' };
    case '08001': case '08006': case '08000': case 'ECONNREFUSED': // connection class
      return { code: 'connection_failed', message: 'Could not connect to the source database.' };
    default:
      return null;
  }
}
