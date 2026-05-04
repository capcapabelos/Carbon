// components/workspace/tabs/jupyter/side-panel/SidePanel.tsx
//
// Container for the notebook side-panel. Owns:
//   • the slide-in/out animation (driven by `width` so the iframe
//     under it reflows smoothly with a Fluent ease-out cubic)
//   • the chrome (header with title + close button)
//   • mounting the right body component for the active panel id
//
// The body itself is a sub-component (DatasetsPanel /
// ObjectTypesPanel / DashboardsPanel) — see panels.tsx. The container
// stays mounted at all times so the close animation can run; the
// body is mounted only while a panel is active so each tab gets a
// fresh state on (re)open.

'use client';

import React from 'react';
import { X } from 'lucide-react';
import { getRailPanel, type RailPanelId } from './panels';
import sp from './sidePanel.module.css';

interface SidePanelProps {
  activePanel: RailPanelId | null;
  notebookId: string;
  onClose: () => void;
}

export default function SidePanel({ activePanel, notebookId, onClose }: SidePanelProps) {
  const def = getRailPanel(activePanel);
  const open = def !== null;
  const Body = def?.Body;

  return (
    <aside
      className={open ? sp.panelOpen : sp.panel}
      aria-hidden={!open}
    >
      <div className={sp.inner}>
        <header className={sp.header}>
          <span className={sp.title}>{def?.label ?? ''}</span>
          <button
            type="button"
            className={sp.close}
            onClick={onClose}
            aria-label="Close panel"
            tabIndex={open ? 0 : -1}
          >
            <X size={14} />
          </button>
        </header>
        <div className={sp.body}>
          {Body && <Body notebookId={notebookId} />}
        </div>
      </div>
    </aside>
  );
}
