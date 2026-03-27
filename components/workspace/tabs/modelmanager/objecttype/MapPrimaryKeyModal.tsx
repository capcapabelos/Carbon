// components/workspace/tabs/modelmanager/objecttype/MapPrimaryKeyModal.tsx
// Modal shown after linking a new dataset to an object type with an existing PK.
// Asks the user to select which column in the new dataset maps to the primary key.
'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import styles from './objecttype.module.css';
import { renderDataTypeIcon, renderIconByName } from './IconColorPicker';

interface Column {
  name: string;
  type: string;
  nullable: boolean;
  sampleValues: any[];
}

interface Props {
  objectTypeId: string;
  objectTypeName: string;
  primaryKeyColumn: string;
  primaryKeyType: string;
  datasetId: string;
  datasetName: string;
  userId: string;
  onConfirm: (keyColumn: string) => void;
  onClose: () => void;
}

const NUMERIC_TYPES = ['Number', 'Integer', 'Long', 'Float', 'Double', 'Decimal', 'Numeric', 'BigInt'];
const STRING_TYPES = ['Text', 'String', 'Varchar', 'Character'];

function typesCompatible(colType: string, pkType: string): boolean {
  if (!colType || !pkType) return true;
  if (colType === pkType) return true;
  const cn = colType.toLowerCase();
  const pn = pkType.toLowerCase();
  if (cn === pn) return true;
  if (NUMERIC_TYPES.some(t => t.toLowerCase() === cn) && NUMERIC_TYPES.some(t => t.toLowerCase() === pn)) return true;
  if (STRING_TYPES.some(t => t.toLowerCase() === cn) && STRING_TYPES.some(t => t.toLowerCase() === pn)) return true;
  // Treat varchar/character as string
  const strPatterns = ['character', 'varchar', 'text', 'string', 'char'];
  const isColStr = strPatterns.some(p => cn.includes(p)) || STRING_TYPES.some(t => t.toLowerCase() === cn);
  const isPkStr = strPatterns.some(p => pn.includes(p)) || STRING_TYPES.some(t => t.toLowerCase() === pn);
  if (isColStr && isPkStr) return true;
  return false;
}

