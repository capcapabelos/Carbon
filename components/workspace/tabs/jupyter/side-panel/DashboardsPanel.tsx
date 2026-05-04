// components/workspace/tabs/jupyter/side-panel/DashboardsPanel.tsx
//
// Notebook side-panel: Dashboards. Placeholder for now — the next
// iteration will let the user pull rendered dashboards or single
// widgets into the notebook for inline display.

'use client';

import React from 'react';
import { LayoutGrid } from 'lucide-react';
import sp from './sidePanel.module.css';
import type { RailPanelBodyProps } from './panels';

export default function DashboardsPanel(_props: RailPanelBodyProps) {
  return (
    <div className={sp.tabRoot}>
      <div className={sp.empty}>
        <span className={sp.emptyIcon}>
          <LayoutGrid size={26} />
        </span>
        <p className={sp.emptyText}>Dashboards — coming soon</p>
        <p className={sp.emptyHint}>
          Embed live dashboards or individual widgets directly in the
          notebook output.
        </p>
      </div>
    </div>
  );
}
