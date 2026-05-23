// lib/pipelines/writeMode.ts
// ═══════════════════════════════════════════════════════════════════
// Output write-mode catalog. The mode tells the deploy materialiser
// HOW to commit produced rows on top of whatever the previous build
// left behind. Four MVP-scoped modes — semantics modelled on Foundry's
// catalog but trimmed to the slice we can realistically implement in
// one worker pass:
//
//   default          → alias to `snapshot_replace` for now. When
//                      transaction-type metadata lands upstream, this
//                      becomes the "let me decide" entry that picks
//                      between append + snapshot based on input txn
//                      kinds. Forward-compatible: changing the resolver
//                      later doesn't require a UI / spec migration.
//   snapshot_replace → MERGE by primary key. New rows win on PK
//                      conflict; rows in previous that aren't in new
//                      are KEPT. Output = one row per PK. Needs PKs.
//   append_new       → INSERT only the rows whose PK isn't already in
//                      the previous output. Existing rows are never
//                      touched; duplicate inputs are silently skipped.
//                      Needs PKs.
//   append_always    → INSERT every row from new data unconditionally.
//                      No dedup, no PK needed — pick this for event
//                      log / audit-trail outputs that only grow.
//                      DATASET-ONLY: object_type outputs have a
//                      UNIQUE(workspace_id, object_type_id,
//                      primary_key) constraint that would block
//                      duplicate-PK inserts. See `availableFor` below.
//
// Stored as a free string on the output node so older specs (or
// forward values from a future catalog) deserialise safely: an
// unknown value falls back to `default` at consume time via
// `resolveWriteMode`.
// ═══════════════════════════════════════════════════════════════════

export type WriteMode =
  | 'default'
  | 'snapshot_replace'
  | 'append_new'
  | 'append_always';

/** The two pipeline-output kinds that consume the write-mode catalog.
 *  Mirrors `PipelineOutputKind` from the canvas (kept duplicated here
 *  to keep `lib/pipelines/` free of UI imports). */
export type OutputKind = 'dataset' | 'object_type';

export const DEFAULT_WRITE_MODE: WriteMode = 'default';

/** Inline-code chip inside a description segment. Lets the popover
 *  render transaction-type names (`APPEND`, `SNAPSHOT`, …) as code
 *  fragments without the renderer having to parse markdown. */
type DescriptionSegment = string | { code: string };

/** Single table cell in a diagram. Just a string for now; kept as
 *  its own alias so we can add highlight / muted styling later
 *  without rippling through call sites. */
type DiagramCell = string;

interface DiagramColumn {
  name: string;
  /** Renders the gold-key glyph next to the column name — matches
   *  the canvas-side PK badge so the user can visually map "primary
   *  key column" between the dropdown diagram and their real schema. */
  isPrimaryKey?: boolean;
}

interface DiagramTable {
  title: string;
  columns: DiagramColumn[];
  rows: DiagramCell[][];
  /** Row indices that render with the blue "new / changed" tint.
   *  Used on the output table to call out which rows the mode just
   *  produced. */
  highlightedRows?: number[];
}

interface DiagramArrow {
  /** Glyph between two tables. `merge` = ↔ (bidirectional combine),
   *  `flow` = → (data flows left-to-right). */
  kind: 'merge' | 'flow';
  label: string;
}

export interface VisualExample {
  /** Three-table layout: previous output, new data, new output.
   *  Same shape across every mode so the renderer stays simple. */
  previous: DiagramTable;
  newData: DiagramTable;
  output: DiagramTable;
  /** Two arrows: between `previous` ↔/→ `newData`, and between
   *  `newData` → `output`. Labels describe the operation each arrow
   *  represents (Merge, Drop duplicate, Append, etc.). */
  arrows: [DiagramArrow, DiagramArrow];
}

