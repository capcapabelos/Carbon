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
  | 'incremental_fail_if_not_append';

export type ReadMode = 'snapshot' | 'incremental';
export type Truncation = 'never' | 'always' | 'on_snapshot';

export interface ModeSemantics {
  readMode: ReadMode;
  truncation: Truncation;
  failIfNotAppend: boolean;
}

export const MODE_SEMANTICS: Record<ExportMode, ModeSemantics> = {
  // Efficiently mirror: incremental writes, truncate only when the dataset is
  // snapshotted → the external table always matches the current view.
  mirror:                          { readMode: 'incremental', truncation: 'on_snapshot', failIfNotAppend: false },
  // Full dataset without truncation: snapshot read, append (duplicates expected).
  full_no_truncate:                { readMode: 'snapshot',    truncation: 'never',       failIfNotAppend: false },
  // Full dataset with truncation: truncate, then write the whole snapshot.
  full_truncate:                   { readMode: 'snapshot',    truncation: 'always',      failIfNotAppend: false },
  // Export incrementally: append only unexported transactions, no truncate.
  incremental:                     { readMode: 'incremental', truncation: 'never',       failIfNotAppend: false },
  // Export incrementally with truncation: truncate before each delta (queue-style).
  incremental_truncate:            { readMode: 'incremental', truncation: 'always',      failIfNotAppend: false },
  // Export incrementally and fail if not append: guard against non-append txns.
  incremental_fail_if_not_append:  { readMode: 'incremental', truncation: 'never',       failIfNotAppend: true  },
};

export function resolveMode(mode: string | null | undefined): ModeSemantics {
  return MODE_SEMANTICS[(mode ?? 'mirror') as ExportMode] ?? MODE_SEMANTICS.mirror;
}
