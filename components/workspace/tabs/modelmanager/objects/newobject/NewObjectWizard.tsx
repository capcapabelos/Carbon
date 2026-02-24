// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/objects/newobject/NewObjectWizard.tsx — v8.0
// ═══════════════════════════════════════════════════════════════════
// 3-step wizard: 1) Datasource  2) Review  3) Output location
//
// v8.0 changes:
//   - Step 2 redesign: intuitive UX for name column selection
//     • Copy: "Each [type] needs a name. Which column has it?"
//     • Auto-detected column preselected with inline object preview
//     • Visual object cards showing name + properties clearly
//     • Primary key auto-generated in backend (user never sees it)
//   - Better suggestNameColumn: weighted scoring instead of simple patterns
//   - Object preview: shows first 3 objects as mini-cards, rest in compact table
//   - Toggle to exclude columns from properties (optional, non-blocking)
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useCallback, useEffect, useMemo } from 'react';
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

/**
 * Weighted name column detection — scores each column and picks the best.
 * Higher score = more likely to be the "name" column.
 */
function suggestNameColumn(columns: ColumnInfo[]): string | null {
  if (columns.length === 0) return null;

  const scores: { col: string; score: number }[] = columns.map(c => {
    const lower = c.name.toLowerCase();
    const type = c.type.toLowerCase();
    let score = 0;

    // Strong name indicators (+10)
    if (/^(name|nombre|title|titulo|label)$/i.test(lower)) score += 10;
    if (/^(product|producto|item|article|articulo)$/i.test(lower)) score += 8;

    // Contains name-like words (+5)
    if (/name|nombre|title|titulo/i.test(lower)) score += 5;
    if (/product|producto|item|label|description|descripcion/i.test(lower)) score += 3;

    // Penalize ID/key columns (-5)
    if (/^id$/i.test(lower) || /^_id$/i.test(lower)) score -= 5;
    if (/primary|foreign|fk_|pk_|_id$/i.test(lower)) score -= 4;

    // Penalize numeric-only columns (-3)
    if (/int|numeric|decimal|float|double|real|serial|bigint/i.test(type)) score -= 3;

    // Penalize coordinate/measurement columns (-3)
    if (/lat|lon|lng|coord|metros|km|altura|peso|precio|price|amount|quantity|cantidad/i.test(lower)) score -= 3;

    // Penalize date columns (-2)
    if (/date|time|timestamp|created|updated|_at$/i.test(lower)) score -= 2;

    // Boost string/text types (+2)
    if (/text|char|varchar|string/i.test(type)) score += 2;

    // Boost if sample values look like names (varied text, not numbers)
    const samples = c.sampleValues?.filter(v => v != null).map(String) || [];
    if (samples.length > 0) {
      const allText = samples.every(s => isNaN(Number(s)) && s.length > 1);
      const varied = new Set(samples).size === samples.length;
      if (allText && varied) score += 3;
      // Bonus: values have spaces (likely real names like "Águila Real")
      if (samples.some(s => s.includes(' '))) score += 2;
    }

    return { col: c.name, score };
  });

  scores.sort((a, b) => b.score - a.score);
  return scores[0]?.score > 0 ? scores[0].col : columns[0]?.name || null;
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
  const [excludedColumns, setExcludedColumns] = useState<Set<string>>(new Set());

  // Step 3
  const [folderName, setFolderName] = useState('');
  const [saveLocation, setSaveLocation] = useState<SaveLocation | null>(null);
  const [showLocationPicker, setShowLocationPicker] = useState(false);

  // Creating
  const [creating, setCreating] = useState(false);

  const currentIdx = STEPS.findIndex(s => s.id === currentStep);
  const color = objectTypeColor || '#2d72d2';
  const typeLower = objectTypeName.toLowerCase();
  const typePlural = pluralize(objectTypeName, rowCount);

  // Property columns (excluding name column and excluded columns)
  const propertyCols = useMemo(() =>
    columns.filter(c => c.name !== nameColumn && !excludedColumns.has(c.name)),
    [columns, nameColumn, excludedColumns]
  );

  // ── Load schema + ALL rows ──
  const loadSchemaAndRows = useCallback(async (datasetId: string) => {
    setLoadingSchema(true);
    setColumns([]); setAllRows([]); setRowCount(0); setSchemaError(null);
    setNameColumn(null); setNameAutoDetected(false); setExcludedColumns(new Set());

    try {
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

      if (data.rows && Array.isArray(data.rows) && data.rows.length > 0) {
        setAllRows(data.rows);
        setRowCount(data.rows.length);
      } else {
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

      // Auto-detect name column with weighted scoring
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
          nameColumn,
          excludedColumns: Array.from(excludedColumns),
          createdBy: 'manual-bulk',
          saveLocation: { projectId: saveLocation.projectId, folderId: saveLocation.folderId, folderName: folderName.trim() },
        }),
      });
      if (res.ok) onComplete();
      else { const err = await res.json().catch(() => ({})); alert(err.error || 'Failed to create objects'); }
    } catch { alert('Failed to create objects'); }
    finally { setCreating(false); }
  }, [selectedDataset, nameColumn, excludedColumns, saveLocation, folderName, objectTypeId, userId, onComplete]);

  const handleFileConfirm = useCallback((items: BrowsedItem[]) => {
    if (items.length > 0) setSelectedDataset(items[0]);
    setShowFileBrowser(false);
  }, []);

  const handleLocationSelect = useCallback((loc: LocationSelection) => {
    setSaveLocation({ projectId: loc.projectId, projectName: loc.projectName, folderId: loc.folderId, folderPath: loc.folderPath });
    setShowLocationPicker(false);
  }, []);

  const toggleExcludeColumn = useCallback((colName: string) => {
    setExcludedColumns(prev => {
      const next = new Set(prev);
      if (next.has(colName)) next.delete(colName);
      else next.add(colName);
      return next;
    });
  }, []);

  const isLastStep = currentStep === 'location';

  // First 3 sample object names for preview
  const sampleNames = useMemo(() => {
    if (!nameColumn || allRows.length === 0) return [];
    return allRows.slice(0, 3).map(r =>
      r[nameColumn] != null ? String(r[nameColumn]) : null
    ).filter(Boolean) as string[];
  }, [nameColumn, allRows]);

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
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round">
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

                {/* ═══ STEP 2: REVIEW (v8.0 redesign) ═══ */}
                {currentStep === 'review' && (
                  <>
                    <div className={styles.wizStepLabel}>STEP 2</div>
                    <h2 className={styles.wizStepTitle}>Review &amp; configure</h2>

                    {loadingSchema ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '24px 0', fontSize: 13, color: 'var(--ws-text-tertiary, #8b949e)' }}>
                        <div className={styles.spinner} /> Reading dataset…
                      </div>
                    ) : schemaError ? (
                      <div style={{ padding: '12px 16px', borderRadius: 8, background: '#fffbeb', border: '1px solid #fde68a', fontSize: 13, color: '#92400e' }}>{schemaError}</div>
                    ) : columns.length > 0 ? (
                      <>
                        {/* ── Conversion banner ── */}
                        <div style={{
                          display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px',
                          borderRadius: 8, background: 'rgba(45,114,210,0.06)',
                          border: '1px solid rgba(45,114,210,0.12)', marginBottom: 20,
                        }}>
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="2" strokeLinecap="round">
                            <path d="M5 12h14M12 5l7 7-7 7" />
                          </svg>
                          <span style={{ fontSize: 12.5, color: 'var(--ws-text, #1d1d1f)' }}>
                            <strong>{allRows.length} {allRows.length === 1 ? 'row' : 'rows'}</strong>
                            {' → '}
                            <strong>{allRows.length} {pluralize(typeLower, allRows.length)}</strong>.
                            {' '}Each row becomes one {typeLower}. All columns become properties.
                          </span>
                        </div>

                        {/* ── Name column: the key question ── */}
                        <div style={{ marginBottom: 20 }}>
                          <p className={styles.wizStepDesc} style={{ margin: '0 0 10px' }}>
                            Each {typeLower} needs a <strong>name</strong>. Which column has it?
                          </p>

                          <div style={{ position: 'relative' }}>
                            <select
                              className={styles.defInput}
                              value={nameColumn || ''}
                              onChange={e => { setNameColumn(e.target.value); setNameAutoDetected(false); }}
                              style={{
                                borderColor: nameAutoDetected ? '#22c55e' : undefined,
                                paddingRight: nameAutoDetected ? 120 : undefined,
                              }}
                            >
                              <option value="" disabled>Select a column…</option>
                              {columns.map(c => {
                                const sample = c.sampleValues?.[0];
                                return (
                                  <option key={c.name} value={c.name}>
                                    {c.name}{sample != null ? ` — e.g. "${String(sample).substring(0, 40)}"` : ''}
                                  </option>
                                );
                              })}
                            </select>

                            {nameAutoDetected && (
                              <span style={{
                                position: 'absolute', right: 36, top: '50%', transform: 'translateY(-50%)',
                                fontSize: 10, fontWeight: 600, color: '#15803d',
                                background: '#f0fdf4', padding: '2px 8px', borderRadius: 4,
                                border: '1px solid #bbf7d0',
                              }}>
                                ✓ auto-detected
                              </span>
                            )}
                          </div>
                        </div>

                        {/* ── Visual preview: what the objects will look like ── */}
                        {nameColumn && allRows.length > 0 && (
                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ws-text, #1d1d1f)', textTransform: 'uppercase', letterSpacing: '0.3px' }}>
                                Preview — {allRows.length} {pluralize(typeLower, allRows.length)}
                              </span>
                            </div>

                            {/* Object cards: first 3 as visual cards */}
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: allRows.length > 3 ? 12 : 0 }}>
                              {allRows.slice(0, 3).map((row, i) => {
                                const name = row[nameColumn!] != null ? String(row[nameColumn!]) : `Unnamed ${typeLower}`;
                                const props = propertyCols.slice(0, 5);

                                return (
                                  <div key={i} style={{
                                    display: 'flex', alignItems: 'flex-start', gap: 12,
                                    padding: '12px 14px', borderRadius: 8,
                                    border: '1px solid var(--ws-border, #e5e7eb)',
                                    background: 'var(--ws-bg-elevated, #fff)',
                                  }}>
                                    {/* Object icon */}
                                    <div style={{
                                      width: 32, height: 32, borderRadius: 8,
                                      background: `${color}15`, border: `1px solid ${color}30`,
                                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                                      flexShrink: 0,
                                    }}>
                                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.8">
                                        <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                                      </svg>
                                    </div>

                                    {/* Object content */}
                                    <div style={{ flex: 1, minWidth: 0 }}>
                                      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text, #1d1d1f)', marginBottom: 4 }}>
                                        {name}
                                      </div>
                                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px' }}>
                                        {props.map(c => {
                                          const val = row[c.name];
                                          return (
                                            <span key={c.name} style={{ fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)' }}>
                                              <span style={{ color: 'var(--ws-text-secondary, #57606a)', fontWeight: 500 }}>{c.name}:</span>
                                              {' '}{val != null ? String(val).substring(0, 30) : '—'}
                                            </span>
                                          );
                                        })}
                                        {propertyCols.length > 5 && (
                                          <span style={{ fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)' }}>
                                            +{propertyCols.length - 5} more
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>

                            {/* Remaining rows as compact table */}
                            {allRows.length > 3 && (
                              <div style={{
                                borderRadius: 8, border: '1px solid var(--ws-border, #e5e7eb)',
                                overflow: 'hidden',
                              }}>
                                <div style={{ maxHeight: 200, overflowY: 'auto', overflowX: 'auto' }}>
                                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                                    <thead>
                                      <tr>
                                        <th style={thStyle}>
                                          <span style={{ color, marginRight: 4 }}>●</span>
                                          Name
                                        </th>
                                        {propertyCols.slice(0, 4).map(c => (
                                          <th key={c.name} style={thStyle}>{c.name}</th>
                                        ))}
                                        {propertyCols.length > 4 && (
                                          <th style={{ ...thStyle, fontWeight: 500, textTransform: 'none', letterSpacing: 0, color: 'var(--ws-text-tertiary, #8b949e)' }}>
                                            +{propertyCols.length - 4} cols
                                          </th>
                                        )}
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {allRows.slice(3).map((row, i) => (
                                        <tr key={i + 3} style={{ borderBottom: '1px solid var(--ws-border, #f0f0f0)' }}>
                                          <td style={tdNameStyle}>
                                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                              <span style={{ width: 6, height: 6, borderRadius: '50%', background: color, flexShrink: 0 }} />
                                              {row[nameColumn!] != null ? String(row[nameColumn!]) : <em style={{ color: '#d0d7de' }}>unnamed</em>}
                                            </span>
                                          </td>
                                          {propertyCols.slice(0, 4).map(c => (
                                            <td key={c.name} style={tdStyle}>
                                              {row[c.name] != null ? String(row[c.name]).substring(0, 40) : <span style={{ color: '#d0d7de' }}>—</span>}
                                            </td>
                                          ))}
                                          {propertyCols.length > 4 && <td style={{ ...tdStyle, color: '#d0d7de' }}>…</td>}
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </div>
                            )}

                            {/* ── Column mapping summary ── */}
                            <div style={{
                              marginTop: 16, padding: '12px 14px', borderRadius: 8,
                              background: 'var(--ws-bg-secondary, #f6f8fa)',
                              border: '1px solid var(--ws-border, #e5e7eb)',
                            }}>
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                                <span style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.3px', color: 'var(--ws-text-secondary, #57606a)' }}>
                                  Column → Property mapping
                                </span>
                                <span style={{ fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)' }}>
                                  {propertyCols.length} properties per {typeLower}
                                </span>
                              </div>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                {/* Name column chip */}
                                <span style={{
                                  display: 'inline-flex', alignItems: 'center', gap: 4,
                                  padding: '3px 10px', borderRadius: 12,
                                  background: `${color}15`, border: `1px solid ${color}30`,
                                  fontSize: 11, fontWeight: 600, color,
                                }}>
                                  ● {nameColumn} → name
                                </span>

                                {/* Property chips */}
                                {columns.filter(c => c.name !== nameColumn).map(c => {
                                  const isExcluded = excludedColumns.has(c.name);
                                  return (
                                    <button
                                      key={c.name}
                                      onClick={() => toggleExcludeColumn(c.name)}
                                      style={{
                                        display: 'inline-flex', alignItems: 'center', gap: 4,
                                        padding: '3px 10px', borderRadius: 12,
                                        background: isExcluded ? 'transparent' : 'var(--ws-bg-elevated, #fff)',
                                        border: `1px solid ${isExcluded ? 'var(--ws-border, #d0d7de)' : 'var(--ws-border, #e5e7eb)'}`,
                                        fontSize: 11, color: isExcluded ? 'var(--ws-text-tertiary, #8b949e)' : 'var(--ws-text-secondary, #57606a)',
                                        cursor: 'pointer', fontFamily: 'inherit',
                                        textDecoration: isExcluded ? 'line-through' : 'none',
                                        opacity: isExcluded ? 0.5 : 1,
                                        transition: 'all 0.15s',
                                      }}
                                      title={isExcluded ? `Click to include ${c.name}` : `Click to exclude ${c.name}`}
                                    >
                                      {c.name}
                                      {isExcluded && (
                                        <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" style={{ opacity: 0.5 }}>
                                          <line x1="4" y1="4" x2="12" y2="12" /><line x1="12" y1="4" x2="4" y2="12" />
                                        </svg>
                                      )}
                                    </button>
                                  );
                                })}
                              </div>
                              {excludedColumns.size > 0 && (
                                <div style={{ marginTop: 6, fontSize: 10, color: 'var(--ws-text-tertiary, #8b949e)' }}>
                                  {excludedColumns.size} column{excludedColumns.size !== 1 ? 's' : ''} excluded — click to re-include
                                </div>
                              )}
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