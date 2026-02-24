// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/newobject/SaveLocationStep.tsx — v2
// ═══════════════════════════════════════════════════════════════════
// Step 5: Select project to save this object type and generated actions.
//
// v2 FIX: ProjectLocationPicker rendered via portal-style fixed overlay
//   with z-index: 2000 so it doesn't clip inside the wizard modal.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import styles from '../modelmanager.module.css';
import type { SaveLocation } from './CreateObjectWizard';
import ProjectLocationPicker from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import type { LocationSelection } from '@/components/workspace/tabs/projects/ProjectLocationPicker';

interface SaveLocationStepProps {
  value: SaveLocation | null;
  onChange: (val: SaveLocation) => void;
  userId: string;
}

export default function SaveLocationStep({ value, onChange, userId }: SaveLocationStepProps) {
  const [showPicker, setShowPicker] = useState(false);

  const handleSelect = useCallback((loc: LocationSelection) => {
    onChange({
      projectId: loc.projectId,
      projectName: loc.projectName,
      folderId: loc.folderId,
      folderPath: loc.folderPath,
    });
    setShowPicker(false);
  }, [onChange]);

  // Render picker in a portal to document.body to avoid modal clipping
  const pickerOverlay = showPicker && typeof document !== 'undefined'
    ? createPortal(
        <div style={{ position: 'fixed', inset: 0, zIndex: 2000 }}>
          <ProjectLocationPicker
            userId={userId}
            onSelect={handleSelect}
            onClose={() => setShowPicker(false)}
            title="Select folder for object type"
          />
        </div>,
        document.body,
      )
    : null;

  return (
    <>
      <div className={styles.wizStepLabel}>STEP 5</div>
      <h2 className={styles.wizStepTitle}>Save location</h2>
      <p className={styles.wizStepDesc}>
        Select project to save this object type and generated action types to
      </p>

      {/* Location selector */}
      <div className={styles.locationSelector}>
        <div className={styles.locationDisplay}>
          {value ? (
            <div className={styles.locationSelected}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
              </svg>
              <span className={styles.locationName}>{value.folderPath || value.projectName}</span>
            </div>
          ) : (
            <div className={styles.locationEmpty}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <span>No location selected</span>
            </div>
          )}
        </div>
        <button className={styles.locationBrowseBtn} onClick={() => setShowPicker(true)}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
            <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
          </svg>
          Select folder
        </button>
      </div>

      {/* Permissions info */}
      <div className={styles.locationPermissions}>
        <div className={styles.locationPermissionsHeader}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" />
          </svg>
          Permissions
        </div>
        <div className={styles.locationPermissionsText}>
          The object type will inherit the access permissions of the selected project.
        </div>
      </div>

      {/* Picker rendered in portal — OUTSIDE wizard modal */}
      {pickerOverlay}
    </>
  );
}