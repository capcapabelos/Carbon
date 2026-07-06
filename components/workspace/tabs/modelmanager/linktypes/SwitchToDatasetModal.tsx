// ═══════════════════════════════════════════════════════════════════
// SwitchToDatasetModal.tsx
// Modal to switch a link type from FK-based to dataset-backed (join table)
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import s from './linktypes.module.css';
import { renderIconByName } from '../objecttype/IconColorPicker';
import WarehousePickerModal, { type WarehousePick } from '@/components/workspace/shared/WarehousePickerModal';

interface ColOption {
  column_name: string;
  display_name: string;
  data_type: string;
}

interface Props {
  userId: string;
  sourceName: string;
  targetName: string;
  sourcePkType?: string;
  targetPkType?: string;
  onCancel: () => void;
  onConfirm: (dataset: { id: string; name: string; sourceColumn: string; targetColumn: string }) => void;
}

export default function SwitchToDatasetModal({ userId, sourceName, targetName, sourcePkType, targetPkType, onCancel, onConfirm }: Props) {
  const [dataset, setDataset] = useState<WarehousePick | null>(null);
  const [columns, setColumns] = useState<ColOption[]>([]);
  const [sourceCol, setSourceCol] = useState('');
  const [targetCol, setTargetCol] = useState('');
  const [loading, setLoading] = useState(false);
  const [showBrowser, setShowBrowser] = useState(false);

  // Load columns when dataset selected
  useEffect(() => {
    if (!dataset) { setColumns([]); setSourceCol(''); setTargetCol(''); return; }
    (async () => {
      setLoading(true);
      try {
        const dsId = dataset.sourceId || dataset.id;
        const res = await fetch(`/api/model/schema?datasetId=${dsId}`);
        if (!res.ok) return;
        const data = await res.json();
        setColumns((data.columns || []).map((c: any) => ({
          column_name: c.name || c.column_name,
          display_name: c.name || c.display_name || c.column_name,
          data_type: c.type || c.data_type || 'Text',
        })));
      } catch {}
      finally { setLoading(false); }
    })();
  }, [dataset, userId]);

  const canConfirm = !!dataset && !!sourceCol && !!targetCol && sourceCol !== targetCol;

  return createPortal(
    <div className={s.sdOverlay}>
      <div className={s.sdModal}>
        {/* Header */}
        <div className={s.sdHeader}>
          <strong>Update link type to dataset-backed</strong>
          <button className={s.sdClose} onClick={onCancel}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Body */}
        <div className={s.sdBody}>
          <div className={s.sdWarning}>
            This will change the cardinality of this link type to many-to-many. This link type is only supported via
            the use of a join table. You will need to have a dataset ready that has a foreign key to both object types
            in your link type.
          </div>

          {/* Dataset selector */}
          <div className={s.sdSectionLabel}>
            Select join table dataset
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="2" strokeLinecap="round" style={{ marginLeft: 4 }}>
              <circle cx="12" cy="12" r="10" /><path d="M12 16v-4M12 8h.01" />
            </svg>
          </div>

          {dataset ? (
            <div className={s.sdDatasetSelected}>
              <div className={s.sdDatasetInfo}>
                {renderIconByName('th', 16, '#2D8659')}
                <div>
                  <div className={s.sdDatasetName}>{dataset.displayName || dataset.name}</div>
                  {dataset.projectName && (
                    <div className={s.sdDatasetPath}>/{dataset.projectName}</div>
                  )}
                </div>
              </div>
              <button className={s.sdUndoBtn} onClick={() => { setDataset(null); setSourceCol(''); setTargetCol(''); setColumns([]); }}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <polyline points="1 4 1 10 7 10" /><path d="M3.51 15a9 9 0 105.64-11.36L1 10" />
                </svg>
                Undo
              </button>
            </div>
          ) : (
            <div className={s.sdDatasetPicker}>
              {renderIconByName('search', 14, '#8b949e')}
              <span className={s.sdDatasetPlaceholder}>No join table selected</span>
              <button className={s.sdSelectBtn} onClick={() => setShowBrowser(true)}>
                {renderIconByName('th', 13, 'currentColor')}
                Select join table
              </button>
            </div>
          )}

          {/* Column matching */}
          {loading && (
            <div className={s.sdLoadingCols}>Loading columns…</div>
          )}

          {!loading && columns.length > 0 && (
            <div className={s.sdColumnsGrid}>
              <ColumnSelect
                label={`Column matching ${sourceName}`}
                value={sourceCol}
                columns={columns}
                otherValue={targetCol}
                onChange={setSourceCol}
                pkType={sourcePkType}
              />
              <ColumnSelect
                label={`Column matching ${targetName}`}
                value={targetCol}
                columns={columns}
                otherValue={sourceCol}
                onChange={setTargetCol}
                pkType={targetPkType}
              />
            </div>
          )}
        </div>

        {/* Footer */}
        <div className={s.sdFooter}>
          <button className={s.sdCancelBtn} onClick={onCancel}>Cancel</button>
          <button
            className={s.sdConfirmBtn}
            disabled={!canConfirm}
            onClick={() => {
              if (!dataset) return;
              onConfirm({
                id: dataset.sourceId || dataset.id,
                name: dataset.displayName || dataset.name,
                sourceColumn: sourceCol,
                targetColumn: targetCol,
              });
            }}
          >
            Update to dataset-backed link type
          </button>
        </div>
      </div>

      {/* Warehouse picker sub-modal — pick the join table from the Warehouse
          tree; the pick carries datasets.id straight into the schema fetch
          (Strategy A) and the rebind payload. */}
      {showBrowser && (
        <WarehousePickerModal
          mode="single"
          title="Select join table dataset"
          selectableTypes={['dataset']}
          onConfirm={(items) => { if (items[0]) { setDataset(items[0]); } setShowBrowser(false); }}
          onClose={() => setShowBrowser(false)}
        />
      )}
    </div>,
    document.body
  );
}

