// lib/datasets/schemaDiff.ts
//
// Compute the diff between two canonical schema arrays. Used by:
//   · UI: rendering "what changed in v3" in dataset history views.
//   · Phase 3+ impact analysis: inputs to `compute_schema_impact`.
//   · Tests / dev-tools: humans inspecting differences.
//
// The diff is deliberately JIT (computed when needed, never stored)
// because a stored diff would denormalize info already implicit in
// the version pair. If we later decide to cache it for hot paths,
// adding a `diff` jsonb column to dataset_schema_versions is
// additive.

export interface SchemaColumn {
  name: string;
  type: string;
  nullable?: boolean;
  isPrimaryKey?: boolean;
  [k: string]: unknown;
}

export interface ColumnChange {
  name: string;
  from: { type: string; nullable: boolean; isPrimaryKey: boolean };
  to: { type: string; nullable: boolean; isPrimaryKey: boolean };
}

export interface SchemaDiff {
  added: SchemaColumn[];
  dropped: string[];
  changed: ColumnChange[];
  /** Convenience: true when added/dropped/changed are all empty. */
  unchanged: boolean;
}

function indexByName(columns: SchemaColumn[]): Map<string, SchemaColumn> {
  const m = new Map<string, SchemaColumn>();
  for (const c of columns) {
    if (c && typeof c.name === 'string') m.set(c.name, c);
  }
  return m;
}

function pickShape(c: SchemaColumn): {
  type: string;
  nullable: boolean;
  isPrimaryKey: boolean;
} {
  return {
    type: typeof c.type === 'string' ? c.type : 'String',
    nullable: c.nullable !== false,
    isPrimaryKey: Boolean(c.isPrimaryKey),
  };
}

export function computeSchemaDiff(
  oldCols: SchemaColumn[] | null | undefined,
  newCols: SchemaColumn[] | null | undefined,
): SchemaDiff {
  const oldArr = Array.isArray(oldCols) ? oldCols : [];
  const newArr = Array.isArray(newCols) ? newCols : [];

  const oldByName = indexByName(oldArr);
  const newByName = indexByName(newArr);

  const added: SchemaColumn[] = [];
  const changed: ColumnChange[] = [];

  for (const c of newArr) {
    if (!c || typeof c.name !== 'string') continue;
    const prev = oldByName.get(c.name);
    if (!prev) {
      added.push(c);
      continue;
    }
    const fromShape = pickShape(prev);
    const toShape = pickShape(c);
    if (
      fromShape.type !== toShape.type ||
      fromShape.nullable !== toShape.nullable ||
      fromShape.isPrimaryKey !== toShape.isPrimaryKey
    ) {
      changed.push({ name: c.name, from: fromShape, to: toShape });
    }
  }

  const dropped: string[] = [];
  for (const c of oldArr) {
    if (!c || typeof c.name !== 'string') continue;
    if (!newByName.has(c.name)) dropped.push(c.name);
  }

  return {
    added,
    dropped,
    changed,
    unchanged: added.length === 0 && dropped.length === 0 && changed.length === 0,
  };
}
