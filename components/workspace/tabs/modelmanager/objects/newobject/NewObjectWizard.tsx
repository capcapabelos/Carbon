// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/objecttype/NewObjectWizard.tsx — v2
// ═══════════════════════════════════════════════════════════════════
// Mini-wizard for manual object creation from a dataset.
//
// Step 1 — FileBrowserModal (shared component): browse & select a dataset.
//          ONLY datasets are selectable — files, pages, etc. are greyed out.
//
// Step 2 — "Configure": choose primary key column, review columns,
//          confirm name. Auto-suggests primary key from heuristics.
//
// On confirm → calls /api/model/objects POST to create the object.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useCallback } from 'react';
import FileBrowserModal, { type BrowsedItem } from '@/components/workspace/tabs/modelmanager/FileBrowserModal';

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
  sample?: string;
}

type Step = 'select' | 'configure';

// ─────────────────────────────────────────────────────────────────
// ICONS
// ─────────────────────────────────────────────────────────────────

function DatasetIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="#2d72d2" strokeWidth="1.5">
      <rect x="2" y="3" width="14" height="12" rx="2" /><path d="M2 7h14M2 11h14M7 3v12" />
    </svg>
  );
}

// ─────────────────────────────────────────────────────────────────
// PRIMARY KEY HEURISTIC
// ─────────────────────────────────────────────────────────────────

function suggestPrimaryKey(columns: ColumnInfo[]): string | null {
  const names = columns.map(c => c.name.toLowerCase());
  const patterns = [
    /^id$/,
    /^primary.?key$/,
    /^uuid$/,
    /_id$/,
    /^document.?id$/,
    /^record.?id$/,
    /^code$/,
    /^key$/,
    /^name$/,
    /^nombre$/,
    /^id_.*/,
  ];
  for (const pattern of patterns) {
    const idx = names.findIndex(n => pattern.test(n));
    if (idx >= 0) return columns[idx].name;
  }
  const firstStr = columns.find(c => c.type === 'string' || c.type === 'text');
  return firstStr?.name || columns[0]?.name || null;
}

// ─────────────────────────────────────────────────────────────────
// STYLES (inline, Foundry aesthetic with --ws- tokens)
// ─────────────────────────────────────────────────────────────────

const S = {
  overlay: {
    position: 'fixed' as const, inset: 0, zIndex: 1000,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    background: 'rgba(0,0,0,0.45)',
    animation: 'nwFadeIn 0.15s ease both',
  },
  modal: {
    display: 'flex', flexDirection: 'column' as const,
    width: 520, maxWidth: '94vw', height: 'auto', maxHeight: '80vh',
    background: 'var(--ws-bg-elevated, #fff)',
    borderRadius: 10,
    border: '1px solid var(--ws-border, #e5e7eb)',
    boxShadow: '0 20px 60px rgba(0,0,0,0.2)',
    overflow: 'hidden',
    animation: 'nwSlideIn 0.2s ease both',
  },
  header: {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
    padding: '14px 20px', borderBottom: '1px solid var(--ws-border, #e5e7eb)',
    flexShrink: 0,
  },
  headerTitle: {
    fontSize: 15, fontWeight: 600, color: 'var(--ws-text, #1d1d1f)',
    display: 'flex', alignItems: 'center', gap: 8,
  },
  closeBtn: {
    width: 28, height: 28, display: 'flex', alignItems: 'center', justifyContent: 'center',
    border: 'none', background: 'none', color: 'var(--ws-text-tertiary, #8b949e)',
    cursor: 'pointer', borderRadius: 6,
  },
  configSection: { padding: '12px 20px' },
  configLabel: {
    fontSize: 12, fontWeight: 600, color: 'var(--ws-text, #1d1d1f)',
    marginBottom: 6, display: 'flex', alignItems: 'center', gap: 4,
  },
  configHint: {
    fontSize: 11.5, color: 'var(--ws-text-tertiary, #8b949e)',
    marginBottom: 8, lineHeight: 1.5,
  },
  nameInput: {
    width: '100%', padding: '8px 12px', borderRadius: 6,
    border: '1px solid var(--ws-border, #d0d7de)',
    background: 'var(--ws-bg-elevated, #fff)',
    color: 'var(--ws-text, #1d1d1f)',
    fontSize: 13, fontFamily: 'inherit', boxSizing: 'border-box' as const,
    outline: 'none',
  },
  pkSelect: {
    width: '100%', padding: '8px 12px', borderRadius: 6,
    border: '1px solid var(--ws-border, #d0d7de)',
    background: 'var(--ws-bg-elevated, #fff)',
    color: 'var(--ws-text, #1d1d1f)',
    fontSize: 13, fontFamily: 'inherit',
  },
  pkSuggestion: {
    display: 'inline-flex', alignItems: 'center', gap: 3,
    fontSize: 10, color: '#15803d', marginLeft: 8, fontWeight: 500,
  },
  loading: {
    display: 'flex', alignItems: 'center', gap: 6, padding: '16px 12px',
    fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)',
  },
  footer: {
    display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8,
    padding: '12px 20px', borderTop: '1px solid var(--ws-border, #e5e7eb)',
    flexShrink: 0,
  },
  btnCancel: {
    padding: '7px 16px', borderRadius: 6, border: '1px solid var(--ws-border, #d0d7de)',
    background: 'var(--ws-bg-elevated, #fff)', color: 'var(--ws-text, #1d1d1f)',
    fontSize: 13, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit',
  },
  btnPrimary: {
    padding: '7px 20px', borderRadius: 6, border: 'none',
    background: '#2d72d2', color: '#fff',
    fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
  },
  btnDisabled: { opacity: 0.5, cursor: 'not-allowed' as const },
};

