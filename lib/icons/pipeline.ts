// lib/icons/pipeline.ts
// Canonical pipeline icon — single source of truth.
// Uses the Blueprint "flow-branch" icon with the in-suite pipeline blue.
//
// Mirrors lib/icons/dataset.ts for consistency. Import this wherever a
// pipeline icon is needed instead of hard-coding SVGs or ad-hoc colors.

import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';

/** Canonical pipeline color — matches WorkspaceShell C.pipelines */
export const PIPELINE_COLOR = '#3b82f6';

/** Blueprint icon name for pipelines */
export const PIPELINE_ICON = 'flow-branch';

/**
 * Render the canonical pipeline icon at the given size.
 *
 * @param size  pixel width/height (default 18)
 * @param color override color (defaults to PIPELINE_COLOR)
 */
export function renderPipelineIcon(size: number = 18, color: string = PIPELINE_COLOR) {
  return renderIconByName(PIPELINE_ICON, size, color);
}
