// components/workspace/tabs/pipelines/rightRail/artifactGlyph.tsx
// Shared glyph rendering + kind labels for the rail panels that list
// canvas artifacts (Search, File-tree). The per-node icon/colour now
// rides on the projection itself (PipelineSearchNode.icon/color/logo),
// resolved by the canvas to match the node's real on-canvas glyph
// (kind + deploy status + custom output icons). This module just renders
// it + maps a variant to its human label for the Search "kind" chip.

import { renderIconByName } from '../../modelmanager/objecttype/IconColorPicker';
import type { PipelineSearchNode, PipelineSearchVariant } from '../pipelineCanvasContext';

export const VARIANT_LABEL: Record<PipelineSearchVariant, string> = {
  dataset:   'Dataset',
  source:    'Source',
  media_set: 'Media set',
  split:     'Split',
  transform: 'Transform',
  join:      'Join',
  model:     'Model',
  output:    'Output',
};

/** Render an artifact's glyph at `size`px — a brand logo image for
 *  source nodes, otherwise the Blueprint icon in the node's colour. */
export function renderArtifactGlyph(
  node: Pick<PipelineSearchNode, 'icon' | 'color' | 'logo' | 'label'>,
  size: number,
) {
  if (node.logo) {
    return (
      <img
        src={node.logo}
        alt=""
        width={size}
        height={size}
        style={{ objectFit: 'contain', borderRadius: 2 }}
      />
    );
  }
  return renderIconByName(node.icon, size, node.color);
}
