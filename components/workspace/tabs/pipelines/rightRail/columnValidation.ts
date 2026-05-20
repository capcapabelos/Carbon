// components/workspace/tabs/pipelines/rightRail/columnValidation.ts
// Per-row column validation for output detail views. Returns a
// discriminated status the badge component renders directly + the
// human-readable reason used for the hover tooltip.
//
// Source of truth: lib/types/base-types.ts via getCompatGroup() +
// isOntologyAllowed(). Adding a new base type or flipping its
// ontology flag updates every consumer automatically — no per-
// detail-view edits required.
//
// Status precedence (highest first):
//   excluded   ← user-toggled OR auto from `unsupported`
//   mismatch   ← override compatGroup ≠ upstream compatGroup
//   unsupported← effective type not ontology-allowed (object_type)
//                or deprecated (dataset)
//   ok         ← passes all checks
//
// Excluded supersedes mismatch/unsupported so the badge shows the
// final outcome (the column won't ship), with the original reason
// preserved in the tooltip for context.

import {
  getCompatGroup,
  getBaseType,
  isOntologyAllowed,
  toCanonicalName,
} from '@/lib/types/base-types';

export type ColumnStatus =
  | { kind: 'ok' }
  | { kind: 'unsupported'; reason: string }
  | { kind: 'mismatch';    reason: string }
  | { kind: 'excluded';    reason: string }
  /** User-added column that has no matching column in the upstream
   *  schema. Foundry shows these as a hard error ("no matching column
   *  found in connected table") because the ETL has no source for
   *  their values. Blocks deploy until the user either deletes the
   *  added row or wires it to an expression / default value. */
  | { kind: 'unmatched';   reason: string };

export interface MinimalColumn {
  name: string;
  /** Upstream physical type — may be a SQL alias (`varchar`, `int4`)
   *  or a canonical base type value. */
  type: string;
}

export type OutputKindForValidation = 'dataset' | 'object_type';

interface Options {
  /** True ⇒ user manually excluded this column. Takes precedence
   *  over every other check so the badge shows the final state. */
  excluded: boolean;
  /** True ⇒ the user clicked "Use upstream schema" — they've
   *  accepted the current stack as canonical, so warnings derived
   *  from their own edits (mismatch / unsupported / excluded /
   *  unmatched-added) are suppressed. Any subsequent edit auto-
   *  resets this flag upstream, restoring the warnings. */
  normalized?: boolean;
}

/** Validate a single column against the rules for its output kind.
 *  `effectiveType` is the override the user picked, or the column's
 *  upstream type when no override is in play. */
export function validateColumn(
  kind: OutputKindForValidation,
  column: MinimalColumn,
  effectiveType: string,
  opts: Options,
): ColumnStatus {
  // When normalised, dropped / mismatch / unsupported all collapse
  // to `ok` — the user has explicitly accepted them. Added columns
  // are handled by `validateAddedColumn` which has the same gate.
  if (opts.normalized) {
    // Excluded still hides the row from the list, but it's no longer
    // surfaced as a "warning" anywhere — fall through to a synthetic
    // ok so the row just disappears cleanly.
    if (opts.excluded) return { kind: 'ok' };
    return { kind: 'ok' };
  }
  if (opts.excluded) {
    return { kind: 'excluded', reason: 'Excluded from output' };
  }

  // 1. Unsupported by the writer for this kind.
  if (kind === 'object_type') {
    if (!isOntologyAllowed(effectiveType)) {
      return {
        kind: 'unsupported',
        reason: `Property type ${effectiveType} of ${column.name} is not supported by ontology`,
      };
    }
  } else {
    // Dataset writer rejects deprecated base types — they're kept in
    // LEGACY_BASE_TYPES only for legacy data lookups.
    const entry = getBaseType(effectiveType);
    if (entry?.deprecated) {
      return {
        kind: 'unsupported',
        reason: `Type ${effectiveType} is deprecated and not supported by the dataset writer`,
      };
    }
  }

  // 2. Mismatch — only relevant when an override is in play and
  //    diverges from the upstream's compatGroup. Same physical type
  //    → never a mismatch even if the canonical name differs (eg.
  //    `varchar` ↔ `String`).
  const upstreamGroup = getCompatGroup(column.type);
  const effectiveGroup = getCompatGroup(effectiveType);
  const overridden = toCanonicalName(effectiveType) !== toCanonicalName(column.type);
  if (overridden && upstreamGroup !== effectiveGroup) {
    return {
      kind: 'mismatch',
      reason:
        `Received column ${column.name} of type ${toCanonicalName(column.type)} ` +
        `but expected this column to be of type ${effectiveType}. ` +
        `Logical type identifier mismatch detected.`,
    };
  }

  return { kind: 'ok' };
}

/** Validate a user-added column. Always returns `unmatched` (or
 *  `excluded` when toggled) because — by definition — added columns
 *  don't exist in the upstream schema. The unsupported/mismatch
 *  branches don't apply: there's no upstream type to compare against
 *  and the writer's accepted-type check happens at deploy time
 *  against whatever expression the user eventually wires in. */
/** Pick the next free `new_column` / `new_column_1` / ... name that
 *  collides with neither the upstream schema nor the existing added
 *  columns. Stable, deterministic, doesn't depend on render order. */
export function nextAddedColumnName(
  upstreamNames: string[],
  addedNames: string[],
): string {
  const taken = new Set<string>([...upstreamNames, ...addedNames]);
  const base = 'new_column';
  if (!taken.has(base)) return base;
  let i = 1;
  while (taken.has(`${base}_${i}`)) i += 1;
  return `${base}_${i}`;
}

export function validateAddedColumn(
  name: string,
  isExcluded: boolean,
  normalized = false,
): ColumnStatus {
  if (normalized) return { kind: 'ok' };
  if (isExcluded) return { kind: 'excluded', reason: 'Excluded from output' };
  return {
    kind: 'unmatched',
    reason:
      `No matching column "${name}" found in upstream schema. ` +
      `Connect this column to an expression or delete the row before deploying.`,
  };
}

/** Counts the rows that would actually ship in the output payload.
 *  `excluded`, `unsupported`, and `mismatch` all subtract from the
 *  mapped total — only `ok` rows count. */
export function countMappedColumns<T extends MinimalColumn>(
  kind: OutputKindForValidation,
  columns: T[],
  effectiveTypeFor: (col: T) => string,
  isExcluded: (col: T) => boolean,
  normalized = false,
): { mapped: number; total: number; blocking: number } {
  let mapped = 0;
  let blocking = 0;
  for (const col of columns) {
    const status = validateColumn(kind, col, effectiveTypeFor(col), {
      excluded: isExcluded(col),
      normalized,
    });
    if (status.kind === 'ok') mapped += 1;
    // Mismatch + unmatched both block deploy — the ETL can't run
    // while any column is logically incompatible (mismatch) or has
    // no upstream source (unmatched). Excluded and unsupported are
    // silently dropped from the payload but don't block deploy (the
    // user knows the column isn't shipping). When `normalized` the
    // user has accepted everything as canonical → no blocking.
    if (status.kind === 'mismatch' || status.kind === 'unmatched') blocking += 1;
  }
  return { mapped, total: columns.length, blocking };
}
