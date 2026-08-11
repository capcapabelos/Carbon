// app/(app)/[slug]/notebooks/components/TableOfContentsPanel.tsx
'use client';

import { IconButton } from '@carbon/react';
import { SidePanelClose, SidePanelOpen } from '@carbon/icons-react';
import type { NotebookCell } from '../types';
import styles from '../notebooks.module.css';

interface TableOfContentsPanelProps {
  cells: NotebookCell[];
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onJumpToCell: (cellId: string) => void;
}

export default function TableOfContentsPanel({ cells, collapsed, onToggleCollapsed, onJumpToCell }: TableOfContentsPanelProps) {
  return (
    <div className={`${styles.tocPanel} ${collapsed ? styles.tocPanelCollapsed : ''}`}>
      <div className={styles.tocHeader}>
        {!collapsed && <span className={styles.tocTitle}>Table of contents</span>}
        <IconButton
          kind="ghost"
          size="sm"
          label={collapsed ? 'Expand table of contents' : 'Collapse table of contents'}
          onClick={onToggleCollapsed}
        >
          {collapsed ? <SidePanelOpen size={16} /> : <SidePanelClose size={16} />}
        </IconButton>
      </div>
      {!collapsed && (
        <ul className={styles.tocList}>
          {cells.map((cell, index) => (
            <li key={cell.id}>
              <button type="button" className={styles.tocItem} onClick={() => onJumpToCell(cell.id)}>
                {cell.name || `Cell ${index + 1}`}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
