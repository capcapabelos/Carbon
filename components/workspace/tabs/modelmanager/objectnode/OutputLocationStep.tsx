// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/objectnode/OutputLocationStep.tsx
// ═══════════════════════════════════════════════════════════════════
// Step 3: Name output folder + select project/path for results.
// All detected object types will be saved as items inside this folder.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useCallback } from 'react';
import styles from '../modelmanager.module.css';
import type { OutputConfig } from './AutoDetectWizard';
import ProjectLocationPicker from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import type { LocationSelection } from '@/components/workspace/tabs/projects/ProjectLocationPicker';

interface OutputLocationStepProps {
  config: OutputConfig;
  onChange: (config: OutputConfig) => void;
  userId: string;
}

export default function OutputLocationStep({ config, onChange, userId }: OutputLocationStepProps) {
  const [showPicker, setShowPicker] = useState(false);

  const handleSelect = useCallback((loc: LocationSelection) => {
    onChange({
      ...config,
      projectId: loc.projectId,
      projectName: loc.projectName,
      folderId: loc.folderId,
      folderPath: loc.folderPath,
    });
    setShowPicker(false);
  }, [config, onChange]);

  const hasLocation = config.projectId.length > 0;

  return (
    <>
      <div className={styles.wizStepLabel}>STEP 3</div>
      <h2 className={styles.wizStepTitle}>Output location</h2>
      <p className={styles.wizStepDesc}>
        All detected object types will be saved inside a folder. Name the folder
        and choose where to place it.
      </p>

      {/* Folder name */}
      <div className={styles.defFormGroup}>
        <label className={styles.defFormLabel}>Folder name</label>
        <input
          className={styles.defInput}
          value={config.folderName}
          onChange={e => onChange({ ...config, folderName: e.target.value })}
          placeholder="e.g. Detected Objects"
          autoFocus
          spellCheck={false}
        />
        <span className={styles.adFieldHint}>
          You can rename this later. All object types detected by the AI will appear here.
        </span>
      </div>

      {/* Location picker */}
      <div className={styles.defFormGroup}>
        <label className={styles.defFormLabel}>Save to</label>
        <div className={styles.locationSelector}>
          <div className={styles.locationDisplay}>
            {hasLocation ? (
              <div className={styles.locationSelected}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                  <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
                </svg>
                <span className={styles.locationName}>{config.folderPath || config.projectName}</span>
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
      </div>

      {/* Summary preview */}
      {hasLocation && config.folderName.trim() && (
        <div className={styles.adOutputPreview}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#238551" strokeWidth="2" strokeLinecap="round">
            <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" />
          </svg>
          <span>
            Objects will be saved to <strong>{config.folderPath}/{config.folderName}</strong>
          </span>
        </div>
      )}

      {/* Info */}
      <div className={styles.locationPermissions} style={{ marginTop: hasLocation ? 16 : 0 }}>
        <div className={styles.locationPermissionsHeader}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" />
          </svg>
          What happens next
        </div>
        <div className={styles.locationPermissionsText}>
          The AI will analyze schemas and column structures (not your actual data) to propose object types
          with properties, types, and relationships. You'll review everything before anything is saved.
        </div>
      </div>

      {showPicker && (
        <ProjectLocationPicker
          userId={userId}
          onSelect={handleSelect}
          onClose={() => setShowPicker(false)}
          title="Select location for detected objects"
        />
      )}
    </>
  );
}
