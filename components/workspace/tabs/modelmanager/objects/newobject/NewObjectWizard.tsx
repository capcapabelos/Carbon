// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/objecttype/NewObjectWizard.tsx — v7.1
// ═══════════════════════════════════════════════════════════════════
// 3-step wizard: 1) Datasource  2) Review  3) Output location
//
// v7.1 fixes:
//   - Step 2 copy: clarifies rows→objects, column→name source
//   - ALL rows shown in preview, no toggle/collapse
//   - Clear banner: "5 rows → 5 objects. All rows will be created."
//   - ProjectLocationPicker rendered with z-index: 2000
//   - Loads ALL rows via includeRows=true
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useCallback, useEffect } from 'react';
import styles from '@/components/workspace/tabs/modelmanager/modelmanager.module.css';
import FileBrowserModal, { type BrowsedItem } from '@/components/workspace/tabs/modelmanager/FileBrowserModal';
import ProjectLocationPicker from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import type { LocationSelection } from '@/components/workspace/tabs/projects/ProjectLocationPicker';

// ─────────────────────────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────────────────────────

interface Props {
  objectTypeId: string;
  objectTypeName: string;
  objectTypeColor?: string;
  userId: string;
  onClose: () => void;
  onComplete: () => void;
}

interface ColumnInfo {
  name: string;
  type: string;
  sampleValues: any[];
}

interface SaveLocation {
  projectId: string;
  projectName: string;
  folderId: string | null;
  folderPath: string;
}

type StepId = 'datasource' | 'review' | 'location';

const STEPS: { id: StepId; label: string; number: number }[] = [
  { id: 'datasource', label: 'Datasource', number: 1 },
  { id: 'review', label: 'Review', number: 2 },
  { id: 'location', label: 'Output location', number: 3 },
];

// ─────────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────────

function suggestNameColumn(columns: ColumnInfo[]): string | null {
  const names = columns.map(c => c.name.toLowerCase());
  const patterns = [
    /^producto$/, /^product$/, /^name$/, /^nombre$/, /^title$/, /^titulo$/,
    /^label$/, /^subject$/, /^description$/, /^descripcion$/,
    /name/i, /title/i, /producto/i, /label/i,
  ];
  for (const p of patterns) {
    const idx = names.findIndex(n => p.test(n));
    if (idx >= 0) return columns[idx].name;
  }
  const textCol = columns.find(c =>
    c.type === 'text' || c.type === 'string' || c.type.includes('character') || c.type.includes('varchar')
  );
  return textCol?.name || columns[0]?.name || null;
}

function pluralize(name: string, count: number): string {
  if (count === 1) return name;
  if (name.endsWith('y') && !/[aeiou]y$/i.test(name)) return name.slice(0, -1) + 'ies';
  if (name.endsWith('s') || name.endsWith('x') || name.endsWith('ch') || name.endsWith('sh')) return name + 'es';
  return name + 's';
}

// ─────────────────────────────────────────────────────────────────
// COMPONENT
// ─────────────────────────────────────────────────────────────────

