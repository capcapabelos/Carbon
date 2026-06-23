// lib/workers/table-export/modes.ts
// Decomposes the six Foundry export modes into the two orthogonal knobs the
// engine acts on — read mode (snapshot vs delta) and truncation policy — plus
// the fail-if-not-append guard. This mirrors the UI's EXPORT_MODES catalog.

export type ExportMode =
  | 'mirror'
  | 'full_no_truncate'
  | 'full_truncate'
  | 'incremental'
  | 'incremental_truncate'
  | 'incremental_fail_if_not_append'
  | 'merge';

export type ReadMode = 'snapshot' | 'incremental';
export type Truncation = 'never' | 'always' | 'on_snapshot';
// 'insert' = plain INSERT (the historical write path). 'upsert' = INSERT … ON
// CONFLICT (primary key) DO UPDATE — never deletes, so it's FK-safe.
export type WriteMode = 'insert' | 'upsert';

export interface ModeSemantics {
  readMode: ReadMode;
  truncation: Truncation;
  failIfNotAppend: boolean;
  writeMode: WriteMode;
}

export const MODE_SEMANTICS: Record<ExportMode, ModeSemantics> = {
  // Efficiently mirror: incremental writes, truncate only when the dataset is
  // snapshotted → the external table always matches the current view.
  mirror:                          { readMode: 'incremental', truncation: 'on_snapshot', failIfNotAppend: false, writeMode: 'insert' },
  // Full dataset without truncation: snapshot read, append (duplicates expected).
  full_no_truncate:                { readMode: 'snapshot',    truncation: 'never',       failIfNotAppend: false, writeMode: 'insert' },
  // Full dataset with truncation: truncate, then write the whole snapshot.
  full_truncate:                   { readMode: 'snapshot',    truncation: 'always',      failIfNotAppend: false, writeMode: 'insert' },
  // Export incrementally: append only unexported transactions, no truncate.
  incremental:                     { readMode: 'incremental', truncation: 'never',       failIfNotAppend: false, writeMode: 'insert' },
  // Export incrementally with truncation: truncate before each delta (queue-style).
  incremental_truncate:            { readMode: 'incremental', truncation: 'always',      failIfNotAppend: false, writeMode: 'insert' },
  // Export incrementally and fail if not append: guard against non-append txns.
  incremental_fail_if_not_append:  { readMode: 'incremental', truncation: 'never',       failIfNotAppend: true,  writeMode: 'insert' },
  // Merge: read the full snapshot and UPSERT by the destination's primary key —
  // never truncates/deletes, so it never breaks foreign keys. The FK-safe way to
  // keep a referenced (dimension) table in sync. Doesn't delete source-absent rows.
  merge:                           { readMode: 'snapshot',    truncation: 'never',       failIfNotAppend: false, writeMode: 'upsert' },
};

export function resolveMode(mode: string | null | undefined): ModeSemantics {
  return MODE_SEMANTICS[(mode ?? 'mirror') as ExportMode] ?? MODE_SEMANTICS.mirror;
}