export interface WriteModeCatalogEntry {
  value: WriteMode;
  label: string;
  /** Renderable description for the info-box / panel body under the
   *  dropdown. Segments alternate prose ↔ inline-code chip. */
  description: DescriptionSegment[];
  /** When true, the popover renders the primary-key multi-picker
   *  below the description and Apply stays disabled until at least
   *  one column is picked. The materialiser uses these PKs to dedup
   *  / merge / upsert depending on the mode. */
  requiresPrimaryKeys: boolean;
  /** Output kinds this mode supports. Single-sourced so the popover's
   *  submenu can filter the list per `outputKind` prop without
   *  parallel catalogs drifting out of sync. `append_always` is
   *  dataset-only because the objects table has a UNIQUE constraint
   *  on `(workspace_id, object_type_id, primary_key)` that would
   *  block duplicate-PK inserts. */
  availableFor: OutputKind[];
  /** Foundry-style visual: 3 tables + 2 arrows showing what the mode
   *  produces given a previous output and new incoming data. Rendered
   *  in the submenu's detail panel. */
  example: VisualExample;
}

// ── Shared example fixtures ──────────────────────────────────
// Two PK-bearing modes (default, snapshot_replace) reuse the same
// canonical 3-row × 3-row → 3-row example; two PK-less modes share
// a simpler 2-row × 2-row → output. Keeps the data terse and lets
// the visual style of each mode focus the user on the operation
// (Merge vs. Drop duplicate vs. Append).

const PK_ID: DiagramColumn = { name: 'id', isPrimaryKey: true };
const COL_VALUE: DiagramColumn = { name: 'value' };

const MERGE_EXAMPLE: VisualExample = {
  previous: {
    title: 'Previous output',
    columns: [PK_ID, COL_VALUE],
    rows: [['A', 'a'], ['B', 'b'], ['C', 'c']],
  },
  newData: {
    title: 'New data',
    columns: [PK_ID, COL_VALUE],
    rows: [['A', 'aa'], ['B', 'bb'], ['B', 'bbb']],
  },
  arrows: [
    { kind: 'merge', label: 'Merge' },
    { kind: 'flow',  label: 'Drop duplicate' },
  ],
  output: {
    title: 'New output',
    columns: [PK_ID, COL_VALUE],
    rows: [['A', 'aa'], ['C', 'c'], ['B', 'bb']],
    highlightedRows: [0, 1, 2],
  },
};

const APPEND_NEW_EXAMPLE: VisualExample = {
  previous: {
    title: 'Previous output',
    columns: [PK_ID, COL_VALUE],
    rows: [['A', 'a'], ['B', 'b']],
  },
  newData: {
    title: 'New data',
    columns: [PK_ID, COL_VALUE],
    rows: [['B', 'bb'], ['C', 'cc']],
  },
  // Step 1: drop rows from `new` whose PK is already in `previous`
  // (B collides → discarded). Step 2: append the survivors to the
  // previous output to produce the new output. Only the freshly-added
  // row is highlighted; A and B carry over unchanged.
  arrows: [
    { kind: 'flow', label: 'Skip existing PKs' },
    { kind: 'flow', label: 'Append' },
  ],
  output: {
    title: 'New output',
    columns: [PK_ID, COL_VALUE],
    rows: [['A', 'a'], ['B', 'b'], ['C', 'cc']],
    highlightedRows: [2],
  },
};

const APPEND_ALWAYS_EXAMPLE: VisualExample = {
  previous: {
    title: 'Previous output',
    columns: [{ name: 'id' }, COL_VALUE],
    rows: [['A', 'a'], ['B', 'b']],
  },
  newData: {
    title: 'New data',
    columns: [{ name: 'id' }, COL_VALUE],
    rows: [['B', 'bb'], ['C', 'cc']],
  },
  // Step 1: take every row from `new` as-is (no PK check, duplicates
  // allowed). Step 2: append straight onto previous. The two new
  // rows are highlighted; previous rows are preserved verbatim.
  // No PK column on these tables — `append_always` doesn't need one.
  arrows: [
    { kind: 'flow', label: 'Keep all rows' },
    { kind: 'flow', label: 'Append' },
  ],
  output: {
    title: 'New output',
    columns: [{ name: 'id' }, COL_VALUE],
    rows: [['A', 'a'], ['B', 'b'], ['B', 'bb'], ['C', 'cc']],
    highlightedRows: [2, 3],
  },
};

