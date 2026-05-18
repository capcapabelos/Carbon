'use client';

import React from 'react';
import { X } from 'lucide-react';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import styles from './pipelineJoinPrompt.module.css';

export interface JoinDatasetEntry {
  id: string;
  display: string;
}

interface Props {
  left: JoinDatasetEntry;
  right: JoinDatasetEntry | null;
  onStart: () => void;
  onClose: () => void;
}

export default function PipelineJoinPrompt({ left, right, onStart, onClose }: Props) {
  const enabled = !!right;

  return (
    <div className={styles.root} role="status" aria-live="polite">
      <div className={styles.body}>
        <p className={styles.text}>
          Select another table on the graph to start configuring the join.
        </p>
        <div className={styles.tables}>
          <div className={styles.tableRow}>
            <span className={styles.tableLabel}>Left:</span>
            <span className={styles.chip} title={left.display}>
              <span className={styles.chipIcon}>{renderDatasetIcon(12)}</span>
              <span className={styles.chipName}>{left.display}</span>
            </span>
          </div>
          <div className={styles.tableRow}>
            <span className={styles.tableLabel}>Right:</span>
            {right ? (
              <span className={styles.chip} title={right.display}>
                <span className={styles.chipIcon}>{renderDatasetIcon(12)}</span>
                <span className={styles.chipName}>{right.display}</span>
              </span>
            ) : (
              <span className={styles.placeholder}>Select on graph</span>
            )}
          </div>
        </div>
      </div>
      <div className={styles.actions}>
        <button
          type="button"
          className={`${styles.startBtn} ${enabled ? styles.startBtnEnabled : ''}`}
          disabled={!enabled}
          onClick={enabled ? onStart : undefined}
        >
          Start
        </button>
        <button type="button" className={styles.closeBtn} onClick={onClose} aria-label="Cancel join">
          <X size={14} />
        </button>
      </div>
    </div>
  );
}
