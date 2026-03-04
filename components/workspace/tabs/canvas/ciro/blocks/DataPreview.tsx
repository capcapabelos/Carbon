// blocks/DataPreview.tsx — Data transformation preview + rollback
// Shows before/after samples when data_transformation runs.
// Rollback button when rollbackCypher is available.
'use client';

import React, { useState, useCallback } from 'react';
import styles from './blocks.module.css';

interface DataPreviewProps {
  title: string;
  samples: Array<{ before: any; after: any }>;
  totalProcessed?: number;
  totalSelected?: number;
  rollbackAvailable?: boolean;
  onRollback?: () => Promise<boolean>;
}

export default function DataPreview({
  title, samples, totalProcessed, totalSelected,
  rollbackAvailable, onRollback,
}: DataPreviewProps) {
  const [rolling, setRolling] = useState(false);
  const [rolledBack, setRolledBack] = useState(false);

  const handleRollback = useCallback(async () => {
    if (!onRollback) return;
    setRolling(true);
    const ok = await onRollback();
    setRolling(false);
    if (ok) setRolledBack(true);
  }, [onRollback]);

  return (
    <div className={styles.dataPreview}>
      <div className={styles.dataPreviewHeader}>
        <span className={styles.dataPreviewIcon}>⇄</span>
        <span className={styles.dataPreviewTitle}>{title}</span>
        {totalProcessed != null && totalSelected != null && (
          <span className={styles.dataPreviewCount}>
            {totalProcessed}/{totalSelected}
          </span>
        )}
      </div>

      {samples.length > 0 && (
        <div className={styles.dataPreviewTable}>
          <div className={styles.dataPreviewTableHead}>
            <span>Before</span>
            <span></span>
            <span>After</span>
          </div>
          {samples.map((s, i) => (
            <div key={i} className={styles.dataPreviewRow}>
              <span className={styles.dataPreviewOld}>
                {typeof s.before === 'object' ? JSON.stringify(s.before) : String(s.before ?? '—')}
              </span>
              <span className={styles.dataPreviewArrow}>→</span>
              <span className={styles.dataPreviewNew}>
                {typeof s.after === 'object' ? JSON.stringify(s.after) : String(s.after ?? '—')}
              </span>
            </div>
          ))}
        </div>
      )}

      {rollbackAvailable && !rolledBack && (
        <button
          className={styles.rollbackBtn}
          onClick={handleRollback}
          disabled={rolling}
        >
          {rolling ? 'Rolling back…' : '↩ Rollback'}
        </button>
      )}

      {rolledBack && (
        <div className={styles.rollbackDone}>↩ Rolled back successfully</div>
      )}
    </div>
  );
}