// components/workspace/tabs/modelmanager/objecttype/ColumnMapping.tsx
// Column mapping view: shows columns from all linked datasets and allows
// mapping them as object type properties (manual or automap-all).
'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import styles from './objecttype.module.css';
import type { ObjectTypeData, PropertyData } from './ObjectTypeView';
import { renderDataTypeIcon } from './IconColorPicker';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import PropertySidebar from './PropertySidebar';
import { PkBadge, TitleBadge, RoleTooltip, formatTypeLabel } from './PropertyRoleBadges';
import DeprecationBadge from './schema-resolution/DeprecationBadge';

interface Props {
  objectType: ObjectTypeData;
  properties: PropertyData[];
  userId: string;
  onPropertiesChanged?: () => void;
  onSidebarToggle?: (open: boolean) => void;
}

interface LinkedDataset {
  id: string;
  dataset_id: string;
  role: string;
  key_column: string | null;
  dataset_name: string | null;
  source_service: string | null;
  priority: number;
}

interface DatasetColumn {
  name: string;
  type: string;
  nullable: boolean;
  sampleValues: any[];
}

export default function ColumnMapping({ objectType, properties, userId, onPropertiesChanged, onSidebarToggle }: Props) {
  const [datasets, setDatasets] = useState<LinkedDataset[]>([]);
  const [datasetColumns, setDatasetColumns] = useState<Map<string, { columns: DatasetColumn[]; loading: boolean }>>(new Map());
  const [loading, setLoading] = useState(true);
  const [mappingCol, setMappingCol] = useState<string | null>(null); // "datasetId:colName" being mapped
  const [automapping, setAutomapping] = useState<string | null>(null); // datasetId being automapped
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set()); // collapsed dataset IDs
  const [selectedPropId, setSelectedPropId] = useState<string | null>(null);
  const [pendingSelectColumn, setPendingSelectColumn] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState<string | null>(null); // dataset_id with open context menu
  const [menuPos, setMenuPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const [removing, setRemoving] = useState<string | null>(null); // dataset_id being removed
  const menuBtnRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  // Notify parent when sidebar opens/closes
  useEffect(() => {
    onSidebarToggle?.(!!selectedPropId);
  }, [selectedPropId, onSidebarToggle]);

  // Clean up on unmount — close sidebar
  useEffect(() => {
    return () => { onSidebarToggle?.(false); };
  }, [onSidebarToggle]);

  // After properties refresh, auto-select the just-mapped property
  useEffect(() => {
    if (pendingSelectColumn) {
      const mapped = properties.find(p => p.column_name === pendingSelectColumn);
      if (mapped) {
        setSelectedPropId(mapped.id);
        setPendingSelectColumn(null);
      }
    }
  }, [properties, pendingSelectColumn]);

  // Load linked datasets
  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/model?objectTypeId=${objectType.id}`);
        if (!res.ok) return;
        const data = await res.json();
        setDatasets(data.datasets || []);
      } catch {} finally { setLoading(false); }
    })();
  }, [objectType.id, userId]);

  // Load schema for each dataset
  useEffect(() => {
    if (datasets.length === 0) return;
    datasets.forEach(ds => {
      if (datasetColumns.has(ds.dataset_id)) return;
      setDatasetColumns(prev => new Map(prev).set(ds.dataset_id, { columns: [], loading: true }));
      (async () => {
        try {
          const res = await fetch(`/api/model/schema?datasetId=${ds.dataset_id}`);
          if (!res.ok) return;
          const data = await res.json();
          setDatasetColumns(prev => new Map(prev).set(ds.dataset_id, { columns: data.columns || [], loading: false }));
        } catch {
          setDatasetColumns(prev => new Map(prev).set(ds.dataset_id, { columns: [], loading: false }));
        }
      })();
    });
  }, [datasets, userId]);

  // Build mapping: which columns are already mapped to properties
  // Match by source_dataset_id + column_name, or just column_name for legacy properties
  const mappedColumns = useMemo(() => {
    const map = new Map<string, PropertyData>(); // key: "datasetId:colName"
    for (const prop of properties) {
      if (prop.source_dataset_id) {
        // Explicit source dataset — match by dataset + column_name
        map.set(`${prop.source_dataset_id}:${prop.column_name}`, prop);
      } else if (prop.source !== 'enrichment' && prop.source !== 'manual' && prop.source !== 'computed') {
        // Legacy property without explicit source — match against all datasets
        for (const ds of datasets) {
          map.set(`${ds.dataset_id}:${prop.column_name}`, prop);
        }
      }
    }
    return map;
  }, [properties, datasets]);

  // Property exclusivity: each property (by display_name) can only be backed
  // by one dataset. The PK column is exempt from this rule.
  const propertyOwnership = useMemo(() => {
    const map = new Map<string, string>(); // display_name → source_dataset_id
    for (const prop of properties) {
      if (prop.column_name === objectType.primary_key_column) continue; // PK exempt
      if (prop.source_dataset_id && prop.display_name) {
        map.set(prop.display_name.toLowerCase(), prop.source_dataset_id);
      }
    }
    return map;
  }, [properties, objectType.primary_key_column]);

  // Check if mapping a column would conflict with an existing property
  const wouldConflict = useCallback((datasetId: string, colName: string): string | null => {
    const displayName = colName.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
    const owner = propertyOwnership.get(displayName.toLowerCase());
    if (owner && owner !== datasetId) {
      const ownerDs = datasets.find(d => d.dataset_id === owner);
      return `Property "${displayName}" is already backed by ${ownerDs?.dataset_name || 'another dataset'}`;
    }
    return null;
  }, [propertyOwnership, datasets]);

  // Map a single column as a new property
  const mapColumn = useCallback(async (datasetId: string, col: DatasetColumn) => {
    // Block if property with this display_name is already backed by another dataset
    if (wouldConflict(datasetId, col.name)) return;

    const key = `${datasetId}:${col.name}`;
    setMappingCol(key);
    try {
      // Check if property already exists with this column_name
      const existing = properties.find(p => p.column_name === col.name);
      if (existing) {
        // Update source_dataset_id on existing property
        await fetch('/api/model', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId, id: existing.id, resource: 'property',
            updates: { source_dataset_id: datasetId },
          }),
        });
      } else {
        // Create new property
        const displayName = col.name
          .replace(/_/g, ' ')
          .replace(/\b\w/g, c => c.toUpperCase());
        await fetch('/api/model', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId, id: objectType.id, resource: 'property',
            action: 'create',
            object_type_id: objectType.id,
            column_name: col.name,
            display_name: displayName,
            data_type: col.type || 'Text',
            source: 'dataset',
            source_dataset_id: datasetId,
            sort_order: properties.length,
          }),
        });
      }
      setPendingSelectColumn(col.name);
      onPropertiesChanged?.();
    } catch (err) {
      console.error('[ColumnMapping] Map error:', err);
    } finally {
      setMappingCol(null);
    }
  }, [objectType.id, userId, properties, onPropertiesChanged]);

  // Automap all unmapped columns for a dataset
  const automapAll = useCallback(async (datasetId: string) => {
    const dc = datasetColumns.get(datasetId);
    if (!dc) return;
    setAutomapping(datasetId);
    try {
      const unmapped = dc.columns.filter(col => !mappedColumns.has(`${datasetId}:${col.name}`));
      let mapped = 0;
      for (let i = 0; i < unmapped.length; i++) {
        const col = unmapped[i];
        // Skip if property with this display_name is already owned by another dataset
        if (wouldConflict(datasetId, col.name)) continue;
        const existing = properties.find(p => p.column_name === col.name);
        if (!existing) {
          const displayName = col.name
            .replace(/_/g, ' ')
            .replace(/\b\w/g, c => c.toUpperCase());
          await fetch('/api/model', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userId, id: objectType.id, resource: 'property',
              action: 'create',
              object_type_id: objectType.id,
              column_name: col.name,
              display_name: displayName,
              data_type: col.type || 'Text',
              source: 'dataset',
              source_dataset_id: datasetId,
                sort_order: properties.length + i,
            }),
          });
        }
      }
      onPropertiesChanged?.();
    } catch (err) {
      console.error('[ColumnMapping] Automap error:', err);
    } finally {
      setAutomapping(null);
    }
  }, [objectType.id, userId, datasetColumns, mappedColumns, properties, onPropertiesChanged]);

  // Remove a datasource with persistence
  const removeDataset = useCallback(async (datasetId: string) => {
    setRemoving(datasetId);
    setMenuOpen(null);
    try {
      await fetch('/api/model', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId, id: objectType.id, resource: 'datasets',
          datasetId, action: 'remove',
        }),
      });
      setDatasets(prev => prev.filter(d => d.dataset_id !== datasetId));
      onPropertiesChanged?.();
    } catch (err) {
      console.error('[ColumnMapping] Remove error:', err);
    } finally {
      setRemoving(null);
    }
  }, [objectType.id, userId, onPropertiesChanged]);

  if (loading) {
    return (
      <div className={styles.sectionBody}>
        <div className={styles.sectionEmpty}>
          <div className={styles.spinner} style={{ width: 18, height: 18, borderWidth: 2 }} />
        </div>
      </div>
    );
  }

  if (datasets.length === 0) {
    return (
      <div className={styles.sectionBody}>
        <div className={styles.sectionEmpty}>
          <div className={styles.sectionEmptyIcon}>
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-quaternary, #d0d7de)" strokeWidth="1.5" strokeLinecap="round">
              <ellipse cx="12" cy="5" rx="9" ry="3" /><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3" /><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5" />
            </svg>
          </div>
          No datasources linked. Link a dataset first to map columns.
        </div>
      </div>
    );
  }

  return (
    <>
      <div className={styles.sectionBody} style={{ padding: 0 }}>
        {datasets.map(ds => {
          const dc = datasetColumns.get(ds.dataset_id);
          const cols = dc?.columns || [];
          const dsLoading = dc?.loading !== false;

          const filtered = cols;

          const isCollapsed = collapsed.has(ds.dataset_id);

          return (
            <div key={ds.id} style={{ borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.06))' }}>
              {/* Dataset header — clickable to collapse/expand */}
              <div
                onClick={() => setCollapsed(prev => {
                  const next = new Set(prev);
                  if (next.has(ds.dataset_id)) next.delete(ds.dataset_id); else next.add(ds.dataset_id);
                  return next;
                })}
                style={{
                  display: 'flex', alignItems: 'center', gap: 8,
                  padding: '10px 16px', cursor: 'pointer', userSelect: 'none',
                  background: 'var(--ws-bg-subtle, #f6f8fa)',
                  borderBottom: isCollapsed ? 'none' : '1px solid var(--ws-border, rgba(0,0,0,0.06))',
                }}
              >
                {/* Collapse chevron */}
                <svg
                  width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-tertiary, #8b949e)" strokeWidth="2.5" strokeLinecap="round"
                  style={{ flexShrink: 0, transition: 'transform 0.15s', transform: isCollapsed ? 'rotate(-90deg)' : 'rotate(0deg)' }}
                >
                  <polyline points="6 9 12 15 18 9" />
                </svg>
                {renderDatasetIcon(14)}
                <span style={{ flex: 1, fontSize: 13, fontWeight: 600, color: 'var(--ws-text, #24292f)' }}>
                  {ds.dataset_name || 'Dataset'}
                </span>
                {/* Phase D — pending deprecation count for this dataset's
                    mapped properties. Renders as a tiny amber pill when
                    any of the columns this dataset backs are stamped
                    deprecated_at, so the user can spot which dataset
                    needs attention without expanding it. */}
                {(() => {
                  const dsDeprecated = properties.filter(
                    (p) =>
                      !!p.deprecated_at &&
                      (p.source_dataset_id === ds.dataset_id ||
                        (!p.source_dataset_id &&
                          p.source !== 'enrichment' &&
                          p.source !== 'manual' &&
                          p.source !== 'computed')),
                  ).length;
                  if (dsDeprecated === 0) return null;
                  return (
                    <span
                      title={`${dsDeprecated} deprecated binding${dsDeprecated === 1 ? '' : 's'}`}
                      style={{
                        flexShrink: 0,
                        padding: '2px 7px',
                        fontSize: 10,
                        fontWeight: 700,
                        letterSpacing: '0.04em',
                        textTransform: 'uppercase',
                        background: 'rgba(217,130,43,0.12)',
                        border: '1px solid rgba(217,130,43,0.26)',
                        color: '#d9822b',
                        borderRadius: 3,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 3,
                      }}
                    >
                      <svg
                        width="9"
                        height="9"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden
                      >
                        <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
                        <line x1="12" y1="9" x2="12" y2="13" />
                        <line x1="12" y1="17" x2="12.01" y2="17" />
                      </svg>
                      {dsDeprecated} deprecated
                    </span>
                  );
                })()}
                {/* Three-dot menu */}
                <button
                  ref={el => { if (el) menuBtnRefs.current.set(ds.dataset_id, el); }}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (menuOpen === ds.dataset_id) { setMenuOpen(null); return; }
                    const rect = e.currentTarget.getBoundingClientRect();
                    setMenuPos({ top: rect.bottom + 4, left: rect.right });
                    setMenuOpen(ds.dataset_id);
                  }}
                  style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    width: 28, height: 28, borderRadius: 6, border: 'none', flexShrink: 0,
                    background: menuOpen === ds.dataset_id ? 'var(--ws-bg-hover, rgba(0,0,0,0.06))' : 'transparent',
                    cursor: 'pointer', color: 'var(--ws-text-tertiary, #8b949e)',
                  }}
                >
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                    <circle cx="8" cy="3" r="1.5" /><circle cx="8" cy="8" r="1.5" /><circle cx="8" cy="13" r="1.5" />
                  </svg>
                </button>
              </div>

              {/* Columns — hidden when collapsed */}
              {isCollapsed ? null : dsLoading ? (
                <div style={{ padding: 16, textAlign: 'center', color: 'var(--ws-text-tertiary, #8b949e)', fontSize: 12 }}>
                  Loading columns...
                </div>
              ) : filtered.length === 0 ? (
                <div style={{ padding: 16, textAlign: 'center', color: 'var(--ws-text-tertiary, #8b949e)', fontSize: 12 }}>
                  No columns found
                </div>
              ) : (
                filtered.map(col => {
                  const key = `${ds.dataset_id}:${col.name}`;
                  const mappedProp = mappedColumns.get(key);
                  const isMapping = mappingCol === key;
                  const conflict = !mappedProp ? wouldConflict(ds.dataset_id, col.name) : null;

                  return (
                    <div
                      key={col.name}
                      onClick={() => { if (mappedProp) setSelectedPropId(mappedProp.id); }}
                      style={{
                        display: 'flex', alignItems: 'center', gap: 10,
                        padding: '8px 16px',
                        borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.03))',
                        fontSize: 13,
                        cursor: mappedProp ? 'pointer' : undefined,
                      }}
                    >
                      {/* Column name */}
                      <span style={{
                        width: 200, flexShrink: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                        fontFamily: "'SF Mono','Menlo','Consolas',monospace", fontSize: 12,
                        color: 'var(--ws-text, #24292f)',
                      }}>
                        {col.name}
                      </span>

                      {/* Arrow */}
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-tertiary, #8b949e)" strokeWidth="2" strokeLinecap="round" style={{ flexShrink: 0 }}>
                        <path d="M5 12h14M13 5l7 7-7 7" />
                      </svg>

                      {/* Mapping status */}
                      <div style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 6 }}>
                        {mappedProp ? (
                          <div
                            style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1 }}
                          >
                            <RoleTooltip label={formatTypeLabel(mappedProp.data_type)}>
                              <span style={{ display: 'flex', alignItems: 'center' }}>{renderDataTypeIcon(mappedProp.data_type, 14)}</span>
                            </RoleTooltip>
                            <span style={{ fontSize: 13, color: 'var(--ws-text, #24292f)', fontWeight: 500 }}>{mappedProp.display_name}</span>
                            {objectType.primary_key_column === mappedProp.column_name && <PkBadge />}
                            {objectType.title_column === mappedProp.column_name && <TitleBadge />}
                            {mappedProp.deprecated_at && (
                              <DeprecationBadge
                                property={mappedProp}
                                variant="compact"
                                onOpenProperty={(propId) => setSelectedPropId(propId)}
                              />
                            )}
                            {mappedProp.searchable && (
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#1a7f37" strokeWidth="2" strokeLinecap="round" style={{ flexShrink: 0 }}>
                                <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
                              </svg>
                            )}
                          </div>
                        ) : conflict ? (
                          <span style={{
                            fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)', fontStyle: 'italic',
                          }}>
                            {conflict}
                          </span>
                        ) : (
                          <button
                            onClick={(e) => { e.stopPropagation(); mapColumn(ds.dataset_id, col); }}
                            disabled={isMapping}
                            style={{
                              display: 'inline-flex', alignItems: 'center', gap: 4,
                              padding: '3px 8px', fontSize: 12, fontWeight: 500,
                              color: '#2d72d2', background: 'transparent', border: 'none',
                              cursor: isMapping ? 'not-allowed' : 'pointer', fontFamily: 'inherit',
                              textDecoration: 'none',
                            }}
                          >
                            {isMapping ? 'Mapping...' : 'Map as property'}
                          </button>
                        )}
                      </div>

                      {/* Toggle (visual indicator) */}
                      <div style={{
                        width: 32, height: 18, borderRadius: 9, position: 'relative', flexShrink: 0,
                        background: mappedProp ? '#2d72d2' : 'var(--ws-border, rgba(0,0,0,0.15))',
                        cursor: conflict ? 'not-allowed' : 'pointer', transition: 'background 0.2s',
                        opacity: conflict ? 0.35 : 1,
                      }}
                      onClick={() => { if (conflict) return; if (mappedProp) setSelectedPropId(mappedProp.id); else mapColumn(ds.dataset_id, col); }}
                      >
                        <div style={{
                          width: 14, height: 14, borderRadius: '50%', background: '#fff',
                          position: 'absolute', top: 2,
                          left: mappedProp ? 16 : 2,
                          transition: 'left 0.2s',
                          boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
                        }} />
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          );
        })}
      </div>

      {/* Context menu — portal so it never gets clipped */}
      {menuOpen && createPortal(
        <>
          {/* Invisible backdrop to close on outside click */}
          <div onClick={() => setMenuOpen(null)} style={{ position: 'fixed', inset: 0, zIndex: 9999 }} />
          <div
            style={{
              position: 'fixed', top: menuPos.top, left: menuPos.left, transform: 'translateX(-100%)',
              zIndex: 10000, minWidth: 200, padding: '4px 0',
              background: 'var(--ws-bg-elevated, #fff)',
              border: '1px solid var(--ws-border, rgba(0,0,0,0.12))',
              borderRadius: 8, boxShadow: '0 8px 24px rgba(0,0,0,0.16)',
            }}
          >
            {(() => {
              const dc = datasetColumns.get(menuOpen);
              const unmapped = (dc?.columns || []).filter(c => !mappedColumns.has(`${menuOpen}:${c.name}`)).length;
              return (
                <>
                  {unmapped > 0 && (
                    <button
                      onClick={() => { const id = menuOpen; setMenuOpen(null); automapAll(id); }}
                      disabled={automapping === menuOpen}
                      style={{
                        display: 'flex', alignItems: 'center', gap: 8, width: '100%',
                        padding: '8px 14px', fontSize: 13, fontWeight: 500,
                        border: 'none', background: 'transparent', cursor: 'pointer',
                        color: 'var(--ws-text, #24292f)', fontFamily: 'inherit', textAlign: 'left',
                      }}
                      onMouseEnter={e => (e.currentTarget.style.background = 'var(--ws-bg-hover, rgba(0,0,0,0.04))')}
                      onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                        <path d="M5 12h14M13 5l7 7-7 7" />
                      </svg>
                      {automapping === menuOpen ? 'Mapping...' : 'Automap all'}
                    </button>
                  )}
                  <button
                    onClick={() => { const id = menuOpen; removeDataset(id); }}
                    disabled={removing === menuOpen}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 8, width: '100%',
                      padding: '8px 14px', fontSize: 13, fontWeight: 500,
                      border: 'none', background: 'transparent', cursor: 'pointer',
                      color: '#cf222e', fontFamily: 'inherit', textAlign: 'left',
                    }}
                    onMouseEnter={e => (e.currentTarget.style.background = 'rgba(207,34,46,0.06)')}
                    onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                      <polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2" />
                    </svg>
                    {removing === menuOpen ? 'Removing...' : 'Remove datasource'}
                  </button>
                </>
              );
            })()}
          </div>
        </>,
        document.body
      )}

      {/* Property sidebar — fixed to right edge */}
      {selectedPropId && (() => {
        const selectedProp = properties.find(p => p.id === selectedPropId);
        if (!selectedProp) return null;
        return (
          <PropertySidebar
            property={selectedProp}
            properties={properties}
            objectTypeId={objectType.id}
            userId={userId}
            primaryKeyColumn={objectType.primary_key_column}
            titleColumn={objectType.title_column}
            onClose={() => setSelectedPropId(null)}
            onUpdated={() => { onPropertiesChanged?.(); }}
            onDeleted={() => { setSelectedPropId(null); onPropertiesChanged?.(); }}
          />
        );
      })()}
    </>
  );
}