export default function MapPrimaryKeyModal({
  objectTypeId, objectTypeName, primaryKeyColumn, primaryKeyType,
  datasetId, datasetName, userId, onConfirm, onClose,
}: Props) {
  const [columns, setColumns] = useState<Column[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState('');
  const [hovered, setHovered] = useState('');
  const [search, setSearch] = useState('');
  const [sourceService, setSourceService] = useState('');
  const [tooltipInfo, setTooltipInfo] = useState<{ text: string; top: number; left: number } | null>(null);

  // Fetch dataset schema
  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/model/schema?datasetId=${datasetId}&userId=${userId}`);
        if (!res.ok) return;
        const data = await res.json();
        setColumns(data.columns || []);
        setSourceService(data.sourceService || '');
      } catch (err) {
        console.error('[MapPK] Schema fetch error:', err);
      } finally {
        setLoading(false);
      }
    })();
  }, [datasetId, userId]);

  const filtered = useMemo(() => {
    if (!search.trim()) return columns;
    return columns.filter(c => c.name.toLowerCase().includes(search.trim().toLowerCase()));
  }, [columns, search]);

  const hoveredCol = useMemo(() => columns.find(c => c.name === (hovered || selected)), [columns, hovered, selected]);

  const selectedCol = columns.find(c => c.name === selected);
  const isCompatible = selectedCol ? typesCompatible(selectedCol.type, primaryKeyType) : true;

  const handleConfirm = useCallback(() => {
    if (selected && isCompatible) onConfirm(selected);
  }, [selected, isCompatible, onConfirm]);

  return (
    <div className={styles.wizOverlay} onClick={onClose}>
      <div className={styles.wizModal} style={{ width: 640 }} onClick={e => e.stopPropagation()}>
        {/* Header */}
        <div className={styles.wizHeader}>
          <div>
            <div className={styles.wizTitle}>
              {renderIconByName('key', 18, '#2d72d2')}
              Map primary key
            </div>
            <div className={styles.wizSubtitle}>
              Primary key &ldquo;<strong>{primaryKeyColumn}</strong>&rdquo; is used to consolidate <strong>{objectTypeName}</strong> across multiple backing datasets.
              Select a column with values matching &ldquo;<strong>{primaryKeyColumn}</strong>&rdquo;
            </div>
          </div>
          <button className={styles.wizCloseBtn} onClick={onClose}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Body */}
        <div style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>
          {/* Left: column list */}
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', borderRight: '1px solid var(--ws-border, rgba(0,0,0,0.06))' }}>
            {/* Search */}
            <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.06))', display: 'flex', alignItems: 'center', gap: 8 }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#8b949e" strokeWidth="2" strokeLinecap="round">
                <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <input
                style={{ flex: 1, border: 'none', outline: 'none', fontSize: 13, background: 'transparent', color: 'var(--ws-text, #24292f)', fontFamily: 'inherit' }}
                placeholder="Search..."
                value={search}
                onChange={e => setSearch(e.target.value)}
                autoFocus
              />
            </div>
            {/* List */}
            <div style={{ flex: 1, overflowY: 'auto', padding: '4px 0' }}>
              {loading ? (
                <div style={{ padding: 24, textAlign: 'center', color: 'var(--ws-text-tertiary, #8b949e)', fontSize: 13 }}>
                  Loading columns...
                </div>
              ) : filtered.length === 0 ? (
                <div style={{ padding: 24, textAlign: 'center', color: 'var(--ws-text-tertiary, #8b949e)', fontSize: 13 }}>
                  No columns found
                </div>
              ) : (
                filtered.map(col => {
                  const compatible = typesCompatible(col.type, primaryKeyType);
                  const isSelected = col.name === selected;
                  const isHovered = col.name === hovered;
                  return (
                    <div
                      key={col.name}
                      onClick={() => { if (compatible) setSelected(col.name); }}
                      onMouseEnter={(e) => {
                        setHovered(col.name);
                        if (!compatible) {
                          const rect = e.currentTarget.getBoundingClientRect();
                          setTooltipInfo({ text: `Type "${col.type}" is not compatible with primary key type "${primaryKeyType}"`, top: rect.bottom + 4, left: rect.left + rect.width / 2 });
                        } else {
                          setTooltipInfo(null);
                        }
                      }}
                      onMouseLeave={() => { setHovered(''); setTooltipInfo(null); }}
                      style={{
                        display: 'flex', alignItems: 'center', gap: 8,
                        padding: '8px 14px', cursor: compatible ? 'pointer' : 'not-allowed',
                        background: isSelected ? 'rgba(45,114,210,0.08)' : isHovered && compatible ? 'var(--ws-bg-hover, rgba(0,0,0,0.04))' : 'transparent',
                        fontWeight: isSelected ? 600 : 400,
                        opacity: compatible ? 1 : 0.35,
                        transition: 'background 0.1s',
                      }}
                    >
                      <span style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
                        {renderDataTypeIcon(col.type, 14)}
                      </span>
                      <span style={{ flex: 1, fontSize: 13, color: 'var(--ws-text, #24292f)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {col.name}
                      </span>
                      {isSelected && (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="3" strokeLinecap="round">
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right: detail panel */}
          <div style={{
            width: 220, flexShrink: 0, padding: 16, background: 'var(--ws-bg-subtle, #fafbfc)',
            display: 'flex', flexDirection: 'column', gap: 12, overflowY: 'auto',
          }}>
            {hoveredCol ? (
              <>
                <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ws-text, #24292f)' }}>{hoveredCol.name}</div>
                <div>
                  <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--ws-text-tertiary, #8b949e)', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Type</div>
                  <div style={{ fontSize: 13, color: 'var(--ws-text, #24292f)', display: 'flex', alignItems: 'center', gap: 6 }}>
                    {renderDataTypeIcon(hoveredCol.type, 14)}
                    {hoveredCol.type}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--ws-text-tertiary, #8b949e)', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Datasource</div>
                  <div style={{ fontSize: 12, color: 'var(--ws-text, #24292f)', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="1.5" strokeLinecap="round">
                      <ellipse cx="12" cy="5" rx="9" ry="3" />
                      <path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3" />
                      <path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5" />
                    </svg>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{datasetName}</span>
                  </div>
                </div>
                {hoveredCol.sampleValues && hoveredCol.sampleValues.length > 0 && (
                  <div>
                    <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--ws-text-tertiary, #8b949e)', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Sample values</div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      {hoveredCol.sampleValues.slice(0, 5).map((v, i) => (
                        <div key={i} style={{ fontSize: 11, fontFamily: "'SF Mono','Menlo','Consolas',monospace", color: 'var(--ws-text-secondary, #57606a)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {v === null ? <em style={{ color: '#8b949e' }}>null</em> : String(v)}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)', padding: '20px 0', textAlign: 'center' }}>
                Hover over a column to see details
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          padding: '12px 20px', borderTop: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
          background: 'var(--ws-bg-subtle, #fafbfc)',
        }}>
          <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)' }}>
            {selected
              ? <>Selected: <strong style={{ color: 'var(--ws-text, #24292f)' }}>{selected}</strong> {!isCompatible && <span style={{ color: '#cf222e' }}>(incompatible type)</span>}</>
              : `${columns.length} columns available`
            }
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              onClick={onClose}
              style={{
                padding: '7px 16px', fontSize: 13, fontWeight: 500, borderRadius: 6,
                border: '1px solid var(--ws-border, rgba(0,0,0,0.12))',
                background: 'var(--ws-bg-elevated, #fff)', color: 'var(--ws-text, #24292f)',
                cursor: 'pointer', fontFamily: 'inherit',
              }}
            >
              Skip
            </button>
            <button
              onClick={handleConfirm}
              disabled={!selected || !isCompatible}
              style={{
                padding: '7px 16px', fontSize: 13, fontWeight: 600, borderRadius: 6,
                border: 'none', background: selected && isCompatible ? '#2d72d2' : '#8b949e',
                color: '#fff', cursor: selected && isCompatible ? 'pointer' : 'not-allowed',
                fontFamily: 'inherit', opacity: selected && isCompatible ? 1 : 0.6,
              }}
            >
              Confirm
            </button>
          </div>
        </div>
      </div>

      {/* Disabled item tooltip — separate portal for z-index */}
      {tooltipInfo && createPortal(
        <div className={styles.pkPickerTooltip} style={{ top: tooltipInfo.top, left: tooltipInfo.left }}>
          <div className={styles.pkPickerTooltipArrow} />
          {tooltipInfo.text}
        </div>,
        document.body
      )}
    </div>
  );
}
