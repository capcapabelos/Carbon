// lib/schema/detectPrimaryKey.ts
// Single-source-of-truth heuristic for picking the primary-key column
// of a dataset when the ingestion layer didn't (or couldn't) introspect
// one. Same function is used in two places:
//
//   1. Ingestion layer (`columnsToSchema` in base-polling-worker) —
//      runs as a POST-process after the adapter returns. If no column
//      came back with `isPrimaryKey: true`, we apply this heuristic
//      and STAMP the chosen column with `isPrimaryKey: true` so it
//      persists to `datasets.schema` and rides through the rest of
//      the platform like a real PK.
//
//   2. Output editors (object_type detail) — as a defence-in-depth
//      fallback for legacy rows whose schema was persisted before
//      the heuristic existed. New ingests should never need this
//      path, but it costs nothing and keeps the editor robust.
//
// Why a separate module (not `_helpers.ts`): this is platform-level
// metadata reasoning, not pipeline-compiler scaffolding. Keeping it
// here means the polling workers don't pull the SQL compiler graph.

export interface MinimalColumn {
  name: string;
  isPrimaryKey?: boolean;
}

/** Return the index of the column that should be treated as the
 *  primary key, or -1 when no candidate emerges. Ordered probes:
 *
 *    1. The first column already flagged `isPrimaryKey: true` by
 *       upstream introspection (adapters set this from
 *       information_schema). Always wins — the source of truth.
 *
 *    2. Exact `id` match (case-insensitive). Foundry's most common
 *       happy path; CSV uploads and ad-hoc datasets land here.
 *
 *    3. `<something>_id` style — most tables ship a domain-prefixed
 *       PK (`customer_id`, `order_id`). Shortest name wins when
 *       multiple match, with the column's original position as
 *       tiebreaker to stay deterministic across renames.
 *
 *    4. Common identifier synonyms (`uuid`, `key`, `pk`). Rare but
 *       cheap to check and covers a long tail of hand-rolled tables.
 *
 *  Stops at the first hit — never combines rules. */
export function detectPrimaryKeyIndex(columns: MinimalColumn[]): number {
  if (columns.length === 0) return -1;

  // 1. Already flagged.
  const flagged = columns.findIndex((c) => c.isPrimaryKey === true);
  if (flagged >= 0) return flagged;

  // 2. Exact `id`.
  const exact = columns.findIndex((c) => c.name.toLowerCase() === 'id');
  if (exact >= 0) return exact;

  // 3. `<x>_id`. Collect every match, sort by name length asc, then
  //    by original position asc to break ties deterministically.
  const idCandidates = columns
    .map((c, i) => ({ i, name: c.name.toLowerCase() }))
    .filter((c) => c.name.endsWith('_id') && c.name.length > 3);
  if (idCandidates.length > 0) {
    idCandidates.sort((a, b) => a.name.length - b.name.length || a.i - b.i);
    return idCandidates[0].i;
  }

  // 4. Synonyms.
  for (const syn of ['uuid', 'key', 'pk']) {
    const i = columns.findIndex((c) => c.name.toLowerCase() === syn);
    if (i >= 0) return i;
  }

  return -1;
}

/** Carry the persisted PK flag(s) from a dataset's CURRENT schema onto
 *  a freshly-inferred schema that lost them. The row-inference sync
 *  paths (initial_load schemaless branch, incremental_poll) build
 *  columns via `inferType()` with no `isPrimaryKey`, and the writer
 *  rewrites `datasets.schema` wholesale — so without this they'd wipe a
 *  PK the dataset already established at full discovery. Matches by
 *  column name and preserves COMPOSITE keys (copies every existing
 *  PK-flagged column). No-op when the new columns already carry a PK
 *  (introspected path) or the existing schema had none. Returns a
 *  referentially-distinct array only when a flag was actually copied. */
export function carryOverPrimaryKey<T extends MinimalColumn>(
  columns: T[],
  existing: MinimalColumn[] | null | undefined,
): T[] {
  if (columns.some((c) => c.isPrimaryKey === true)) return columns;
  if (!existing || existing.length === 0) return columns;
  const pkNames = new Set(
    existing.filter((c) => c.isPrimaryKey === true).map((c) => c.name),
  );
  if (pkNames.size === 0) return columns;
  let changed = false;
  const next = columns.map((c) => {
    if (pkNames.has(c.name)) { changed = true; return { ...c, isPrimaryKey: true }; }
    return c;
  });
  return changed ? next : columns;
}

/** Convenience wrapper for the ingestion layer: takes a schema array,
 *  finds the PK (introspected OR heuristic), and returns a NEW array
 *  with that column's `isPrimaryKey: true` ensured. When the array
 *  already has an introspected PK or no candidate emerges, the
 *  returned reference matches the input verbatim (zero churn). */
export function ensurePrimaryKey<T extends MinimalColumn>(columns: T[]): T[] {
  // Skip when introspection already nominated a PK.
  if (columns.some((c) => c.isPrimaryKey === true)) return columns;
  const idx = detectPrimaryKeyIndex(columns);
  if (idx < 0) return columns;
  // Mutate via map so callers get a referentially distinct array when
  // we did stamp a column — easier to detect for downstream diffing.
  return columns.map((c, i) => (i === idx ? { ...c, isPrimaryKey: true } : c));
}
