// lib/icons/bi.ts
// Canonical Business Intelligence icon — single source of truth.
// Uses the Blueprint "predictive-analysis" glyph with the in-suite BI teal.
//
// Mirrors lib/icons/dataset.ts / lib/icons/pipeline.ts. Import this wherever
// the BI identity is rendered (tool rail, app top bar, recents, search) so the
// section reads the same everywhere.

import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';

/** Canonical BI color — matches WorkspaceShell C.bi. Dusty mauve: the accent
 *  of the BI home cards, so rail, top bar and cards all read as one section.
 *  Deliberately desaturated — it stays distinct from Training Studio (#8B5CF6)
 *  and Dashboards (#7c3aed), which are both vivid violets. */
export const BI_COLOR = '#7B6A94';

/** Blueprint icon name for Business Intelligence */
export const BI_ICON = 'predictive-analysis';

/** Section label — the one string every surface should use. */
export const BI_LABEL = 'Business Intelligence Platform';

/**
 * Render the canonical BI icon at the given size.
 *
 * @param size  pixel width/height (default 18)
 * @param color override color (defaults to BI_COLOR)
 */
export function renderBiIcon(size: number = 18, color: string = BI_COLOR) {
  return renderIconByName(BI_ICON, size, color);
}
