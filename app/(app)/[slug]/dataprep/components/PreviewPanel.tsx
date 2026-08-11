// app/(app)/[slug]/dataprep/components/PreviewPanel.tsx
// Bottom collapsible strip. Visual only — no execution engine behind this
// yet, so an expanded panel shows a skeleton in place of real sample rows.

'use client';

import { ChevronUp, ChevronDown } from '@carbon/icons-react';
import { SkeletonText } from '@carbon/react';
import type { PrepNode } from '../types';
import { OPERATOR_BY_ID } from '../operators';
import styles from '../dataprep.module.css';

interface PreviewPanelProps {
  expanded: boolean;
  onToggle: () => void;
  selectedNode: PrepNode | null;
}

export default function PreviewPanel({ expanded, onToggle, selectedNode }: PreviewPanelProps) {
  const op = selectedNode ? OPERATOR_BY_ID[selectedNode.operatorId] : null;

  return (
    <div className={`${styles.previewPanel} ${expanded ? styles.previewPanelExpanded : ''}`}>
      <button type="button" className={styles.previewHeader} onClick={onToggle}>
        {expanded ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
        <span className={styles.previewTitle}>Preview</span>
        {selectedNode && <span className={styles.previewSubject}>{selectedNode.label}</span>}
      </button>

      {expanded && (
        <div className={styles.previewBody}>
          {!selectedNode ? (
            <p className={styles.previewHint}>Select a node to preview its output here.</p>
          ) : (
            <div className={styles.previewSkeleton}>
              <div className={styles.previewSkeletonHeader}>
                {op && (
                  <span className={styles.previewSkeletonIcon} style={{ background: op.color }}>
                    <op.icon size={12} />
                  </span>
                )}
                <span>{selectedNode.label} · output preview</span>
              </div>
              <SkeletonText paragraph lineCount={3} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