export const WRITE_MODE_CATALOG: WriteModeCatalogEntry[] = [
  {
    value: 'default',
    label: 'Default',
    description: [
      'Currently behaves like ',
      { code: 'Snapshot replace' },
      '. When transaction-type metadata is wired up on upstream inputs, Default will switch automatically between APPEND and SNAPSHOT based on what the inputs produced since the previous build.',
    ],
    requiresPrimaryKeys: false,
    availableFor: ['dataset', 'object_type'],
    example: MERGE_EXAMPLE,
  },
  {
    value: 'snapshot_replace',
    label: 'Snapshot replace',
    description: [
      'Merge the previous output with new data to prefer new rows and drop duplicate data. The output will have one row per primary key.',
    ],
    requiresPrimaryKeys: true,
    availableFor: ['dataset', 'object_type'],
    example: MERGE_EXAMPLE,
  },
  {
    value: 'append_new',
    label: 'Append only new rows',
    description: [
      'Append rows from the new data whose primary key is not already present in the previous output. Existing rows are never modified; rows whose PK collides with the previous output are silently skipped.',
    ],
    requiresPrimaryKeys: true,
    availableFor: ['dataset', 'object_type'],
    example: APPEND_NEW_EXAMPLE,
  },
  {
    value: 'append_always',
    label: 'Always append rows',
    description: [
      'Append every row from the new data to the previous output. No deduplication, no primary-key check — pick this for event-log style outputs that only grow.',
    ],
    requiresPrimaryKeys: false,
    // Dataset-only: object_type outputs have a UNIQUE
    // (workspace_id, object_type_id, primary_key) constraint that
    // blocks duplicate-PK inserts. Showing this mode in the
    // object_type popover would let the user pick something that
    // ALWAYS fails at deploy time — better to filter it out of
    // the submenu entirely.
    availableFor: ['dataset'],
    example: APPEND_ALWAYS_EXAMPLE,
  },
];

/** Resolve a possibly-undefined / unknown stored mode to a valid one.
 *  Centralises the fallback so every consumer (UI, worker) treats
 *  legacy / forward-compatible values the same way.
 *
 *  When `kind` is provided, ALSO downgrades to default if the stored
 *  mode isn't `availableFor` that kind. Covers the migration path
 *  where a dataset output (writeMode='append_always') is converted
 *  to an object_type without the user revisiting the popover — the
 *  worker would otherwise try to materialise with an impossible
 *  mode. Omit `kind` to keep the legacy lenient behavior. */
export function resolveWriteMode(
  raw: string | null | undefined,
  kind?: OutputKind,
): WriteMode {
  if (!raw) return DEFAULT_WRITE_MODE;
  const found = WRITE_MODE_CATALOG.find((m) => m.value === raw);
  if (!found) return DEFAULT_WRITE_MODE;
  if (kind && !found.availableFor.includes(kind)) return DEFAULT_WRITE_MODE;
  return found.value;
}

export function writeModeLabel(mode: WriteMode): string {
  return WRITE_MODE_CATALOG.find((m) => m.value === mode)?.label ?? 'Default';
}

export function writeModeRequiresPrimaryKeys(mode: WriteMode): boolean {
  return WRITE_MODE_CATALOG.find((m) => m.value === mode)?.requiresPrimaryKeys ?? false;
}

/** Catalog entries supported for a given output kind. The popover's
 *  submenu calls this to render its left-column list — single source
 *  of truth so a future mode addition (or removal) doesn't require
 *  touching any UI code, only the catalog. */
export function writeModesForKind(kind: OutputKind): WriteModeCatalogEntry[] {
  return WRITE_MODE_CATALOG.filter((m) => m.availableFor.includes(kind));
}

/** Maximum number of primary-key columns the user may pick for a
 *  given output kind. Determined by the output's storage model, not
 *  by the write mode:
 *
 *    dataset      → no cap (composite PKs are fine; the strategy
 *                   SQL handles arbitrary aridity).
 *    object_type  → 1, because `object_types.primary_key_column` is
 *                   a single TEXT field; composite PKs would have
 *                   nowhere to live in the type definition.
 *
 *  Returns `undefined` to mean "no cap" so the picker can leave
 *  `max` undefined when forwarding the prop. */
export function maxPrimaryKeysForKind(kind: OutputKind): number | undefined {
  switch (kind) {
    case 'object_type': return 1;
    case 'dataset':     return undefined;
  }
}
