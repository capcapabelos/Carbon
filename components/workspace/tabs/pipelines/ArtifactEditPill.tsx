'use client';

// components/workspace/tabs/pipelines/ArtifactEditPill.tsx
// ═══════════════════════════════════════════════════════════════════
// Small floating "Edit" affordance rendered below an artifact card
// when its hover island is open. Replaces the legacy blue "Open"
// chip that lived inside the artifact's top-right corner — the new
// affordance is consistent across every editable artefact
// (transform / split / join + the three output kinds), and surfaces
// only when the user has explicitly clicked the node (no hover-popup
// noise on the canvas).
//
// The component is a "dumb" button: the caller decides what clicking
// it does (open the corresponding editor) by wiring `onClick`.
// ═══════════════════════════════════════════════════════════════════

import React from 'react';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import styles from './pipelineCanvas.module.css';

interface Props {
  onClick: () => void;
  /** Optional label override. Defaults to "Edit". */
  label?: string;
  /** Reserved for output kinds that don't yet have a builder — when
   *  true, the pill renders disabled (no click handler fires). The
   *  caller is responsible for deciding when to hide vs disable; the
   *  default behaviour is to render. */
  disabled?: boolean;
}

export default function ArtifactEditPill({ onClick, label = 'Edit', disabled }: Props) {
  return (
    <button
      type="button"
      // `nodrag nopan` keep ReactFlow from treating a press on the pill
      // as a node-drag / pane-pan, so the click reliably reaches the
      // handler instead of being swallowed by the canvas interaction
      // layer. Pointer-down is stopped for the same reason.
      className={`${styles.artifactEditPill} nodrag nopan`}
      // Marker for the canvas's document-level mousedown listener, which
      // keeps the hover-island open for clicks inside a `[data-hover-island]`
      // element. WITHOUT it, pressing the pill closes the island and
      // unmounts this button before `onClick` fires — so the editor never
      // opens (single-click Edit looks dead while double-click still works).
      data-hover-island
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => { e.stopPropagation(); if (!disabled) onClick(); }}
      disabled={disabled}
      title={disabled ? 'Editor not available yet' : `${label} this artifact`}
    >
      {renderIconByName('edit', 12, 'currentColor')}
      <span>{label}</span>
    </button>
  );
}