// ─────────────────────────────────────────────────────────────────
// COMPONENT
// ─────────────────────────────────────────────────────────────────

export default function NewObjectWizard({ objectTypeId, objectTypeName, objectTypeColor, userId, onClose, onComplete }: Props) {
  const [step, setStep] = useState<Step>('select');

  // ── Selected dataset (from FileBrowserModal) ──
  const [selectedDataset, setSelectedDataset] = useState<BrowsedItem | null>(null);
  const [columns, setColumns] = useState<ColumnInfo[]>([]);
  const [loadingColumns, setLoadingColumns] = useState(false);

  // ── Configure step ──
  const [primaryKeyCol, setPrimaryKeyCol] = useState<string | null>(null);
  const [objectName, setObjectName] = useState('');
  const [creating, setCreating] = useState(false);

  // ── Load columns for selected dataset ──
  const loadColumns = useCallback(async (dataset: BrowsedItem) => {
    setLoadingColumns(true);
    setColumns([]);
    try {
      const sourceId = dataset.sourceId;
      if (sourceId) {
        const res = await fetch(`/api/integrations/sources/${sourceId}/schema?userId=${userId}`);
        if (res.ok) {
          const data = await res.json();
          const cols = (data.columns || data.schema || []).map((c: any) => ({
            name: c.column_name || c.name,
            type: c.data_type || c.type || 'string',
            sample: c.sample,
          }));
          setColumns(cols);
          setPrimaryKeyCol(suggestPrimaryKey(cols));
          setLoadingColumns(false);
          return;
        }
      }
      // Fallback: try fetching by dataset ID
      const res = await fetch(`/api/projects?userId=${userId}&scope=schema&datasetId=${dataset.id}`);
      if (res.ok) {
        const data = await res.json();
        const cols = (data.columns || []).map((c: any) => ({
          name: c.name || c.column_name,
          type: c.type || c.data_type || 'string',
        }));
        setColumns(cols);
        setPrimaryKeyCol(suggestPrimaryKey(cols));
      }
    } catch (e) { console.error('[NewObjectWizard] Load columns:', e); }
    setLoadingColumns(false);
  }, [userId]);

  // ── Handle FileBrowserModal confirm ──
  const handleBrowserConfirm = useCallback((items: BrowsedItem[]) => {
    if (items.length === 0) return;
    const dataset = items[0]; // single mode — only 1 item
    setSelectedDataset(dataset);
    setObjectName('');
    setStep('configure');
    loadColumns(dataset);
  }, [loadColumns]);

  // ── Create object ──
  const handleCreate = useCallback(async () => {
    if (!selectedDataset || !objectName.trim()) return;
    setCreating(true);
    try {
      const properties: Record<string, any> = {};
      for (const col of columns) {
        if (col.name !== primaryKeyCol) {
          properties[col.name] = null;
        }
      }

      const res = await fetch('/api/model/objects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          objectTypeId,
          userId,
          name: objectName.trim(),
          properties,
          datasetIds: [selectedDataset.id],
          createdBy: 'manual',
        }),
      });

      if (res.ok) {
        onComplete();
      } else {
        const err = await res.json().catch(() => ({}));
        alert(err.error || 'Failed to create object');
      }
    } catch (e) {
      console.error('[NewObjectWizard] Create error:', e);
      alert('Failed to create object');
    } finally {
      setCreating(false);
    }
  }, [selectedDataset, objectName, columns, primaryKeyCol, objectTypeId, userId, onComplete]);

  // ═══════════════════════════════════════════════════
  // RENDER — SELECT DATASET STEP (FileBrowserModal)
  // ═══════════════════════════════════════════════════

  if (step === 'select') {
    return (
      <FileBrowserModal
        userId={userId}
        mode="single"
        title="Select a dataset"
        confirmLabel="Select dataset"
        selectableTypes={['dataset']}
        onConfirm={handleBrowserConfirm}
        onClose={onClose}
      />
    );
  }

  // ═══════════════════════════════════════════════════
  // RENDER — CONFIGURE STEP
  // ═══════════════════════════════════════════════════

  return (
    <>
      <style>{`@keyframes nwFadeIn{from{opacity:0}to{opacity:1}}@keyframes nwSlideIn{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:translateY(0)}}@keyframes spin{from{transform:rotate(0)}to{transform:rotate(360deg)}}`}</style>
      <div style={S.overlay} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
        <div style={S.modal}>
          {/* Header */}
          <div style={S.header}>
            <span style={S.headerTitle}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={objectTypeColor || '#2d72d2'} strokeWidth="2" strokeLinecap="round">
                <path d="M12 5v14M5 12h14" />
              </svg>
              New {objectTypeName}
            </span>
            <button style={S.closeBtn} onClick={onClose}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
            </button>
          </div>

          {/* Dataset info banner */}
          <div style={{ padding: '12px 20px', background: 'rgba(45,114,210,0.04)', borderBottom: '1px solid var(--ws-border, #e5e7eb)', display: 'flex', alignItems: 'center', gap: 8 }}>
            <DatasetIcon />
            <span style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--ws-text, #1d1d1f)' }}>
              {selectedDataset?.displayName || selectedDataset?.name || 'Dataset'}
            </span>
            <button onClick={() => setStep('select')} style={{ marginLeft: 'auto', fontSize: 11, color: '#2d72d2', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit', fontWeight: 500 }}>
              Change
            </button>
          </div>

          {/* Object name */}
          <div style={S.configSection}>
            <div style={S.configLabel}>Object name *</div>
            <input
              style={S.nameInput}
              placeholder={`Enter ${objectTypeName.toLowerCase()} name…`}
              value={objectName}
              onChange={e => setObjectName(e.target.value)}
              autoFocus
            />
          </div>

          {/* Primary key selector */}
          <div style={{ ...S.configSection, paddingTop: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center' }}>
              <span style={S.configLabel}>Primary key column</span>
              {primaryKeyCol && (
                <span style={S.pkSuggestion}>
                  <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 8.5l3.5 3.5 6.5-8" /></svg>
                  auto-detected
                </span>
              )}
            </div>
            <div style={S.configHint}>
              The primary key uniquely identifies each object. Choose a column that has unique values for each row.
            </div>
            {loadingColumns ? (
              <div style={S.loading}><div style={{ width: 14, height: 14, border: '2px solid #e5e7eb', borderTopColor: '#2d72d2', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} /> Loading columns…</div>
            ) : (
              <select style={S.pkSelect} value={primaryKeyCol || ''} onChange={e => setPrimaryKeyCol(e.target.value)}>
                <option value="" disabled>Select a column…</option>
                {columns.map(c => (
                  <option key={c.name} value={c.name}>{c.name} ({c.type})</option>
                ))}
              </select>
            )}
          </div>

          {/* Columns preview */}
          {columns.length > 0 && (
            <div style={{ ...S.configSection, paddingTop: 0 }}>
              <div style={S.configLabel}>Schema ({columns.length} columns)</div>
              <div style={{ maxHeight: 160, overflowY: 'auto', borderRadius: 6, border: '1px solid var(--ws-border, #e5e7eb)' }}>
                {columns.map(c => (
                  <div key={c.name} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '5px 12px', borderBottom: '1px solid var(--ws-border, #f0f0f0)', fontSize: 12 }}>
                    <span style={{ fontWeight: c.name === primaryKeyCol ? 600 : 400, color: c.name === primaryKeyCol ? '#2d72d2' : 'var(--ws-text, #1d1d1f)' }}>
                      {c.name === primaryKeyCol && '🔑 '}{c.name}
                    </span>
                    <span style={{ fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)' }}>{c.type}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Footer */}
          <div style={S.footer}>
            <button style={S.btnCancel} onClick={() => setStep('select')}>Back</button>
            <button
              style={{ ...S.btnPrimary, ...((!objectName.trim() || creating) ? S.btnDisabled : {}) }}
              disabled={!objectName.trim() || creating}
              onClick={handleCreate}
            >
              {creating ? 'Creating…' : `Create ${objectTypeName}`}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}