// Normalize DB types to base types for comparison
function normalizeType(t: string): string {
  const lower = (t || '').toLowerCase().trim();
  if (lower.includes('int') || lower.includes('serial') || lower.includes('numeric') || lower.includes('decimal') || lower.includes('float') || lower.includes('double') || lower.includes('real') || lower === 'number') return 'number';
  if (lower.includes('bool')) return 'boolean';
  if (lower.includes('timestamp') || lower.includes('date') || lower.includes('time')) return 'datetime';
  if (lower.includes('json')) return 'json';
  if (lower.includes('uuid')) return 'uuid';
  // text, varchar, character varying, etc → string
  return 'string';
}

// ── Column select dropdown (rendered via portal to escape modal overflow) ──
function ColumnSelect({ label, value, columns, otherValue, onChange, pkType }: {
  label: string; value: string; columns: ColOption[]; otherValue: string; onChange: (v: string) => void; pkType?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [hovered, setHovered] = useState<ColOption | null>(null);
  const [pos, setPos] = useState({ top: 0, left: 0, width: 0 });
  const selected = columns.find(c => c.column_name === value);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const filtered = useMemo(() => {
    if (!search.trim()) return columns;
    return columns.filter(c =>
      c.column_name.toLowerCase().includes(search.toLowerCase()) ||
      c.display_name.toLowerCase().includes(search.toLowerCase())
    );
  }, [columns, search]);

  // Compute position from trigger
  const updatePos = useCallback(() => {
    if (!triggerRef.current) return;
    const r = triggerRef.current.getBoundingClientRect();
    setPos({ top: r.bottom + 4, left: r.left, width: Math.max(r.width, 460) });
  }, []);

  useEffect(() => {
    if (open) { updatePos(); setSearch(''); setHovered(null); }
  }, [open, updatePos]);

  useEffect(() => {
    if (!open) return;
    const handler = () => updatePos();
    window.addEventListener('scroll', handler, true);
    window.addEventListener('resize', handler);
    return () => { window.removeEventListener('scroll', handler, true); window.removeEventListener('resize', handler); };
  }, [open, updatePos]);

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t)) return;
      if (dropdownRef.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  return (
    <div className={s.sdColField}>
      <span className={s.sdColLabel}>
        {label}
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="2" strokeLinecap="round" style={{ marginLeft: 3 }}>
          <circle cx="12" cy="12" r="10" /><path d="M12 16v-4M12 8h.01" />
        </svg>
      </span>
      <button
        ref={triggerRef}
        className={`${s.sdColTrigger} ${value && otherValue && value === otherValue ? s.sdColTriggerError : ''}`}
        onClick={() => setOpen(!open)}
      >
        <span className={s.sdColTriggerText}>{selected?.display_name || 'Select column'}</span>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
          <polyline points={open ? '18 15 12 9 6 15' : '6 9 12 15 18 9'} />
        </svg>
      </button>
      {open && createPortal(
        <div
          ref={dropdownRef}
          className={s.sdColDropdownPortal}
          style={{ top: pos.top, left: pos.left, width: pos.width }}
        >
          <div className={s.sdColSearchRow}>
            {renderIconByName('search', 13, '#8b949e')}
            <input
              className={s.sdColSearchInput}
              placeholder="Select column"
              value={search}
              onChange={e => setSearch(e.target.value)}
              autoFocus
            />
          </div>
          <div className={s.sdColListWrap}>
            <div className={s.sdColList}>
              {filtered.map(c => {
                const isSelected = c.column_name === value;
                const typeMatch = !pkType || normalizeType(c.data_type) === normalizeType(pkType);
                const disabled = !typeMatch;
                return (
                  <button
                    key={c.column_name}
                    className={`${s.sdColItem} ${isSelected ? s.sdColItemActive : ''} ${disabled ? s.sdColItemDisabled : ''}`}
                    onClick={() => { if (!disabled) { onChange(c.column_name); setOpen(false); } }}
                    onMouseEnter={() => setHovered(c)}
                    title={disabled ? 'Column base type should be the same as the matching primary key.' : undefined}
                    disabled={disabled}
                  >
                    {renderIconByName('th-list', 13, disabled ? '#d0d7de' : '#8b949e')}
                    <span>{c.display_name || c.column_name}</span>
                    {isSelected && (
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="3" strokeLinecap="round"><polyline points="20 6 9 17 4 12" /></svg>
                    )}
                  </button>
                );
              })}
            </div>
            {hovered && (
              <div className={s.sdColPreview}>
                {renderIconByName('th-list', 16, '#2d72d2')}
                <div className={s.sdColPreviewName}>{hovered.display_name || hovered.column_name}</div>
                <div className={s.sdColPreviewMeta}>
                  <span className={s.sdColPreviewLabel}>Type</span>
                  <span className={s.sdColPreviewType}>{hovered.data_type}</span>
                </div>
                <div className={s.sdColPreviewMeta}>
                  <span className={s.sdColPreviewLabel}>Column</span>
                  <span>{hovered.column_name}</span>
                </div>
              </div>
            )}
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
