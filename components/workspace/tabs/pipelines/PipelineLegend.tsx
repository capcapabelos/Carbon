'use client';

// Compact "Legend" panel for the pipeline canvas — collapsed pill / expanded
// color-group editor. Shares the ColorGroup data model with the graph editor.

import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Plus } from 'lucide-react';
import type { ColorGroup } from '@/components/workspace/tabs/node/graph/ColorGroupEditor';
import styles from './pipelineLegend.module.css';

export type { ColorGroup };

const LEGEND_PALETTE = [
  '#d9822b', '#2d72d2', '#15803d', '#8b5cf6',
  '#db2777', '#0891b2', '#ca8a04', '#dc2626',
];

interface Props {
  groups: ColorGroup[];
  onChange: (groups: ColorGroup[]) => void;
  activeGroupId: string | null;
  onActivatePaint: (groupId: string | null) => void;
}

export default function PipelineLegend({ groups, onChange, activeGroupId, onActivatePaint }: Props) {
  const [expanded, setExpanded] = useState(false);

  const addColor = () => {
    const color = LEGEND_PALETTE[groups.length % LEGEND_PALETTE.length];
    onChange([...groups, { id: `cg-${Date.now()}-${groups.length + 1}`, name: 'New color', color, nodeIds: [] }]);
  };

  if (!expanded) {
    return (
      <button type="button" className={styles.pill} onClick={() => setExpanded(true)}>
        <span className={styles.title}>Legend</span>
        <ChevronDown size={14} className={styles.caret} />
      </button>
    );
  }

  return (
    <div className={styles.panel}>
      <div className={styles.header}>
        <span className={styles.title}>Legend</span>
        <button type="button" className={styles.collapseBtn} onClick={() => setExpanded(false)} aria-label="Collapse">
          <ChevronUp size={14} />
        </button>
      </div>
      <div className={styles.body}>
        {groups.map((g) => {
          const active = activeGroupId === g.id;
          return (
            <button
              key={g.id}
              type="button"
              className={`${styles.chip} ${active ? styles.chipActive : ''}`}
              onClick={() => onActivatePaint(active ? null : g.id)}
              title={active ? 'Stop painting' : 'Paint nodes with this color'}
            >
              <span className={styles.chipSwatch} style={{ background: g.color }} />
              <span className={styles.chipName}>{g.name}</span>
              <span className={styles.chipCount}>({g.nodeIds.length})</span>
            </button>
          );
        })}
        <button type="button" className={styles.addBtn} onClick={addColor}>
          <Plus size={14} />
          <span>Add color</span>
        </button>
      </div>
    </div>
  );
}
