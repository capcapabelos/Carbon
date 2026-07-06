// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/objectnode/SelectDataStep.tsx — v2
// ═══════════════════════════════════════════════════════════════════
// Step 1 (Auto-detect): Multi-select datasets via WarehousePickerModal.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useCallback } from 'react';
import styles from '../modelmanager.module.css';
import type { SelectedDataItem } from './AutoDetectWizard';
import WarehousePickerModal from '@/components/workspace/shared/WarehousePickerModal';
import type { WarehousePick } from '@/components/workspace/shared/WarehousePickerModal';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import FolderChipIcon from '@/components/workspace/shared/FolderChipIcon';

interface SelectDataStepProps {
  selectedItems: SelectedDataItem[];
  onChange: (items: SelectedDataItem[]) => void;
  userId: string;
}

function TypeIcon({ type }: { type: string }) {
  switch (type) {
    case 'dataset':
      return renderDatasetIcon(14);
    case 'page':
      return <svg width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="#2d72d2" strokeWidth="1.5"><rect x="3.5" y="2.5" width="11" height="13" rx="1.5" /><path d="M3.5 7h11" /><path d="M8 7v8.5" /></svg>;
    default:
      return <svg width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="var(--ws-text-secondary)" strokeWidth="1.5"><path d="M11 2H5a1.5 1.5 0 00-1.5 1.5v11A1.5 1.5 0 005 16h8a1.5 1.5 0 001.5-1.5V5.5L11 2z" /><path d="M11 2v4h3.5" /></svg>;
  }
}

export default function SelectDataStep({ selectedItems, onChange, userId }: SelectDataStepProps) {
  const [showBrowser, setShowBrowser] = useState(false);

  const handleConfirm = useCallback((picks: WarehousePick[]) => {
    onChange(picks.map(p => ({
      id: p.id,
      name: p.name,
      displayName: p.displayName,
      type: p.type,
      projectId: '',
      projectName: p.projectName,   // catalog.schema
      sourceId: p.sourceId,          // datasets.id — the facade key
    })));
    setShowBrowser(false);
  }, [onChange]);

  const removeItem = useCallback((id: string) => {
    onChange(selectedItems.filter(s => s.id !== id));
  }, [selectedItems, onChange]);

  // Convert selected items back to picks for the modal's initial selection.
  // WarehousePickerModal keys initialSelection by datasetId; the pills read
  // datasetId / type / displayName, so those are the fields that matter here.
  const initialPicks: WarehousePick[] = selectedItems.map(s => ({
    datasetId: s.sourceId || s.id,
    id: s.id,
    sourceId: s.sourceId || s.id,
    name: s.name,
    displayName: s.displayName || s.name,
    type: 'dataset',
    catalog: '',
    schema: '',
    qualifiedName: s.name,
    projectName: s.projectName || '',
    metadata: null,
  }));

  return (
    <>
      <div className={styles.wizStepLabel}>STEP 1</div>
      <h2 className={styles.wizStepTitle}>Select data to analyze</h2>
      <p className={styles.wizStepDesc}>
        Choose the datasets you want the AI to scan for object types.
        You can select multiple tables across your Warehouse.
      </p>

      {/* Browse button */}
      <button className={styles.dsBrowseBtn} onClick={() => setShowBrowser(true)}>
        <FolderChipIcon size={16} />
        {selectedItems.length > 0 ? 'Add or remove datasets' : 'Select datasets from the Warehouse'}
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

      {/* Warehouse picker modal */}
      {showBrowser && (
        <WarehousePickerModal
          mode="multi"
          title="Select datasets to analyze"
          confirmLabel="Confirm selection"
          selectableTypes={['dataset']}
          initialSelection={initialPicks}
          onConfirm={handleConfirm}
          onClose={() => setShowBrowser(false)}
        />
      )}
    </>
  );
}
