// lib/icons/dataset.ts
// Canonical dataset icon — single source of truth.
// Uses the Blueprint "th" icon (table/grid) with the in-suite green color.
//
// Import this wherever you need to render a dataset icon instead of
// hard-coding SVGs or ad-hoc colors.

import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';

/** Canonical dataset color — matches storely-insuite.datasetPipeline */
export const DATASET_COLOR = '#2D8659';

/** Blueprint icon name for datasets */
export const DATASET_ICON = 'th';

/**
 * Render the canonical dataset icon at the given size.
 *
 * @param size  pixel width/height (default 18)
 * @param color override color (defaults to DATASET_COLOR)
 */
export function renderDatasetIcon(size: number = 18, color: string = DATASET_COLOR) {
  return renderIconByName(DATASET_ICON, size, color);
}
