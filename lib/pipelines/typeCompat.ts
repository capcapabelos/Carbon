// lib/pipelines/typeCompat.ts
// ═══════════════════════════════════════════════════════════════════
// Type-compatibility helpers shared by every mapping surface (Split /
// Join operators + the Pipelines model-inputs editor). A target slot
// with a declared base type only accepts source columns that are
// EITHER the same compat group OR castable to it via our `cast`
// expression. Picking a castable-but-different column is transparently
// wrapped in `cast(column → targetType)` so the mapping compiles.
//
// Single source of truth for the castability matrix — change it here
// and every mapping picker inherits it.
// ═══════════════════════════════════════════════════════════════════

import { getCompatGroup, normalizeDbType } from '@/lib/types/base-types';
import type { ConditionValue } from '@/lib/pipelines/conditionValue';

interface SchemaColumn {
  name: string;
  type: string;
  nullable: boolean;
}

// Castability matrix — which compat groups can a typed target accept?
// Scalars are mutually castable (Numeric ↔ String ↔ Boolean ↔ Date ↔
// Timestamp ↔ Decimal ↔ Binary all have well-defined SQL CAST semantics,
// and the `cast` expression exposes exactly these targets). Complex /
// opaque types (Array, Object, Geo) are isolated — there's no meaningful
// coercion from a scalar to an array, so the picker hides incompatible
// columns entirely.
export const SCALAR_COMPAT_GROUPS: string[] = [
  'string', 'numeric', 'decimal', 'boolean', 'date', 'timestamp', 'binary',
];

/** The compat groups a target slot of `baseType` accepts as a mapping
 *  source: every scalar group when the target is scalar (all mutually
 *  castable), else just the target's own group. Null when the target
 *  type is unknown (no filtering — accept everything). */
export function computeAcceptableCompatGroups(baseType: string | null): string[] | null {
  if (!baseType) return null;
  const group = getCompatGroup(baseType);
  if (SCALAR_COMPAT_GROUPS.includes(group)) {
    return SCALAR_COMPAT_GROUPS;
  }
  return [group];
}

/** When the user picks a column whose base type doesn't match the
 *  target's, transparently wrap it in `cast(column, target=targetType)`
 *  so the mapping compiles. Columns whose type already matches pass
 *  through untouched; explicit value / expression picks are never
 *  auto-wrapped. */
export function wrapColumnInCast(
  value: ConditionValue,
  targetBaseType: string | null,
  columns: SchemaColumn[],
): ConditionValue {
  if (!value || value.kind !== 'column' || !targetBaseType) return value;
  const col = columns.find((c) => c.name === value.columnName);
  if (!col) return value;
  const colBaseType = normalizeDbType(col.type);
  if (colBaseType === targetBaseType) return value;
  return {
    kind: 'expression',
    expressionId: 'cast',
    args: {
      value,
      target_type: targetBaseType,
    },
  };
}
