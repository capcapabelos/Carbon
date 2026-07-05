// lib/icons/dataset.ts
// Canonical dataset icon — single source of truth.
// Uses the Blueprint "th" icon (table/grid) with the in-suite green color.
//
// Import this wherever you need to render a dataset icon instead of
// hard-coding SVGs or ad-hoc colors.

import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';

/** Canonical dataset color — matches node-insuite.datasetPipeline */
export const DATASET_COLOR = '#2D8659';

/** Muted grey for INTERMEDIATE (utilitarian) datasets — Blueprint gray4.
 *  Same `th` glyph, drained of the green so it reads as pipeline
 *  scaffolding rather than a deliberate artifact. What counts as
 *  intermediate is decided in lib/datasets/intermediate.ts (the SSOT). */
export const INTERMEDIATE_DATASET_COLOR = '#8A9BA8';

/** Translucent grey for the intermediate icon compartment / chip bg. */
export const INTERMEDIATE_DATASET_TINT = 'rgba(138, 155, 168, 0.12)';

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

/**
 * Render the canonical dataset icon, greyed when intermediate. Convenience
 * for surfaces that already know the intermediacy and just want the right
 * colour without restating it.
 */
export function renderDatasetIconFor(intermediate: boolean, size: number = 18) {
  return renderIconByName(DATASET_ICON, size, intermediate ? INTERMEDIATE_DATASET_COLOR : DATASET_COLOR);
}
