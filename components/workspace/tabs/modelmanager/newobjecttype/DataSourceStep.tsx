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
import FolderChipIcon from '@/components/workspace/shared/FolderChipIcon';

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
            {value.sourceService === 'page' && <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="#2d72d2" strokeWidth="1.5"><rect x="3.5" y="2.5" width="11" height="13" rx="1.5" /><path d="M3.5 7h11" /><path d="M8 7v8.5" /></svg>}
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
          <FolderChipIcon size={16} />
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
          blockNonOntologyDatasets
          onConfirm={handleConfirm}
          onClose={() => setShowBrowser(false)}
        />
      )}
    </>
  );
}
