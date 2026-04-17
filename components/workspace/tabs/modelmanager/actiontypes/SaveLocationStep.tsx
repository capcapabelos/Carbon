// ═══════════════════════════════════════════════════════════════════
// SaveLocationStep.tsx
// Last step — pick the project / folder this action type is saved in.
// Uses ProjectLocationPicker (the canonical "save here" picker shared
// with NameLocationStep and SyncPanel). FileBrowserModal is a "pick an
// existing file" picker — folders there are navigable, not selectable,
// which is why it looked disabled when used for save-location flow.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import wz from '../modelmanager.module.css';
import ProjectLocationPicker, { type LocationSelection } from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import type { ActionTypeStep1Value } from './ActionTypeStep';

export interface SaveLocation {
  projectId: string;
  projectName: string;
  folderId: string | null;
  folderPath: string;
}

interface Props {
  step1: ActionTypeStep1Value;
  value: SaveLocation | null;
  onChange: (v: SaveLocation | null) => void;
  userId: string;
}

export default function SaveLocationStep({ step1, value, onChange, userId }: Props) {
  const isDelete = step1.kind === 'object' && step1.objectOperation === 'delete';
  const stepNumber = isDelete ? 4 : 5;

  const [showPicker, setShowPicker] = useState(false);

  const handleSelect = useCallback((loc: LocationSelection) => {
    onChange({
      projectId:   loc.projectId,
      projectName: loc.projectName,
      folderId:    loc.folderId,
      folderPath:  loc.folderPath,
    });
    setShowPicker(false);
  }, [onChange]);

  const picker = showPicker && typeof document !== 'undefined'
    ? createPortal(
        <div style={{ position: 'fixed', inset: 0, zIndex: 2000 }}>
          <ProjectLocationPicker
            userId={userId}
            onSelect={handleSelect}
            onClose={() => setShowPicker(false)}
            title="Select folder for this action type"
          />
        </div>,
        document.body,
      )
    : null;

  return (
    <>
      <div className={wz.wizStepLabel}>STEP {stepNumber}</div>
      <h2 className={wz.wizStepTitle}>Save location</h2>
      <p className={wz.wizStepDesc}>
        Choose the project and folder where this action type will be saved
      </p>

      <div className={wz.locationSelector}>
        <div className={wz.locationDisplay}>
          {value ? (
            <div className={wz.locationSelected}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
              </svg>
              <span className={wz.locationName}>{value.folderPath || value.projectName}</span>
            </div>
          ) : (
            <div className={wz.locationEmpty}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <span>No location selected</span>
            </div>
          )}
        </div>
        <button className={wz.locationBrowseBtn} onClick={() => setShowPicker(true)}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
            <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
          </svg>
          Select folder
        </button>
      </div>

      {picker}
    </>
  );
}
