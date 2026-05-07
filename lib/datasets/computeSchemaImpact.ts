// lib/datasets/computeSchemaImpact.ts
//
// Pure function — given two schemas (a "from" and a "to" version)
// and a consumer's column refs, classify the impact:
//
//   · 'unaffected' — the consumer's columns aren't touched.
//   · 'compatible' — changes are additive only, OR type changes
//                    stay within the same compatGroup (Integer →
//                    Long, Date → Timestamp). The consumer can
//                    auto-advance without breaking.
//   · 'breaking'   — at least one referenced column was dropped, or
//                    a type change crosses compatGroups (String →
//                    Integer). User intervention needed.
//
// Important: v1 keeps the "same compatGroup = compatible" rule
// loose. Direction-aware widening (Long → Short flagged breaking
// despite same compatGroup) is a Phase 3.x refinement. Foundry
// distinguishes these but the call site they go through is the
// same; we add the distinction when needed.
//
// Used by:
//   · `getDatasetSchemaImpact` (lib/datasets/schemaDependencies.ts)
//     to aggregate impact across all consumers of a dataset.
//   · `GET /api/datasets/[id]/schema-impact` to surface the impact
//     panel in the UI.
//   · Future Phase 3+: a hook in `recordSchemaVersion.ts` that
//     emits an event when impact='breaking' is detected.

import { getCompatGroup } from '@/lib/types/base-types';
import { computeSchemaDiff, type SchemaColumn } from './schemaDiff';

export type ImpactLevel = 'unaffected' | 'compatible' | 'breaking';

export interface ColumnTypeChange {
  name: string;
  from: string; // canonical type
  to: string;   // canonical type
  /** Whether the change preserves compatGroup. */
  sameCompatGroup: boolean;
}

export interface SchemaImpact {
  level: ImpactLevel;
  /** Columns the consumer references that were dropped in `to`. */
  brokenColumns: string[];
  /** Type changes affecting the consumer's columns. */
  changedColumns: ColumnTypeChange[];
  /** Columns added in `to` that the consumer doesn't yet know about
   *  (informational — not part of the breaking/compatible decision). */
  addedColumns: string[];
}

/**
 * Compute the impact of advancing from `fromCols` to `toCols` for a
 * consumer that depends on `columnRefs`. Pure — no side effects.
 */
export function computeSchemaImpact(
  fromCols: SchemaColumn[] | null | undefined,
  toCols: SchemaColumn[] | null | undefined,
  columnRefs: string[],
): SchemaImpact {
  // Deduplicate refs — defensive against caller-side noise.
  const refs = new Set(columnRefs.filter((r): r is string => typeof r === 'string'));
  if (refs.size === 0) {
    // A consumer without column refs has no surface to break on.
    // Aggregated impact will reflect the diff itself; we return
    // unaffected and let aggregators decide.
    return { level: 'unaffected', brokenColumns: [], changedColumns: [], addedColumns: [] };
  }

  const diff = computeSchemaDiff(fromCols, toCols);

  if (diff.unchanged) {
    return { level: 'unaffected', brokenColumns: [], changedColumns: [], addedColumns: [] };
  }

  const brokenColumns: string[] = [];
  for (const dropped of diff.dropped) {
    if (refs.has(dropped)) brokenColumns.push(dropped);
  }

  const changedColumns: ColumnTypeChange[] = [];
  let crossCompatBreak = false;
  for (const ch of diff.changed) {
    if (!refs.has(ch.name)) continue;
    const fromGroup = getCompatGroup(ch.from.type);
    const toGroup = getCompatGroup(ch.to.type);
    const sameCompatGroup = fromGroup === toGroup && fromGroup !== 'unknown';
    changedColumns.push({
      name: ch.name,
      from: ch.from.type,
      to: ch.to.type,
      sameCompatGroup,
    });
    if (!sameCompatGroup) crossCompatBreak = true;
  }

  // `addedColumns` only includes additions whose names overlap with
  // refs (a consumer "expecting" a column finds it now exists).
  // Almost never the case in practice — kept for completeness.
  const addedColumns: string[] = [];
  for (const a of diff.added) {
    if (a.name && refs.has(a.name)) addedColumns.push(a.name);
  }

  if (brokenColumns.length > 0 || crossCompatBreak) {
    return { level: 'breaking', brokenColumns, changedColumns, addedColumns };
  }
  if (changedColumns.length > 0 || addedColumns.length > 0) {
    return { level: 'compatible', brokenColumns, changedColumns, addedColumns };
  }
  return { level: 'unaffected', brokenColumns, changedColumns, addedColumns };
}
