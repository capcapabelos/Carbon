// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/node/graph/AddObjectsModal.tsx
// Foundry-style "Add objects" modal
//
// Left panel:  Object types with checkbox + count + bar indicator
// Right panel: Objects of selected type with properties preview
// Footer:      Object dropdown, Add all, + Add selected
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import styles from './graph.module.css';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';

// ─────────────────────────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────────────────────────

interface ObjectType {
  id: string;
  name: string;
  icon: string;
  color: string;
  objectCount: number;
}

interface ObjectRecord {
  id: string;
  name: string;
  primary_key: string;
  properties: Record<string, any>;
}

export interface AddObjectsResult {
  objectTypeId: string;
  objectTypeName: string;
  objectTypeColor: string;
  objectTypeIcon: string;
  objectCount: number;
  objects: ObjectRecord[];
  addAll?: boolean;
}

interface Props {
  userId: string;
  onClose: () => void;
  onAdd: (result: AddObjectsResult) => void;
}

// Hidden property keys (not useful in preview)
const HIDDEN_KEYS = new Set([
  'id', 'object_type_id', 'user_id', 'status', 'confidence',
  'created_at', 'updated_at', 'extraction_id', 'primary_key',
  'source_dataset_ids', 'created_by',
]);

// ─────────────────────────────────────────────────────────────────
// COMPONENT
// ─────────────────────────────────────────────────────────────────

