// components/workspace/tabs/modelmanager/objecttype/ExtractObjectsWizard.tsx
'use client';

import React, { useState, useCallback } from 'react';
import styles from './objecttype.module.css';
import FileBrowserModal, { type BrowsedItem } from '../FileBrowserModal';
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

type WizardStep = 'select' | 'extracting' | 'review';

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
  const [step, setStep] = useState<WizardStep>('select');
  const [selectedSources, setSelectedSources] = useState<BrowsedItem[]>([]);
  const [showBrowser, setShowBrowser] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [result, setResult] = useState<ExtractionResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  // ── FileBrowserModal confirm ──
  const handleBrowserConfirm = useCallback((items: BrowsedItem[]) => {
    setSelectedSources(items);
    setShowBrowser(false);
  }, []);

  // ── Remove a selected source ──
  const removeSource = (id: string) => {
    setSelectedSources(prev => prev.filter(s => s.id !== id));
  };

  // ── Start extraction ──
  const handleStartExtraction = useCallback(async () => {
    if (selectedSources.length === 0) return;
    setStarting(true);
    setError(null);

    try {
      // Extract dataset IDs from selected items
      // Items can be datasets, files, or pages — the worker handles all
      const datasetIds = selectedSources.map(s => s.id);

      const res = await fetch('/api/model/objects/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          objectTypeId,
          datasetIds,
          userId,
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
  }, [objectTypeId, selectedSources, userId]);

  // ── Extraction callbacks ──
  const handleExtractionComplete = useCallback((res: ExtractionResult) => {
    setResult(res);
    setStep('review');
  }, []);

  const handleExtractionError = useCallback((errMsg: string) => {
    setError(errMsg);
    setStep('select');
  }, []);

  // ── Overlay click (don't close during extraction) ──
  const handleOverlayClick = (e: React.MouseEvent) => {
    if (e.target === e.currentTarget && step !== 'extracting') {
      onClose();
    }
  };

  // ── Step metadata ──
  const stepTitle = step === 'select'
    ? 'Extract objects from data'
    : step === 'extracting'
      ? 'Extracting objects'
      : 'Extraction results';

  const stepSubtitle = step === 'select'
    ? `Select datasources to scan for ${objectTypeName} instances`
    : step === 'extracting'
      ? 'AI is reading your data and finding instances…'
      : `Review what was found for ${objectTypeName}`;

  return (
    <>
      <div className={styles.wizOverlay} onClick={handleOverlayClick}>
        <div className={styles.wizModal} style={step === 'review' ? { maxWidth: 700 } : undefined}>
          {/* Header */}
          <div className={styles.wizHeader}>
            <div>
              <div className={styles.wizTitle}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <path d="M12 2l1.09 3.41L16 4l-1.41 2.91L18 8l-3.41 1.09L16 12l-2.91-1.41L12 14l-1.09-3.41L8 12l1.41-2.91L6 8l3.41-1.09L8 4l2.91 1.41z" />
                </svg>
                {stepTitle}
              </div>
              <div className={styles.wizSubtitle}>{stepSubtitle}</div>
            </div>
            {step !== 'extracting' && (
              <button className={styles.wizCloseBtn} onClick={onClose}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            )}
          </div>

          {/* Body */}
          <div className={styles.wizBody}>
            {/* ── Step: Select sources ── */}
            {step === 'select' && (
              <div>
                {/* Selected sources list */}
                {selectedSources.length > 0 && (
                  <div style={{ marginBottom: 16 }}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: '#57606a', marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.3px' }}>
                      Selected sources ({selectedSources.length})
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {selectedSources.map(src => (
                        <div key={src.id} className={styles.srcItem} style={{ cursor: 'default', borderColor: '#0969da', background: '#f0f7ff' }}>
                          <div className={styles.srcIcon} style={{ width: 28, height: 28 }}>
                            <TypeIcon type={src.type} />
                          </div>
                          <div className={styles.srcInfo}>
                            <div className={styles.srcName}>{src.displayName || src.name}</div>
                            <div className={styles.srcMeta}>
                              {src.type} · {src.projectName}
                            </div>
                          </div>
                          <button
                            className={styles.dsRemoveBtn}
                            onClick={() => removeSource(src.id)}
                            title="Remove"
                          >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                            </svg>
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Browse button */}
                <button
                  className={`${styles.sectionBtn} ${selectedSources.length === 0 ? styles.sectionBtnPrimary : ''}`}
                  onClick={() => setShowBrowser(true)}
                  style={{ width: '100%', justifyContent: 'center', padding: selectedSources.length === 0 ? '14px 20px' : '8px 16px' }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
                  </svg>
                  {selectedSources.length === 0
                    ? 'Browse datasources…'
                    : 'Add more sources'
                  }
                </button>

                {selectedSources.length === 0 && (
                  <div style={{ textAlign: 'center', marginTop: 16, fontSize: 13, color: '#8b949e', lineHeight: 1.5 }}>
                    Select the datasets, files, or pages you want the AI to scan
                    for <strong>{objectTypeName}</strong> instances.
                  </div>
                )}

                {error && (
                  <div className={styles.progressError} style={{ marginTop: 12 }}>
                    {error}
                  </div>
                )}
              </div>
            )}

            {/* ── Step: Extraction Progress ── */}
            {step === 'extracting' && jobId && (
              <ExtractionProgress
                jobId={jobId}
                objectTypeName={objectTypeName}
                onComplete={handleExtractionComplete}
                onError={handleExtractionError}
              />
            )}

            {/* ── Step: Review Results ── */}
            {step === 'review' && result && (
              <ReviewExtractedStep
                result={result}
                objectTypeName={objectTypeName}
              />
            )}
          </div>

          {/* Footer */}
          <div className={styles.wizFooter}>
            {step === 'select' && (
              <>
                <button className={styles.wizBtnSecondary} onClick={onClose}>
                  Cancel
                </button>
                <button
                  className={styles.wizBtnPrimary}
                  disabled={selectedSources.length === 0 || starting}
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
              <>
                <button
                  className={styles.wizBtnSecondary}
                  onClick={() => {
                    setStep('select');
                    setResult(null);
                    setJobId(null);
                    setSelectedSources([]);
                  }}
                >
                  Extract more
                </button>
                <button className={styles.wizBtnPrimary} onClick={onComplete}>
                  Done
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* FileBrowserModal — renders via portal, sits above the wizard */}
      {showBrowser && (
        <FileBrowserModal
          userId={userId}
          mode="multi"
          title={`Select data for ${objectTypeName} extraction`}
          confirmLabel="Use selected sources"
          selectableTypes={['dataset', 'file', 'page']}
          initialSelection={selectedSources}
          onConfirm={handleBrowserConfirm}
          onClose={() => setShowBrowser(false)}
        />
      )}
    </>
  );
}