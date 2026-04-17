// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/newobject/DataSourceStep.tsx — v3
// ═══════════════════════════════════════════════════════════════════
// Step 1: Select a single data source via FileBrowserModal.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useCallback } from 'react';
import styles from '../modelmanager.module.css';
import type { SourceSelection } from './CreateObjectWizard';
import FileBrowserModal from '../FileBrowserModal';
import type { BrowsedItem } from '../FileBrowserModal';
import { renderDatasetIcon } from '@/lib/icons/dataset';

interface DataSourceStepProps {
  value: SourceSelection | null;
  onChange: (val: SourceSelection) => void;
  showTip: boolean;
  onDismissTip: () => void;
  userId: string;
}

export default function DataSourceStep({ value, onChange, showTip, onDismissTip, userId }: DataSourceStepProps) {
  const [showBrowser, setShowBrowser] = useState(false);

  const handleConfirm = useCallback((items: BrowsedItem[]) => {
    if (items.length > 0) {
      const item = items[0];
      onChange({
        sourceId: item.sourceId || item.id,
        sourceName: item.projectName,
        sourceIcon: '',
        sourceService: item.type,
        datasetId: item.id,
        datasetName: item.displayName || item.name,
      });
    }
    setShowBrowser(false);
  }, [onChange]);

  return (
    <>
      <div className={styles.wizStepLabel}>STEP 1</div>
      <h2 className={styles.wizStepTitle}>Object type backing</h2>
      <p className={styles.wizStepDesc}>
        Select a dataset, file, or page that will provide the data for this object type.
      </p>


      {/* Selected source display or Browse button */}
      {value ? (
        <div className={styles.dsSelectedCard}>
          <div className={styles.dsSelectedIcon}>
            {value.sourceService === 'dataset' && renderDatasetIcon(18)}
            {value.sourceService === 'page' && <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="#7c3aed" strokeWidth="1.5"><path d="M11 2H5a1.5 1.5 0 00-1.5 1.5v11A1.5 1.5 0 005 16h8a1.5 1.5 0 001.5-1.5V5.5L11 2z" /><path d="M11 2v4h3.5" /></svg>}
            {value.sourceService === 'file' && <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="var(--ws-text-secondary)" strokeWidth="1.5"><path d="M11 2H5a1.5 1.5 0 00-1.5 1.5v11A1.5 1.5 0 005 16h8a1.5 1.5 0 001.5-1.5V5.5L11 2z" /><path d="M11 2v4h3.5" /></svg>}
          </div>
          <div className={styles.dsSelectedInfo}>
            <span className={styles.dsSelectedName}>{value.datasetName}</span>
            <span className={styles.dsSelectedMeta}>
              {value.sourceService.charAt(0).toUpperCase() + value.sourceService.slice(1)} · {value.sourceName}
            </span>
          </div>
          <button className={styles.dsChangeBtn} onClick={() => setShowBrowser(true)}>
            Change
          </button>
        </div>
      ) : (
        <button className={styles.dsBrowseBtn} onClick={() => setShowBrowser(true)}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
          </svg>
          Browse files and datasets
        </button>
      )}

      {/* File browser modal — restricted to datasets only. The New Object
          Type wizard binds an object type to a single underlying dataset, so
          allowing pages/files (FileBrowserModal's default selectable set)
          would let the user pick something the rest of the wizard can't
          consume. */}
      {showBrowser && (
        <FileBrowserModal
          userId={userId}
          mode="single"
          title="Select a data source"
          confirmLabel="Select"
          selectableTypes={['dataset']}
          onConfirm={handleConfirm}
          onClose={() => setShowBrowser(false)}
        />
      )}
    </>
  );
}
