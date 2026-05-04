// components/workspace/tabs/jupyter/side-panel/ObjectTypesPanel.tsx
//
// Notebook side-panel: Object types. Placeholder for now — the next
// iteration will list workspace object types and let the user pull
// their schemas into the notebook.

'use client';

import React from 'react';
import { Box } from 'lucide-react';
import sp from './sidePanel.module.css';
import type { RailPanelBodyProps } from './panels';

export default function ObjectTypesPanel(_props: RailPanelBodyProps) {
  return (
    <div className={sp.tabRoot}>
      <div className={sp.empty}>
        <span className={sp.emptyIcon}>
          <Box size={26} />
        </span>
        <p className={sp.emptyText}>Object types — coming soon</p>
        <p className={sp.emptyHint}>
          Reference object types from the workspace ontology with their
          full schema available inside the notebook.
        </p>
      </div>
    </div>
  );
}
