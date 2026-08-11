// app/(app)/[slug]/warehouse/components/itemIcons.ts
// Icon + label for a tree leaf (view/table/volume/unstructured) — one
// place, reused by the tree, the hover preview, and the item cards, so
// the three never drift from each other the way three independent
// switch-statements eventually would.
import { Box, Table as TableIcon, View } from '@carbon/icons-react';
import { tierOrNull, TIER_META } from '@/lib/datasets/tier';
import type { WarehouseItemKind } from '../types';

export function iconForItemKind(kind: WarehouseItemKind) {
  if (kind === 'view') return View;
  if (kind === 'volume') return Box;
  return TableIcon; // table + unstructured share the base table glyph, distinguished by label/color
}

export function itemKindLabel(kind: WarehouseItemKind, tier?: string | null): string {
  if (kind === 'view') return 'View';
  if (kind === 'volume') return 'Volume';
  if (kind === 'unstructured') return 'Unstructured dataset';
  const t = tierOrNull(tier);
  return t ? `Dataset · ${TIER_META[t].label}` : 'Dataset';
}
