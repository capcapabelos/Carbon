// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/objecttype/ExtractObjectsWizard.tsx — v5
// 2-step wizard:
//   Step 1: Select data sources (FileBrowserModal)
//   Step 2: Output location — folder name + project/path (ProjectLocationPicker)
// Extract button blocked until both complete.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import styles from './objecttype.module.css';
import wizStyles from '../modelmanager.module.css';
import FileBrowserModal, { type BrowsedItem } from '../FileBrowserModal';
import ProjectLocationPicker from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import type { LocationSelection } from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import ExtractionProgress from './ExtractionProgress';
import ReviewExtractedStep from './ReviewExtractedStep';

// ════════════════════════════════════════════════════
// TYPES
// ════════════════════════════════════════════════════

interface ExtractionResult {
  objectsCreated: number;
  objectsMerged: number;
  linksCreated: number;
  objects: Array<{ id: string; name: string; isNew: boolean }>;
  errors: string[];
}

type WizardStep = 'sources' | 'output' | 'extracting' | 'review';

interface Props {
  objectTypeId: string;
  objectTypeName: string;
  userId: string;
  onClose: () => void;
  onComplete: () => void;
}

// ════════════════════════════════════════════════════
// ICONS
// ════════════════════════════════════════════════════

function TypeIcon({ type }: { type: string }) {
  switch (type) {
    case 'dataset':
      return <svg width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="#238551" strokeWidth="1.4"><rect x="2" y="3" width="14" height="12" rx="2" /><path d="M2 7h14M2 11h14M7 3v12" /></svg>;
    case 'page':
      return <svg width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="#7c3aed" strokeWidth="1.4"><path d="M11 2H5a1.5 1.5 0 00-1.5 1.5v11A1.5 1.5 0 005 16h8a1.5 1.5 0 001.5-1.5V5.5L11 2z" /><path d="M11 2v4h3.5" /></svg>;
    default:
      return <svg width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="#57606a" strokeWidth="1.4"><path d="M11 2H5a1.5 1.5 0 00-1.5 1.5v11A1.5 1.5 0 005 16h8a1.5 1.5 0 001.5-1.5V5.5L11 2z" /><path d="M11 2v4h3.5" /></svg>;
  }
}

// ════════════════════════════════════════════════════
// COMPONENT
// ════════════════════════════════════════════════════

