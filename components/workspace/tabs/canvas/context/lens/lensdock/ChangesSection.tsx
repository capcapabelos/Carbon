// ═══════════════════════════════════════════════════════════════════
// lensdock/ChangesSection.tsx — "What changed?"
//
// Diff since last projection. Health drops, new anomalies, risk shifts.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect, useCallback } from 'react';
import type { DiffChange } from './types';
import styles from './LensDock.module.css';

interface ChangesSectionProps {
  userId: string;
  lensId: string;
  isActive: boolean;
  onChangesLoaded?: (hasChanges: boolean) => void;
}

export default function ChangesSection({
  userId,
  lensId,
  isActive,
  onChangesLoaded,
}: ChangesSectionProps) {
  const [changes, setChanges] = useState<DiffChange[]>([]);
  const [loading, setLoading] = useState(false);

  const loadChanges = useCallback(async () => {
    if (!lensId || !userId) return;
    setLoading(true);
    try {
      const res = await fetch('/api/model/lens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, action: 'diff', lensId }),
      });
      const data = await res.json();
      setChanges(data.changes || []);
      onChangesLoaded?.(data.hasChanges || false);
    } catch (err) {
      console.error('[ChangesSection] error:', err);
    } finally {
      setLoading(false);
    }
  }, [lensId, userId, onChangesLoaded]);

  useEffect(() => {
    if (isActive) loadChanges();
  }, [isActive, loadChanges]);

  if (!isActive) return null;

  if (loading) {
    return (
      <div className={styles.loading}>
        <div className={styles.spinner} />
        <span className={styles.loadingText}>Checking for changes...</span>
      </div>
    );
  }

  if (changes.length === 0) {
    return (
      <div className={styles.empty}>
        <span className={styles.emptyIcon}>✓</span>
        <span className={styles.emptyText}>
          No changes since last projection. Your lens is up to date.
        </span>
      </div>
    );
  }

  return (
    <div className={styles.changesGrid}>
      {changes.map((c, i) => (
        <div key={i} className={styles.changeCard}>
          <span className={`${styles.changeDot} ${
            c.severity === 'critical' ? styles.changeDotCrit :
            c.severity === 'warning' ? styles.changeDotWarn :
            styles.changeDotInfo
          }`} />
          <div className={styles.changeContent}>
            <div className={styles.changeType}>{c.typeName}</div>
            <div className={styles.changeDesc}>{c.description}</div>
            {c.before !== undefined && c.after !== undefined && (
              <div className={styles.changeValues}>
                <span className={styles.changeOld}>
                  {typeof c.before === 'number' ? (c.before * 100).toFixed(0) + '%' : c.before}
                </span>
                <span className={styles.changeArrow}>→</span>
                <span className={styles.changeNew}>
                  {typeof c.after === 'number' ? (c.after * 100).toFixed(0) + '%' : c.after}
                </span>
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}