// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/objectnode/SelectDataStep.tsx — v2
// ═══════════════════════════════════════════════════════════════════
// Step 1 (Auto-detect): Multi-select data via FileBrowserModal.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useCallback } from 'react';
import styles from '../modelmanager.module.css';
import type { SelectedDataItem } from './AutoDetectWizard';
import FileBrowserModal from '../FileBrowserModal';
import type { BrowsedItem } from '../FileBrowserModal';

interface SelectDataStepProps {
  selectedItems: SelectedDataItem[];
  onChange: (items: SelectedDataItem[]) => void;
  userId: string;
}

function TypeIcon({ type }: { type: string }) {
  switch (type) {
    case 'dataset':
      return <svg width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="#238551" strokeWidth="1.5"><rect x="2" y="3" width="14" height="12" rx="2" /><path d="M2 7h14M2 11h14M7 3v12" /></svg>;
    case 'page':
      return <svg width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="#7c3aed" strokeWidth="1.5"><path d="M11 2H5a1.5 1.5 0 00-1.5 1.5v11A1.5 1.5 0 005 16h8a1.5 1.5 0 001.5-1.5V5.5L11 2z" /><path d="M11 2v4h3.5" /></svg>;
    default:
      return <svg width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="var(--ws-text-secondary)" strokeWidth="1.5"><path d="M11 2H5a1.5 1.5 0 00-1.5 1.5v11A1.5 1.5 0 005 16h8a1.5 1.5 0 001.5-1.5V5.5L11 2z" /><path d="M11 2v4h3.5" /></svg>;
  }
}

export default function SelectDataStep({ selectedItems, onChange, userId }: SelectDataStepProps) {
  const [showBrowser, setShowBrowser] = useState(false);

  const handleConfirm = useCallback((items: BrowsedItem[]) => {
    onChange(items.map(i => ({
      id: i.id,
      name: i.name,
      displayName: i.displayName || i.name,
      type: i.type,
      projectId: i.projectId,
      projectName: i.projectName,
      sourceId: i.sourceId,
    })));
    setShowBrowser(false);
  }, [onChange]);

  const removeItem = useCallback((id: string) => {
    onChange(selectedItems.filter(s => s.id !== id));
  }, [selectedItems, onChange]);

  // Convert for initial selection
  const asBrowsed: BrowsedItem[] = selectedItems.map(s => ({
    id: s.id, name: s.name, displayName: s.displayName, type: s.type,
    projectId: s.projectId, projectName: s.projectName, sourceId: s.sourceId,
  }));

  return (
    <>
      <div className={styles.wizStepLabel}>STEP 1</div>
      <h2 className={styles.wizStepTitle}>Select data to analyze</h2>
      <p className={styles.wizStepDesc}>
        Choose the datasets, files, and pages you want the AI to scan for object types.
        You can select multiple items across different projects.
      </p>

      {/* Browse button */}
      <button className={styles.dsBrowseBtn} onClick={() => setShowBrowser(true)}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
        </svg>
        {selectedItems.length > 0 ? 'Add or remove sources' : 'Browse files and datasets'}
      </button>

      {/* Selected items list */}
      {selectedItems.length > 0 && (
        <div className={styles.adSelectedList}>
          <div className={styles.adSelectedListHeader}>
            <span>{selectedItems.length} source{selectedItems.length !== 1 ? 's' : ''} selected</span>
          </div>
          {selectedItems.map(item => (
            <div key={item.id} className={styles.adSelectedRow}>
              <TypeIcon type={item.type} />
              <div className={styles.adSelectedRowInfo}>
                <span className={styles.adSelectedRowName}>{item.displayName || item.name}</span>
                <span className={styles.adSelectedRowMeta}>
                  {item.type.charAt(0).toUpperCase() + item.type.slice(1)} · {item.projectName}
                </span>
              </div>
              <button className={styles.adSelectedRowRemove} onClick={() => removeItem(item.id)}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>
          ))}
        </div>
      )}

      {/* File browser modal */}
      {showBrowser && (
        <FileBrowserModal
          userId={userId}
          mode="multi"
          title="Select data sources"
          confirmLabel="Confirm selection"
          initialSelection={asBrowsed}
          onConfirm={handleConfirm}
          onClose={() => setShowBrowser(false)}
        />
      )}
    </>
  );
}