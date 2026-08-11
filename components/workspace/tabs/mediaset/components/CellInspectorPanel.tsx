// components/workspace/tabs/mediaset/components/CellInspectorPanel.tsx
// The "View cell content" slide-out — an absolute overlay sliding in from
// the right, same translateX+opacity choreography the legacy view used
// (kept mounted through the exit so the collapse animates). Carbon Layer
// + IconButton chrome around a plain <pre> — content can be arbitrary
// cell text, not something to run through a renderer.
'use client';

import { Layer, IconButton } from '@carbon/react';
import { Close } from '@carbon/icons-react';
import styles from '../dataAssetView.module.css';

interface CellInspectorPanelProps {
  row: number;
  column: string;
  value: unknown;
  open: boolean;
  onClose: () => void;
}

export default function CellInspectorPanel({ row, column, value, open, onClose }: CellInspectorPanelProps) {
  return (
    <Layer>
      <aside className={`${styles.inspectorPane} ${open ? styles.inspectorPaneOpen : ''}`}>
        <header className={styles.inspectorHeader}>
          <span className={styles.inspectorRow}>Row {row}</span>
          <span className={styles.inspectorColumn} title={column}>{column}</span>
          <IconButton kind="ghost" size="sm" label="Close" onClick={onClose}>
            <Close size={16} />
          </IconButton>
        </header>
        <pre className={styles.inspectorContent}>{value == null ? '' : String(value)}</pre>
      </aside>
    </Layer>
  );
}