export default function NewObjectWizard({
  objectTypeId, objectTypeName, objectTypeColor, userId, onClose, onComplete,
}: Props) {
  const [currentStep, setCurrentStep] = useState<StepId>('datasource');
  const [showFileBrowser, setShowFileBrowser] = useState(true);

  // Step 1
  const [selectedDataset, setSelectedDataset] = useState<BrowsedItem | null>(null);

  // Step 2
  const [columns, setColumns] = useState<ColumnInfo[]>([]);
  const [allRows, setAllRows] = useState<Record<string, any>[]>([]);
  const [rowCount, setRowCount] = useState(0);
  const [nameColumn, setNameColumn] = useState<string | null>(null);
  const [nameAutoDetected, setNameAutoDetected] = useState(false);
  const [loadingSchema, setLoadingSchema] = useState(false);
  const [schemaError, setSchemaError] = useState<string | null>(null);

  // Step 3
  const [folderName, setFolderName] = useState('');
  const [saveLocation, setSaveLocation] = useState<SaveLocation | null>(null);
  const [showLocationPicker, setShowLocationPicker] = useState(false);

  // Creating
  const [creating, setCreating] = useState(false);

  const currentIdx = STEPS.findIndex(s => s.id === currentStep);

  // ── Load schema + ALL rows ──
  const loadSchemaAndRows = useCallback(async (datasetId: string) => {
    setLoadingSchema(true);
    setColumns([]); setAllRows([]); setRowCount(0); setSchemaError(null);
    setNameColumn(null); setNameAutoDetected(false);

    try {
      // Single call with includeRows=true → returns columns + all rows
      const res = await fetch(
        `/api/model/schema?datasetId=${encodeURIComponent(datasetId)}&userId=${encodeURIComponent(userId)}&includeRows=true`
      );

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setSchemaError(err.error || 'Could not read dataset schema.');
        setLoadingSchema(false);
        return;
      }

      const data = await res.json();

      if (!data.columns?.length) {
        setSchemaError(data.error || 'No columns found.');
        setLoadingSchema(false);
        return;
      }

      const cols: ColumnInfo[] = data.columns.map((c: any) => ({
        name: c.name, type: c.type || 'text', sampleValues: c.sampleValues || [],
      }));
      setColumns(cols);

      // Use rows from response, fallback to sampleValues
      if (data.rows && Array.isArray(data.rows) && data.rows.length > 0) {
        setAllRows(data.rows);
        setRowCount(data.rows.length);
      } else {
        // Fallback: transpose sampleValues
        const max = Math.max(...cols.map(c => c.sampleValues?.length || 0));
        const fallback: Record<string, any>[] = [];
        for (let i = 0; i < max; i++) {
          const row: Record<string, any> = {};
          for (const col of cols) row[col.name] = col.sampleValues?.[i] ?? null;
          fallback.push(row);
        }
        setAllRows(fallback);
        setRowCount(data.rowCount || fallback.length);
      }

      // Auto-detect name column
      const suggested = suggestNameColumn(cols);
      if (suggested) { setNameColumn(suggested); setNameAutoDetected(true); }

    } catch {
      setSchemaError('Failed to read schema.');
    }
    setLoadingSchema(false);
  }, [userId]);

  useEffect(() => {
    if (selectedDataset && !folderName) setFolderName(`${objectTypeName} Objects`);
  }, [selectedDataset, objectTypeName, folderName]);

  // ── Navigation ──
  const canNext = useCallback(() => {
    switch (currentStep) {
      case 'datasource': return !!selectedDataset;
      case 'review': return !!nameColumn && rowCount > 0;
      case 'location': return !!saveLocation && folderName.trim().length > 0;
      default: return false;
    }
  }, [currentStep, selectedDataset, nameColumn, rowCount, saveLocation, folderName]);

  const handleNext = useCallback(() => {
    if (currentStep === 'datasource') {
      setCurrentStep('review');
      if (selectedDataset) loadSchemaAndRows(selectedDataset.sourceId || selectedDataset.id);
    } else if (currentStep === 'review') {
      setCurrentStep('location');
    }
  }, [currentStep, selectedDataset, loadSchemaAndRows]);

  const handleBack = useCallback(() => {
    if (currentStep === 'review') setCurrentStep('datasource');
    else if (currentStep === 'location') setCurrentStep('review');
  }, [currentStep]);

  const goToStep = useCallback((stepId: StepId) => {
    const target = STEPS.findIndex(s => s.id === stepId);
    if (target < currentIdx) setCurrentStep(stepId);
  }, [currentIdx]);

  // ── Create objects ──
  const handleCreate = useCallback(async () => {
    if (!selectedDataset || !nameColumn || !saveLocation) return;
    setCreating(true);
    try {
      const res = await fetch('/api/model/objects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          objectTypeId, userId, bulk: true,
          datasetId: selectedDataset.sourceId || selectedDataset.id,
          nameColumn, createdBy: 'manual-bulk',
          saveLocation: { projectId: saveLocation.projectId, folderId: saveLocation.folderId, folderName: folderName.trim() },
        }),
      });
      if (res.ok) onComplete();
      else { const err = await res.json().catch(() => ({})); alert(err.error || 'Failed to create objects'); }
    } catch { alert('Failed to create objects'); }
    finally { setCreating(false); }
  }, [selectedDataset, nameColumn, saveLocation, folderName, objectTypeId, userId, onComplete]);

  const handleFileConfirm = useCallback((items: BrowsedItem[]) => {
    if (items.length > 0) setSelectedDataset(items[0]);
    setShowFileBrowser(false);
  }, []);

  const handleLocationSelect = useCallback((loc: LocationSelection) => {
    setSaveLocation({ projectId: loc.projectId, projectName: loc.projectName, folderId: loc.folderId, folderPath: loc.folderPath });
    setShowLocationPicker(false);
  }, []);

  const propertyCols = columns.filter(c => c.name !== nameColumn);
  const typePlural = pluralize(objectTypeName, rowCount);
  const typeLower = objectTypeName.toLowerCase();
  const isLastStep = currentStep === 'location';

  // ── FileBrowserModal ──
  if (showFileBrowser && currentStep === 'datasource') {
    return (
      <FileBrowserModal
        userId={userId} mode="single" title="Select a dataset"
        confirmLabel="Select dataset" selectableTypes={['dataset']}
        onConfirm={handleFileConfirm} onClose={onClose}
      />
    );
  }

  return (
    <>
      <div className={styles.wizOverlay} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
        <div className={styles.wizModal}>
          {/* Header */}
          <div className={styles.wizHeader}>
            <span className={styles.wizHeaderTitle}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={objectTypeColor || '#2d72d2'} strokeWidth="1.8" strokeLinecap="round">
                <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                <polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" />
              </svg>
              Create {typePlural.toLowerCase()} from dataset
            </span>
            <button className={styles.wizHeaderClose} onClick={onClose}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
            </button>
          </div>

          <div className={styles.wizBody}>
            {/* Sidebar */}
            <div className={styles.wizSteps}>
              {STEPS.map((step, idx) => {
                const isCurrent = step.id === currentStep;
                const isDone = idx < currentIdx;
                return (
                  <div key={step.id}
                    className={[styles.wizStepItem, isCurrent ? styles.wizStepItemActive : '', isDone ? styles.wizStepItemDone : ''].join(' ')}
                    onClick={() => isDone && goToStep(step.id)}>
                    <span className={styles.wizStepNumber}>
                      {isDone ? <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"><polyline points="20 6 9 17 4 12" /></svg> : step.number}
                    </span>
                    {step.label}
                  </div>
                );
              })}
            </div>

            {/* Content */}
            <div className={styles.wizContent}>
              <div className={styles.wizContentInner}>

                {/* ═══ STEP 1: DATASOURCE ═══ */}
                {currentStep === 'datasource' && (
                  <>
                    <div className={styles.wizStepLabel}>STEP 1</div>
                    <h2 className={styles.wizStepTitle}>Select datasource</h2>
                    <p className={styles.wizStepDesc}>
                      Choose the dataset to create {typePlural.toLowerCase()} from. Every row in the dataset will become one {typeLower}.
                    </p>

                    {selectedDataset ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '14px 16px', borderRadius: 8, border: '1px solid var(--ws-border, #e5e7eb)', background: 'var(--ws-bg-elevated, #fff)' }}>
                        <svg width="20" height="20" viewBox="0 0 18 18" fill="none" stroke="#2d72d2" strokeWidth="1.5"><rect x="2" y="3" width="14" height="12" rx="2" /><path d="M2 7h14M2 11h14M7 3v12" /></svg>
                        <div style={{ flex: 1 }}>
                          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text, #1d1d1f)' }}>{selectedDataset.displayName || selectedDataset.name}</div>
                          <div style={{ fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)', marginTop: 2 }}>Dataset selected</div>
                        </div>
                        <button onClick={() => setShowFileBrowser(true)} className={styles.locationBrowseBtn}>Change</button>
                      </div>
                    ) : (
                      <button onClick={() => setShowFileBrowser(true)} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, width: '100%', padding: '40px 16px', borderRadius: 8, border: '2px dashed var(--ws-border, #d0d7de)', background: 'transparent', color: '#2d72d2', fontSize: 13, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit' }}>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" /></svg>
                        Browse datasets
                      </button>
                    )}
                  </>
                )}

                {/* ═══ STEP 2: REVIEW ═══ */}
                {currentStep === 'review' && (
                  <>
                    <div className={styles.wizStepLabel}>STEP 2</div>
                    <h2 className={styles.wizStepTitle}>Review &amp; configure</h2>
                    <p className={styles.wizStepDesc}>
                      Every row in the dataset will become one {typeLower}. Pick which column provides the <strong>name</strong> for each {typeLower}.
                    </p>

                    {loadingSchema ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '24px 0', fontSize: 13, color: 'var(--ws-text-tertiary, #8b949e)' }}>
                        <div className={styles.spinner} /> Reading dataset…
                      </div>
                    ) : schemaError ? (
                      <div style={{ padding: '12px 16px', borderRadius: 8, background: '#fffbeb', border: '1px solid #fde68a', fontSize: 13, color: '#92400e' }}>{schemaError}</div>
                    ) : columns.length > 0 ? (
                      <>
                        {/* Conversion banner */}
                        <div style={{
                          display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px',
                          borderRadius: 8, background: 'rgba(45,114,210,0.06)',
                          border: '1px solid rgba(45,114,210,0.12)', marginBottom: 16,
                        }}>
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="2" strokeLinecap="round">
                            <path d="M5 12h14M12 5l7 7-7 7" />
                          </svg>
                          <span style={{ fontSize: 12.5, color: 'var(--ws-text, #1d1d1f)' }}>
                            <strong>{allRows.length} {allRows.length === 1 ? 'row' : 'rows'}</strong>
                            {' → '}
                            <strong>{allRows.length} {pluralize(typeLower, allRows.length)}</strong>
                            {' '}will be created. Each row becomes one {typeLower}.
                          </span>
                        </div>

                        {/* Name column selector */}
                        <div className={styles.defFormGroup}>
                          <label className={styles.defFormLabel} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            Name column
                            {nameAutoDetected && nameColumn && (
                              <span style={{ fontSize: 10, color: '#15803d', fontWeight: 600 }}>✓ auto-detected</span>
                            )}
                          </label>
                          <select className={styles.defInput} value={nameColumn || ''} onChange={e => { setNameColumn(e.target.value); setNameAutoDetected(false); }}>
                            <option value="" disabled>Select a column…</option>
                            {columns.map(c => (
                              <option key={c.name} value={c.name}>
                                {c.name}{c.sampleValues?.[0] != null ? ` — e.g. "${String(c.sampleValues[0]).substring(0, 40)}"` : ''}
                              </option>
                            ))}
                          </select>
                          <span className={styles.adFieldHint}>
                            The value from this column becomes each {typeLower}&apos;s name. All other columns become properties.
                          </span>
                        </div>

                        {/* Preview table — ALL rows, no truncation */}
                        {nameColumn && allRows.length > 0 && (
                          <div style={{ marginTop: 8 }}>
                            <label className={styles.defFormLabel} style={{ marginBottom: 8, display: 'flex', alignItems: 'center', gap: 8 }}>
                              All {allRows.length} {pluralize(typeLower, allRows.length)} to be created
                            </label>
                            <div style={{ borderRadius: 8, border: '1px solid var(--ws-border, #e5e7eb)', overflow: 'hidden' }}>
                              <div style={{ maxHeight: 340, overflowY: 'auto', overflowX: 'auto' }}>
                                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
                                  <thead>
                                    <tr>
                                      <th style={thStyle}>
                                        <span style={{ color: objectTypeColor || '#2d72d2', marginRight: 4 }}>●</span>
                                        Name <span style={{ fontWeight: 400, textTransform: 'none', letterSpacing: 0, opacity: 0.5 }}>({nameColumn})</span>
                                      </th>
                                      {propertyCols.slice(0, 4).map(c => (
                                        <th key={c.name} style={thStyle}>{c.name}</th>
                                      ))}
                                      {propertyCols.length > 4 && (
                                        <th style={{ ...thStyle, color: 'var(--ws-text-tertiary, #8b949e)', fontWeight: 500, textTransform: 'none', letterSpacing: 0 }}>+{propertyCols.length - 4} cols</th>
                                      )}
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {allRows.map((row, i) => (
                                      <tr key={i} style={{ borderBottom: '1px solid var(--ws-border, #f0f0f0)' }}>
                                        <td style={tdNameStyle}>
                                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                            <span style={{ width: 6, height: 6, borderRadius: '50%', background: objectTypeColor || '#2d72d2', flexShrink: 0 }} />
                                            {row[nameColumn!] != null ? String(row[nameColumn!]) : <em style={{ color: '#d0d7de', fontWeight: 400 }}>unnamed</em>}
                                          </span>
                                        </td>
                                        {propertyCols.slice(0, 4).map(c => (
                                          <td key={c.name} style={tdStyle}>
                                            {row[c.name] != null ? String(row[c.name]).substring(0, 50) : <span style={{ color: '#d0d7de' }}>—</span>}
                                          </td>
                                        ))}
                                        {propertyCols.length > 4 && <td style={{ ...tdStyle, color: '#d0d7de' }}>…</td>}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          </div>
                        )}
                      </>
                    ) : null}
                  </>
                )}

                {/* ═══ STEP 3: OUTPUT LOCATION ═══ */}
                {currentStep === 'location' && (
                  <>
                    <div className={styles.wizStepLabel}>STEP 3</div>
                    <h2 className={styles.wizStepTitle}>Output location</h2>
                    <p className={styles.wizStepDesc}>
                      Choose where to save the {rowCount} {pluralize(typeLower, rowCount)} in your project files.
                    </p>

                    <div className={styles.defFormGroup}>
                      <label className={styles.defFormLabel}>Folder name</label>
                      <input className={styles.defInput} value={folderName} onChange={e => setFolderName(e.target.value)} placeholder={`e.g. ${objectTypeName} Objects`} autoFocus spellCheck={false} />
                      <span className={styles.adFieldHint}>You can rename this later. The created objects will appear inside this folder.</span>
                    </div>

                    <div className={styles.defFormGroup}>
                      <label className={styles.defFormLabel}>Save to</label>
                      <div className={styles.locationSelector}>
                        <div className={styles.locationDisplay}>
                          {saveLocation ? (
                            <div className={styles.locationSelected}>
                              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" /></svg>
                              <span className={styles.locationName}>{saveLocation.folderPath || saveLocation.projectName}</span>
                            </div>
                          ) : (
                            <div className={styles.locationEmpty}>
                              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg>
                              <span>No location selected</span>
                            </div>
                          )}
                        </div>
                        <button className={styles.locationBrowseBtn} onClick={() => setShowLocationPicker(true)}>
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" /></svg>
                          Select folder
                        </button>
                      </div>
                    </div>

                    {saveLocation && folderName.trim() && (
                      <div className={styles.adOutputPreview}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#238551" strokeWidth="2" strokeLinecap="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" /></svg>
                        <span><strong>{rowCount}</strong> {pluralize(typeLower, rowCount)} will be saved to <strong>{saveLocation.folderPath}/{folderName.trim()}</strong></span>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Footer */}
              <div className={styles.wizFooter}>
                {currentIdx > 0 && <button className={styles.wizFooterBtn} onClick={handleBack}>Back</button>}
                {isLastStep ? (
                  <button className={`${styles.wizFooterBtn} ${styles.wizFooterBtnCreate}`} onClick={handleCreate} disabled={!canNext() || creating}>
                    {creating ? 'Creating…' : `Create ${rowCount} ${pluralize(objectTypeName, rowCount)}`}
                  </button>
                ) : (
                  <button className={`${styles.wizFooterBtn} ${styles.wizFooterBtnPrimary}`} onClick={handleNext} disabled={!canNext()}>Next</button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Location picker — OUTSIDE wizard with higher z-index */}
      {showLocationPicker && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 2000 }}>
          <ProjectLocationPicker
            userId={userId}
            onSelect={handleLocationSelect}
            onClose={() => setShowLocationPicker(false)}
            title={`Select location for ${typeLower} objects`}
          />
        </div>
      )}
    </>
  );
}

// ── Table styles ──
const thStyle: React.CSSProperties = {
  padding: '7px 12px', textAlign: 'left',
  background: 'var(--ws-bg-secondary, #f6f8fa)',
  borderBottom: '1px solid var(--ws-border, #e5e7eb)',
  fontWeight: 600, fontSize: 11, textTransform: 'uppercase',
  letterSpacing: '0.3px', position: 'sticky', top: 0, zIndex: 1,
  whiteSpace: 'nowrap', color: 'var(--ws-text, #1d1d1f)',
};

const tdNameStyle: React.CSSProperties = {
  padding: '8px 12px', fontWeight: 600,
  color: 'var(--ws-text, #1d1d1f)',
  maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
};

const tdStyle: React.CSSProperties = {
  padding: '8px 12px', color: 'var(--ws-text-secondary, #57606a)',
  maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
};