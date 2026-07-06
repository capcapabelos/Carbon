// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/newobject/DataSourceStep.tsx — v3
// ═══════════════════════════════════════════════════════════════════
// Step 1: Select a single data source. The Warehouse picker itself is
// owned and rendered by the wizard (CreateObjectWizard) — this step just
// asks the wizard to open it via `onBrowse`. The picker layers on top of
// the still-mounted wizard, matching CreateLinkTypeWizard's join-table
// FileBrowserModal popup.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import styles from '../modelmanager.module.css';
import type { SourceSelection } from './CreateObjectWizard';
import { renderDatasetIcon } from '@/lib/icons/dataset';

interface DataSourceStepProps {
  value: SourceSelection | null;
  onBrowse: () => void;
}

export default function DataSourceStep({ value, onBrowse }: DataSourceStepProps) {
  return (
    <>
      <div className={styles.wizStepLabel}>STEP 1</div>
      <h2 className={styles.wizStepTitle}>Object type backing</h2>
      <p className={styles.wizStepDesc}>
        Select a source of data for this object type.
      </p>

      {/* Selected source display or Browse button */}
      {value ? (
        <div className={styles.dsSelectedCard}>
          <div className={styles.dsSelectedIcon}>
            {value.sourceService === 'dataset' && renderDatasetIcon(18)}
            {value.sourceService === 'page' && <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="#2d72d2" strokeWidth="1.5"><rect x="3.5" y="2.5" width="11" height="13" rx="1.5" /><path d="M3.5 7h11" /><path d="M8 7v8.5" /></svg>}
            {value.sourceService === 'file' && <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="var(--ws-text-secondary)" strokeWidth="1.5"><path d="M11 2H5a1.5 1.5 0 00-1.5 1.5v11A1.5 1.5 0 005 16h8a1.5 1.5 0 001.5-1.5V5.5L11 2z" /><path d="M11 2v4h3.5" /></svg>}
          </div>
          <div className={styles.dsSelectedInfo}>
            <span className={styles.dsSelectedName}>{value.datasetName}</span>
            <span className={styles.dsSelectedMeta}>
              {value.sourceService.charAt(0).toUpperCase() + value.sourceService.slice(1)} · {value.sourceName}
            </span>
          </div>
          <button className={styles.dsChangeBtn} onClick={onBrowse}>
            Change
          </button>
        </div>
      ) : (
        <button className={styles.dsBrowseBtn} onClick={onBrowse}>
          {renderDatasetIcon(16)}
          Select dataset
        </button>
      )}
    </>
  );
}
