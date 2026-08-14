// app/(app)/[slug]/dataprep/categoryShape.ts
// Single source of truth for "which category reads as which shape" —
// PaletteSidebar, PrepCanvas, and ArtifactInspector each badge an operator's
// icon with this same per-category shape, at three different sizes (28px
// list row, 56px canvas node, 24px inspector header), so each keeps its own
// appropriately-sized CSS classes but all three derive from this one kind
// lookup instead of three copies of the category→shape decision itself.
import type { OperatorCategory } from './types';

export type CategoryShape = 'circle' | 'diamond' | 'tag' | 'flag';

// Preparation → circle, Join → diamond, Transformation → tag, Parse → flag
// (a tag mirrored — the point sits on the leading/left edge instead of the
// trailing one), Code → circle (same shape as Preparation — the two never
// share a badge color, so there's no ambiguity reading the canvas). I/O is
// intentionally absent — it reads as the plain rounded-square default.
export const CATEGORY_SHAPE: Partial<Record<OperatorCategory, CategoryShape>> = {
  prep: 'circle',
  join: 'diamond',
  transform: 'tag',
  parse: 'flag',
  code: 'circle',
};