export default function AddObjectsModal({ userId, onClose, onAdd }: Props) {
  const [objectTypes, setObjectTypes] = useState<ObjectType[]>([]);
  const [loadingTypes, setLoadingTypes] = useState(true);
  const [selectedTypeId, setSelectedTypeId] = useState<string | null>(null);

  const [objects, setObjects] = useState<ObjectRecord[]>([]);
  const [loadingObjects, setLoadingObjects] = useState(false);
  const [selectedObjectIds, setSelectedObjectIds] = useState<Set<string>>(new Set());

  const [searchQuery, setSearchQuery] = useState('');

  // ── Object search + pagination ──
  const [objectSearch, setObjectSearch] = useState('');
  const [debouncedObjectSearch, setDebouncedObjectSearch] = useState('');
  const [objectPage, setObjectPage] = useState(1);
  const [objectTotal, setObjectTotal] = useState(0);
  const [objectTotalPages, setObjectTotalPages] = useState(0);
  const OBJECTS_PER_PAGE = 50;

  // ── Load object types ──
  useEffect(() => {
    (async () => {
      setLoadingTypes(true);
      try {
        const res = await fetch(`/api/model?userId=${userId}`);
        if (!res.ok) return;
        const text = await res.text();
        if (text.startsWith('<!') || text.startsWith('<html')) return;
        const data = JSON.parse(text);
        if (data.objectTypes) {
          setObjectTypes(data.objectTypes.map((ot: any) => ({
            id: ot.id,
            name: ot.name,
            icon: ot.icon || 'cube',
            color: ot.color || '#2d72d2',
            objectCount: ot.object_count ?? ot.objectCount ?? 0,
          })));
        }
      } catch (err) {
        console.error('[AddObjectsModal] Failed to load types:', err);
      } finally {
        setLoadingTypes(false);
      }
    })();
  }, [userId]);

  // ── Debounce object search ──
  useEffect(() => {
    const t = setTimeout(() => setDebouncedObjectSearch(objectSearch), 250);
    return () => clearTimeout(t);
  }, [objectSearch]);

  // ── Reset page & search when type changes ──
  useEffect(() => {
    setObjectSearch('');
    setDebouncedObjectSearch('');
    setObjectPage(1);
    setSelectedObjectIds(new Set());
  }, [selectedTypeId]);

  // ── Reset page when search changes ──
  useEffect(() => { setObjectPage(1); }, [debouncedObjectSearch]);

  // ── Load objects (paginated + searchable) ──
  useEffect(() => {
    if (!selectedTypeId) { setObjects([]); setObjectTotal(0); setObjectTotalPages(0); return; }
    setLoadingObjects(true);
    (async () => {
      try {
        const params = new URLSearchParams({
          objectTypeId: selectedTypeId,
          userId,
          limit: String(OBJECTS_PER_PAGE),
          page: String(objectPage),
        });
        if (debouncedObjectSearch.trim()) params.set('search', debouncedObjectSearch.trim());
        const res = await fetch(`/api/model/objects?${params}`);
        if (!res.ok) { setObjects([]); return; }
        const data = await res.json();
        setObjects(data.objects || []);
        setObjectTotal(data.total || 0);
        setObjectTotalPages(data.totalPages || 0);
      } catch {
        setObjects([]);
      } finally {
        setLoadingObjects(false);
      }
    })();
  }, [selectedTypeId, userId, objectPage, debouncedObjectSearch]);

  // ── Max object count (for bar width) ──
  const maxCount = useMemo(() => Math.max(1, ...objectTypes.map(t => t.objectCount)), [objectTypes]);

  // ── Filtered types ──
  const filteredTypes = useMemo(() => {
    if (!searchQuery) return objectTypes;
    const q = searchQuery.toLowerCase();
    return objectTypes.filter(t => t.name.toLowerCase().includes(q));
  }, [objectTypes, searchQuery]);

  // ── Toggle object selection ──
  const toggleObject = useCallback((id: string) => {
    setSelectedObjectIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  // ── Add selected ──
  const handleAddSelected = useCallback(() => {
    if (!selectedTypeId || selectedObjectIds.size === 0) return;
    const type = objectTypes.find(t => t.id === selectedTypeId);
    if (!type) return;
    const selected = objects.filter(o => selectedObjectIds.has(o.id));
    onAdd({
      objectTypeId: type.id,
      objectTypeName: type.name,
      objectTypeColor: type.color,
      objectTypeIcon: type.icon || 'cube',
      objectCount: type.objectCount,
      objects: selected,
      addAll: false,
    });
  }, [selectedTypeId, selectedObjectIds, objectTypes, objects, onAdd]);

  // ── Add all ──
  const handleAddAll = useCallback(() => {
    if (!selectedTypeId || objects.length === 0) return;
    const type = objectTypes.find(t => t.id === selectedTypeId);
    if (!type) return;
    onAdd({
      objectTypeId: type.id,
      objectTypeName: type.name,
      objectTypeColor: type.color,
      objectTypeIcon: type.icon || 'cube',
      objectCount: type.objectCount,
      objects,
      addAll: true,
    });
  }, [selectedTypeId, objects, objectTypes, onAdd]);

  // ── Get preview properties for an object ──
  const getPreviewProps = (obj: ObjectRecord): [string, string][] => {
    return Object.entries(obj.properties || {})
      .filter(([k, v]) => v != null && v !== '' && !HIDDEN_KEYS.has(k.toLowerCase()))
      .map(([k, v]): [string, string] => [
        k.replace(/_/g, ' '),
        String(v).length > 40 ? String(v).substring(0, 40) + '…' : String(v),
      ])
      .slice(0, 5);
  };

  const selectedType = objectTypes.find(t => t.id === selectedTypeId);

  return (
    <div className={styles.modalOverlay} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={styles.modal}>
        {/* ── Header: Search ── */}
        <div className={styles.modalHeader}>
          <svg className={styles.modalSearchIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.8">
            <circle cx="8" cy="8" r="5.5" /><path d="M12 12l4 4" />
          </svg>
          <input
            className={styles.modalSearchInput}
            placeholder="Search…"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            autoFocus
          />
          <button className={styles.modalCloseBtn} onClick={onClose}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
        </div>

        {/* ── Body: Left (types) + Right (objects) ── */}
        <div className={styles.modalBody}>
          {/* Left panel */}
          <div className={styles.modalLeft}>
            <div className={styles.modalLeftHeader}>Object types</div>
            <div className={styles.modalFilterRow}>
              <button className={styles.modalFilterBtn}>
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 4h12M4 8h8M6 12h4" /></svg>
                Filter…
              </button>
              <select className={styles.modalFilterSelect}>
                <option>All objects</option>
              </select>
            </div>

            {/* Results divider */}
            <div className={styles.modalResultsDivider}>
              <span style={{ width: 14, height: 14, borderRadius: 3, background: '#e5e7eb', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 9, fontWeight: 700, color: '#8b949e' }}>–</span>
              <span className={styles.modalResultsDividerLine} />
              <span>Results ({filteredTypes.length}/{objectTypes.length})</span>
            </div>

            {/* Type list */}
            <div className={styles.modalLeftList}>
              {loadingTypes ? (
                <div className={styles.loadingCenter}>
                  <div className={styles.spinner} /> Loading…
                </div>
              ) : filteredTypes.length === 0 ? (
                <div className={styles.loadingCenter}>No object types found</div>
              ) : (
                filteredTypes.map(type => {
                  const isSelected = selectedTypeId === type.id;
                  const barWidth = Math.max(5, (type.objectCount / maxCount) * 100);
                  return (
                    <div
                      key={type.id}
                      className={`${styles.modalTypeRow} ${isSelected ? styles.modalTypeRowSelected : ''}`}
                      onClick={() => setSelectedTypeId(type.id)}
                    >
                      <div
                        className={`${styles.modalTypeCheckbox} ${isSelected ? styles.modalTypeCheckboxChecked : ''}`}
                      >
                        {isSelected && (
                          <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="white" strokeWidth="2.5"><path d="M3 8l3.5 3.5L13 5" /></svg>
                        )}
                      </div>
                      <div className={styles.modalTypeColor} style={{ background: `${type.color}18`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{renderIconByName(type.icon || 'cube', 12, type.color)}</div>
                      <span className={styles.modalTypeName} title={type.name}>{type.name}</span>
                      <span className={styles.modalTypeCount}>{type.objectCount}</span>
                      <div className={styles.modalTypeBar}>
                        <div className={styles.modalTypeBarFill} style={{ width: `${barWidth}%`, background: type.color }} />
                      </div>
                      <svg className={styles.modalTypeInfo} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                        <circle cx="8" cy="8" r="6" /><path d="M8 7v4M8 5.5v0" strokeLinecap="round" />
                      </svg>
                    </div>
                  );
                })
              )}
            </div>

            {/* Filters button */}
            <button className={styles.modalFiltersBtn}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 4h12M4 8h8M6 12h4" /></svg>
              Filters
            </button>
          </div>

          {/* Right panel — Objects */}
          <div className={styles.modalRight}>
            {!selectedTypeId ? (
              <div className={styles.modalRightEmpty}>
                Select an object type to see its objects
              </div>
            ) : (
              <>
                {/* ── Object search ── */}
                <div className={styles.modalObjectSearchBar}>
                  <svg className={styles.modalObjectSearchIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <circle cx="8" cy="8" r="5.5" /><path d="M12 12l4 4" />
                  </svg>
                  <input
                    className={styles.modalObjectSearchInput}
                    placeholder="Filter objects…"
                    value={objectSearch}
                    onChange={e => setObjectSearch(e.target.value)}
                  />
                  {objectSearch && (
                    <button className={styles.modalObjectSearchClear} onClick={() => setObjectSearch('')}>
                      <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M4 4l8 8M12 4l-8 8" /></svg>
                    </button>
                  )}
                </div>

                {loadingObjects ? (
                  <div className={styles.loadingCenter}>
                    <div className={styles.spinner} /> Loading objects…
                  </div>
                ) : objects.length === 0 ? (
                  <div className={styles.modalRightEmpty}>
                    {debouncedObjectSearch ? 'No matches' : 'No objects found for this type'}
                  </div>
                ) : (
                  <div className={styles.modalRightList}>
                    {objects.map(obj => {
                      const isObjSelected = selectedObjectIds.has(obj.id);
                      const preview = getPreviewProps(obj);
                      return (
                        <div
                          key={obj.id}
                          className={`${styles.modalObjectRow} ${isObjSelected ? styles.modalObjectRowSelected : ''}`}
                          onClick={() => toggleObject(obj.id)}
                        >
                          <div className={styles.modalObjectIcon} style={{ background: `${selectedType?.color || '#2d72d2'}18` }}>
                            {renderIconByName(selectedType?.icon || 'cube', 16, selectedType?.color || '#2d72d2')}
                          </div>
                          <div className={styles.modalObjectInfo}>
                            <div className={styles.modalObjectName}>{obj.name || obj.primary_key}</div>
                            <div className={styles.modalObjectType}>
                              &quot;{selectedType?.name}&quot;
                            </div>
                            <div className={styles.modalObjectProps}>
                              {preview.map(([k, v]) => (
                                <span key={k}>
                                  <span className={styles.modalObjectPropKey}>{k}:</span> {v}
                                </span>
                              ))}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* ── Pagination ── */}
                {objectTotalPages > 1 && (
                  <div className={styles.modalPagination}>
                    <button
                      className={styles.modalPageBtn}
                      disabled={objectPage <= 1}
                      onClick={() => setObjectPage(p => p - 1)}
                    >
                      <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M10 4l-4 4 4 4" /></svg>
                    </button>
                    <span className={styles.modalPageInfo}>
                      {objectPage} / {objectTotalPages}
                      <span className={styles.modalPageTotal}>{objectTotal.toLocaleString()} objects</span>
                    </span>
                    <button
                      className={styles.modalPageBtn}
                      disabled={objectPage >= objectTotalPages}
                      onClick={() => setObjectPage(p => p + 1)}
                    >
                      <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M6 4l4 4-4 4" /></svg>
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* ── Footer ── */}
        <div className={styles.modalFooter}>
          <select className={styles.modalFooterSelect}>
            <option>Object</option>
          </select>
          <button
            className={styles.modalFooterBtn}
            onClick={handleAddAll}
            disabled={!selectedTypeId || objects.length === 0}
          >
            Add all
          </button>
          <button
            className={styles.modalFooterPrimary}
            onClick={handleAddSelected}
            disabled={selectedObjectIds.size === 0}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="8" cy="8" r="6" /><path d="M8 5.5v5M5.5 8h5" />
            </svg>
            Add selected {selectedObjectIds.size > 0 && `(${selectedObjectIds.size})`}
          </button>
        </div>
      </div>
    </div>
  );
}