export default function ExtractObjectsWizard({
  objectTypeId,
  objectTypeName,
  userId,
  onClose,
  onComplete,
}: Props) {
  const [step, setStep] = useState<WizardStep>('sources');

  // ── Step 1: Sources ──
  const [selectedSources, setSelectedSources] = useState<BrowsedItem[]>([]);
  const [showSourceBrowser, setShowSourceBrowser] = useState(false);

  // ── Step 2: Output ──
  const [folderName, setFolderName] = useState(`${objectTypeName} Objects`);
  const [projectId, setProjectId] = useState('');
  const [projectName, setProjectName] = useState('');
  const [folderId, setFolderId] = useState<string | null>(null);
  const [folderPath, setFolderPath] = useState('');
  const [showLocationPicker, setShowLocationPicker] = useState(false);

  // ── Extraction ──
  const [jobId, setJobId] = useState<string | null>(null);
  const [result, setResult] = useState<ExtractionResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  // ── Derived ──
  const hasSources = selectedSources.length > 0;
  const hasLocation = projectId.length > 0;
  const hasFolderName = folderName.trim().length > 0;
  const canExtract = hasSources && hasLocation && hasFolderName;
  const currentStepIndex = step === 'sources' ? 0 : step === 'output' ? 1 : -1;

  // ── Source handlers ──
  const handleSourceConfirm = useCallback((items: BrowsedItem[]) => {
    setSelectedSources(items);
    setShowSourceBrowser(false);
  }, []);

  const removeSource = (id: string) => {
    setSelectedSources(prev => prev.filter(s => s.id !== id));
  };

  // ── Location handler ──
  const handleLocationSelect = useCallback((loc: LocationSelection) => {
    setProjectId(loc.projectId);
    setProjectName(loc.projectName);
    setFolderId(loc.folderId);
    setFolderPath(loc.folderPath);
    setShowLocationPicker(false);
  }, []);

  // ── Start extraction ──
  const handleStartExtraction = useCallback(async () => {
    if (!canExtract) return;
    setStarting(true);
    setError(null);

    try {
      const datasetIds = selectedSources.map(s => s.id);

      const res = await fetch('/api/model/objects/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          objectTypeId,
          datasetIds,
          userId,
          saveLocation: {
            projectId,
            projectName,
            folderId,
            folderName: folderName.trim(),
          },
        }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to start extraction');
      }

      const data = await res.json();
      setJobId(data.jobId);
      setStep('extracting');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setStarting(false);
    }
  }, [objectTypeId, selectedSources, userId, canExtract, projectId, projectName, folderId, folderName]);

  const handleExtractionComplete = useCallback((res: ExtractionResult) => {
    setResult(res);
    setStep('review');
  }, []);

  const handleExtractionError = useCallback((errMsg: string) => {
    setError(errMsg);
    setStep('output');
  }, []);

  const handleOverlayClick = (e: React.MouseEvent) => {
    if (e.target === e.currentTarget && step !== 'extracting') onClose();
  };

  // ════════════════════════════════════════════════════
  // STEP INDICATORS
  // ════════════════════════════════════════════════════

  const steps = [
    { label: 'Data sources', done: hasSources },
    { label: 'Output location', done: hasLocation && hasFolderName },
  ];

  // ════════════════════════════════════════════════════
  // RENDER
  // ════════════════════════════════════════════════════

  return (
    <>
      <div className={styles.wizOverlay} onClick={handleOverlayClick}>
        <div className={styles.wizModal} style={step === 'review' ? { maxWidth: 700 } : undefined}>

          {/* ── Header ── */}
          <div className={styles.wizHeader}>
            <div>
              <div className={styles.wizTitle}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <path d="M12 2l1.09 3.41L16 4l-1.41 2.91L18 8l-3.41 1.09L16 12l-2.91-1.41L12 14l-1.09-3.41L8 12l1.41-2.91L6 8l3.41-1.09L8 4l2.91 1.41z" />
                </svg>
                {step === 'sources' || step === 'output'
                  ? 'Extract objects'
                  : step === 'extracting'
                    ? 'Extracting…'
                    : 'Extraction results'}
              </div>
              <div className={styles.wizSubtitle}>
                {step === 'sources'
                  ? `Select data to scan for ${objectTypeName} instances`
                  : step === 'output'
                    ? 'Choose where to save the extracted objects'
                    : step === 'extracting'
                      ? 'AI is reading your data and finding instances…'
                      : `Review what was found for ${objectTypeName}`}
              </div>
            </div>
            {step !== 'extracting' && (
              <button className={styles.wizCloseBtn} onClick={onClose}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            )}
          </div>

          {/* ── Step indicator (only for configure steps) ── */}
          {(step === 'sources' || step === 'output') && (
            <div style={{
              display: 'flex', gap: 0, padding: '0 24px',
              borderBottom: '1px solid var(--ws-border, #e1e4e8)',
            }}>
              {steps.map((s, i) => {
                const isActive = i === currentStepIndex;
                const isDone = s.done && i < currentStepIndex;
                return (
                  <button
                    key={i}
                    onClick={() => {
                      if (i === 0) setStep('sources');
                      if (i === 1 && hasSources) setStep('output');
                    }}
                    style={{
                      padding: '10px 16px',
                      fontSize: 12, fontWeight: isActive ? 700 : 500,
                      color: isActive
                        ? 'var(--ws-accent, #2d72d2)'
                        : isDone
                          ? '#238551'
                          : 'var(--ws-text-tertiary, #8b949e)',
                      border: 'none', background: 'none', cursor: 'pointer',
                      borderBottom: isActive ? '2px solid var(--ws-accent, #2d72d2)' : '2px solid transparent',
                      fontFamily: 'inherit',
                      display: 'flex', alignItems: 'center', gap: 6,
                      transition: 'color 0.15s, border-color 0.15s',
                    }}
                  >
                    <span style={{
                      width: 18, height: 18, borderRadius: '50%',
                      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                      fontSize: 10, fontWeight: 700,
                      background: isActive
                        ? 'var(--ws-accent, #2d72d2)'
                        : isDone
                          ? '#238551'
                          : 'var(--ws-bg-subtle, #f6f8fa)',
                      color: isActive || isDone ? '#fff' : 'var(--ws-text-tertiary)',
                      border: !isActive && !isDone ? '1px solid var(--ws-border)' : 'none',
                    }}>
                      {isDone ? '✓' : i + 1}
                    </span>
                    {s.label}
                  </button>
                );
              })}
            </div>
          )}

          {/* ── Body ── */}
          <div className={styles.wizBody}>

            {/* ══════════ STEP 1: Select sources ══════════ */}
            {step === 'sources' && (
              <div>
                {selectedSources.length > 0 && (
                  <div style={{ marginBottom: 16 }}>
                    <div style={{
                      fontSize: 11, fontWeight: 700, color: 'var(--ws-text-tertiary)',
                      textTransform: 'uppercase' as const, letterSpacing: '0.06em', marginBottom: 8,
                    }}>
                      Selected sources ({selectedSources.length})
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {selectedSources.map(src => (
                        <div key={src.id} className={styles.srcItem}
                          style={{ cursor: 'default', borderColor: '#0969da', background: '#f0f7ff' }}>
                          <div className={styles.srcIcon} style={{ width: 28, height: 28 }}>
                            <TypeIcon type={src.type} />
                          </div>
                          <div className={styles.srcInfo}>
                            <div className={styles.srcName}>{src.displayName || src.name}</div>
                            <div className={styles.srcMeta}>{src.type} · {src.projectName}</div>
                          </div>
                          <button className={styles.dsRemoveBtn} onClick={() => removeSource(src.id)} title="Remove">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                            </svg>
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <button
                  className={`${styles.sectionBtn} ${selectedSources.length === 0 ? styles.sectionBtnPrimary : ''}`}
                  onClick={() => setShowSourceBrowser(true)}
                  style={{ width: '100%', justifyContent: 'center', padding: selectedSources.length === 0 ? '14px 20px' : '8px 16px' }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
                  </svg>
                  {selectedSources.length === 0 ? 'Browse datasources…' : 'Add more sources'}
                </button>

                {selectedSources.length === 0 && (
                  <div style={{ textAlign: 'center', marginTop: 16, fontSize: 13, color: '#8b949e', lineHeight: 1.5 }}>
                    Select the datasets, files, or pages you want the AI to scan
                    for <strong>{objectTypeName}</strong> instances.
                  </div>
                )}
              </div>
            )}

            {/* ══════════ STEP 2: Output location ══════════ */}
            {step === 'output' && (
              <div>
                {/* Folder name */}
                <div className={wizStyles.defFormGroup}>
                  <label className={wizStyles.defFormLabel}>Folder name</label>
                  <input
                    className={wizStyles.defInput}
                    value={folderName}
                    onChange={e => setFolderName(e.target.value)}
                    placeholder="e.g. Extracted Researchers"
                    autoFocus
                    spellCheck={false}
                  />
                  <span className={wizStyles.adFieldHint}>
                    Extracted objects will be saved as items inside this folder.
                  </span>
                </div>

                {/* Location picker */}
                <div className={wizStyles.defFormGroup} style={{ marginTop: 16 }}>
                  <label className={wizStyles.defFormLabel}>Save to</label>
                  <div className={wizStyles.locationSelector}>
                    <div className={wizStyles.locationDisplay}>
                      {hasLocation ? (
                        <div className={wizStyles.locationSelected}>
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#238551" strokeWidth="1.5" strokeLinecap="round">
                            <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
                          </svg>
                          <span className={wizStyles.locationName}>{folderPath || projectName}</span>
                        </div>
                      ) : (
                        <div className={wizStyles.locationEmpty}>
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                            <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
                          </svg>
                          <span>No location selected</span>
                        </div>
                      )}
                    </div>
                    <button className={wizStyles.locationBrowseBtn} onClick={() => setShowLocationPicker(true)}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                        <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
                      </svg>
                      {hasLocation ? 'Change' : 'Select folder'}
                    </button>
                  </div>
                </div>

                {/* Preview */}
                {hasLocation && hasFolderName && (
                  <div className={wizStyles.adOutputPreview} style={{ marginTop: 16 }}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#238551" strokeWidth="2" strokeLinecap="round">
                      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" />
                    </svg>
                    <span>
                      Objects will be saved to <strong>{folderPath || projectName}/{folderName.trim()}</strong>
                    </span>
                  </div>
                )}

                {error && (
                  <div className={styles.progressError} style={{ marginTop: 12 }}>{error}</div>
                )}
              </div>
            )}

            {/* ══════════ Extracting ══════════ */}
            {step === 'extracting' && jobId && (
              <ExtractionProgress
                jobId={jobId}
                objectTypeName={objectTypeName}
                onComplete={handleExtractionComplete}
                onError={handleExtractionError}
              />
            )}

            {/* ══════════ Review ══════════ */}
            {step === 'review' && result && (
              <ReviewExtractedStep
                result={result}
                objectTypeName={objectTypeName}
              />
            )}
          </div>

          {/* ── Footer ── */}
          <div className={styles.wizFooter}>

            {step === 'sources' && (
              <>
                <button className={styles.wizBtnSecondary} onClick={onClose}>Cancel</button>
                <button
                  className={styles.wizBtnPrimary}
                  disabled={!hasSources}
                  onClick={() => setStep('output')}
                >
                  Next
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <path d="M5 12h14M12 5l7 7-7 7" />
                  </svg>
                </button>
              </>
            )}

            {step === 'output' && (
              <>
                <button className={styles.wizBtnSecondary} onClick={() => setStep('sources')}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <path d="M19 12H5M12 19l-7-7 7-7" />
                  </svg>
                  Back
                </button>
                <button
                  className={styles.wizBtnPrimary}
                  disabled={!canExtract || starting}
                  onClick={handleStartExtraction}
                >
                  {starting ? (
                    <>
                      <div className={styles.spinner} style={{ width: 14, height: 14, borderWidth: 2 }} />
                      Starting…
                    </>
                  ) : (
                    <>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                        <path d="M12 2l1.09 3.41L16 4l-1.41 2.91L18 8l-3.41 1.09L16 12l-2.91-1.41L12 14l-1.09-3.41L8 12l1.41-2.91L6 8l3.41-1.09L8 4l2.91 1.41z" />
                      </svg>
                      Extract from {selectedSources.length} source{selectedSources.length !== 1 ? 's' : ''}
                    </>
                  )}
                </button>
              </>
            )}

            {step === 'extracting' && (
              <div style={{ fontSize: 12, color: '#8b949e' }}>
                Please wait — this may take a minute for large datasets…
              </div>
            )}

            {step === 'review' && (
              <button className={styles.wizBtnPrimary} onClick={onComplete}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
                Done
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Source Browser — portal to escape wizard stacking context */}
      {showSourceBrowser && createPortal(
        <FileBrowserModal
          userId={userId}
          mode="multi"
          title={`Select data for ${objectTypeName} extraction`}
          confirmLabel="Use selected sources"
          selectableTypes={['dataset', 'file', 'page']}
          initialSelection={selectedSources}
          onConfirm={handleSourceConfirm}
          onClose={() => setShowSourceBrowser(false)}
        />,
        document.body
      )}

      {/* Location Picker — portal to escape wizard stacking context */}
      {showLocationPicker && createPortal(
        <ProjectLocationPicker
          userId={userId}
          onSelect={handleLocationSelect}
          onClose={() => setShowLocationPicker(false)}
          title="Select location for extracted objects"
        />,
        document.body
      )}
    </>
  );
}