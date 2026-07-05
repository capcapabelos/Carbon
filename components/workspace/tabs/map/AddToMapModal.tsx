// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/map/AddToMapModal.tsx
// "Add to map" picker — opened from the Layers panel's "Add to map".
//
// Left:  available object types (icon/color/count/bar).
// Right: objects of the picked type (searchable, paginated).
// Footer: Add all (N) / Add selected.
//
// Cloned from graph/AddObjectsModal; portaled, focus-trapped, escapable,
// recolored to the Map green. Plotting onto the globe is wired separately.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useUser } from '@clerk/nextjs';
import { renderIconByName, resolveColor } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { useFocusTrap, useEscape } from '@/lib/a11y';
import { isCoordinateKey } from '@/lib/map/geo';
import styles from './addToMapModal.module.css';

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

export interface AddToMapResult {
  objectTypeId: string;
  objectTypeName: string;
  objectTypeColor: string;
  objectTypeIcon: string;
  objectCount: number;
  objects: ObjectRecord[];
  addAll: boolean;
}

interface Props {
  onClose: () => void;
  onAdd: (result: AddToMapResult) => void;
}

const HIDDEN_KEYS = new Set([
  'id', 'object_type_id', 'user_id', 'status', 'confidence',
  'created_at', 'updated_at', 'extraction_id', 'primary_key',
  'source_dataset_ids', 'created_by',
]);

const OBJECTS_PER_PAGE = 50;

// Compact object counts: 178 → "178", 1_000 → "1k", 2_000_000 → "2M".
function formatCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n % 1_000 === 0 ? 0 : 1)}k`;
  return String(n);
}

// ─────────────────────────────────────────────────────────────────
// COMPONENT
// ─────────────────────────────────────────────────────────────────

export default function AddToMapModal({ onClose, onAdd }: Props) {
  const { user } = useUser();
  const userId = user?.id || '';

  const modalRef = useRef<HTMLDivElement>(null);
  useFocusTrap(modalRef, true);
  useEscape(onClose);

  const [objectTypes, setObjectTypes] = useState<ObjectType[]>([]);
  const [loadingTypes, setLoadingTypes] = useState(true);
  const [selectedTypeId, setSelectedTypeId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // ── Geo filter: only types with a coordinate column pair ──
  // null = still resolving; on fetch failure we fall back to showing all.
  const [geoTypeIds, setGeoTypeIds] = useState<Set<string> | null>(null);
  const [geoFailed, setGeoFailed] = useState(false);

  // ── Objects (right pane) ──
  const [objects, setObjects] = useState<ObjectRecord[]>([]);
  const [loadingObjects, setLoadingObjects] = useState(false);
  const [selectedObjectIds, setSelectedObjectIds] = useState<Set<string>>(new Set());
  const [objectSearch, setObjectSearch] = useState('');
  const [debouncedObjectSearch, setDebouncedObjectSearch] = useState('');
  const [objectPage, setObjectPage] = useState(1);
  const [objectTotal, setObjectTotal] = useState(0);
  const [objectTotalPages, setObjectTotalPages] = useState(0);

  // ── Load object types ──
  useEffect(() => {
    (async () => {
      setLoadingTypes(true);
      try {
        const res = await fetch('/api/model');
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
        console.error('[AddToMapModal] Failed to load types:', err);
      } finally {
        setLoadingTypes(false);
      }
    })();
  }, []);

  // ── Ask the Map layer which types are mappable (the object types just
  //    answer with their data; detection lives entirely in /api/map). ──
  useEffect(() => {
    if (objectTypes.length === 0) return;
    const ctrl = new AbortController();
    // Each run starts clean so only the latest result wins (no stale set, and a
    // recovered failure clears geoFailed instead of staying permissively sticky).
    setGeoTypeIds(null);
    setGeoFailed(false);
    (async () => {
      try {
        const res = await fetch('/api/map/geo-detect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ objectTypeIds: objectTypes.map((t) => t.id) }),
          signal: ctrl.signal,
        });
        if (ctrl.signal.aborted) return;
        if (!res.ok) { setGeoFailed(true); return; }
        const data = await res.json();
        if (ctrl.signal.aborted) return;
        const ids = new Set<string>();
        for (const [id, r] of Object.entries(data.results || {})) {
          if ((r as any)?.mappable) ids.add(id);
        }
        setGeoTypeIds(ids);
      } catch {
        if (!ctrl.signal.aborted) setGeoFailed(true);
      }
    })();
    return () => ctrl.abort();
  }, [objectTypes]);

  // ── Debounce object search ──
  useEffect(() => {
    const t = setTimeout(() => setDebouncedObjectSearch(objectSearch), 250);
    return () => clearTimeout(t);
  }, [objectSearch]);

  // ── Reset right pane when type changes ──
  useEffect(() => {
    setObjectSearch('');
    setDebouncedObjectSearch('');
    setObjectPage(1);
    setSelectedObjectIds(new Set());
  }, [selectedTypeId]);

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

  const maxCount = useMemo(() => Math.max(1, ...objectTypes.map((t) => t.objectCount)), [objectTypes]);

  // Geo filter still resolving (and not failed) → hold the list behind a spinner.
  const geoLoading = geoTypeIds === null && !geoFailed;

  // Only types with coordinates (unless the geo lookup failed → show all).
  const geoTypes = useMemo(() => (
    geoTypeIds && !geoFailed ? objectTypes.filter((t) => geoTypeIds.has(t.id)) : objectTypes
  ), [objectTypes, geoTypeIds, geoFailed]);

  const filteredTypes = useMemo(() => {
    if (!searchQuery) return geoTypes;
    const q = searchQuery.toLowerCase();
    return geoTypes.filter((t) => t.name.toLowerCase().includes(q));
  }, [geoTypes, searchQuery]);

  const toggleObject = useCallback((id: string) => {
    setSelectedObjectIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);

  const selectedType = objectTypes.find((t) => t.id === selectedTypeId);

  const handleAddSelected = useCallback(() => {
    if (!selectedType || selectedObjectIds.size === 0) return;
    onAdd({
      objectTypeId: selectedType.id,
      objectTypeName: selectedType.name,
      objectTypeColor: selectedType.color,
      objectTypeIcon: selectedType.icon || 'cube',
      objectCount: selectedType.objectCount,
      objects: objects.filter((o) => selectedObjectIds.has(o.id)),
      addAll: false,
    });
  }, [selectedType, selectedObjectIds, objects, onAdd]);

  const handleAddAll = useCallback(() => {
    if (!selectedType) return;
    onAdd({
      objectTypeId: selectedType.id,
      objectTypeName: selectedType.name,
      objectTypeColor: selectedType.color,
      objectTypeIcon: selectedType.icon || 'cube',
      objectCount: selectedType.objectCount,
      objects,
      addAll: true,
    });
  }, [selectedType, objects, onAdd]);

  const getPreviewProps = (obj: ObjectRecord): [string, string][] => (
    Object.entries(obj.properties || {})
      .filter(([k, v]) => v != null && v !== '' && !HIDDEN_KEYS.has(k.toLowerCase()) && !isCoordinateKey(k))
      .map(([k, v]): [string, string] => [
        k.replace(/_/g, ' '),
        String(v).length > 40 ? String(v).substring(0, 40) + '…' : String(v),
      ])
      .slice(0, 5)
  );

  return createPortal(
    <div className={styles.modalOverlay} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={styles.modal} ref={modalRef} role="dialog" aria-modal="true" aria-label="Add to map">
        {/* ── Header: search ── */}
        <div className={styles.modalHeader}>
          <svg className={styles.modalSearchIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.8">
            <circle cx="8" cy="8" r="5.5" /><path d="M12 12l4 4" />
          </svg>
          <input
            className={styles.modalSearchInput}
            placeholder="Search…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            autoFocus
          />
          <button className={styles.modalCloseBtn} onClick={onClose} aria-label="Close">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
        </div>

        {/* ── Body ── */}
        <div className={styles.modalBody}>
          {/* Left — object types */}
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

            <div className={styles.modalResultsDivider}>
              <span style={{ width: 14, height: 14, borderRadius: 2, background: '#e5e7eb', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 9, fontWeight: 700, color: '#8b949e' }}>–</span>
              <span className={styles.modalResultsDividerLine} />
              <span>Results ({selectedTypeId ? `1/${filteredTypes.length}` : filteredTypes.length})</span>
            </div>

            <div className={styles.modalLeftList}>
              {loadingTypes || geoLoading ? (
                <div className={styles.loadingCenter}><div className={styles.spinner} /> Loading…</div>
              ) : filteredTypes.length === 0 ? (
                <div className={styles.loadingCenter}>{searchQuery ? 'No object types found' : 'No object types with coordinates'}</div>
              ) : (
                filteredTypes.map((type) => {
                  const isSelected = selectedTypeId === type.id;
                  const c = resolveColor(type.color || '#2d72d2');
                  const barWidth = Math.max(5, (type.objectCount / maxCount) * 100);
                  return (
                    <div
                      key={type.id}
                      className={`${styles.modalTypeRow} ${isSelected ? styles.modalTypeRowSelected : ''}`}
                      onClick={() => setSelectedTypeId(type.id)}
                    >
                      <div className={`${styles.modalTypeCheckbox} ${isSelected ? styles.modalTypeCheckboxChecked : ''}`}>
                        {isSelected && (
                          <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="white" strokeWidth="2.5"><path d="M3 8l3.5 3.5L13 5" /></svg>
                        )}
                      </div>
                      <div className={styles.modalTypeColor} style={{ background: `${c}18`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        {renderIconByName(type.icon || 'cube', 12, c)}
                      </div>
                      <span className={styles.modalTypeName} title={type.name}>{type.name}</span>
                      <span className={styles.modalTypeCount}>{formatCount(type.objectCount)}</span>
                      <div className={styles.modalTypeBar}>
                        <div className={styles.modalTypeBarFill} style={{ width: `${barWidth}%`, background: c }} />
                      </div>
                      <svg className={styles.modalTypeInfo} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                        <circle cx="8" cy="8" r="6" /><path d="M8 7v4M8 5.5v0" strokeLinecap="round" />
                      </svg>
                    </div>
                  );
                })
              )}
            </div>

            <button className={styles.modalFiltersBtn}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 4h12M4 8h8M6 12h4" /></svg>
              Filters
            </button>
          </div>

          {/* Right — objects */}
          <div className={styles.modalRight}>
            {!selectedTypeId ? (
              <div className={styles.modalRightEmpty}>
                <svg width="44" height="44" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.2" opacity="0.5">
                  <circle cx="8" cy="8" r="5.5" /><path d="M12 12l4.5 4.5" /><path d="M6.5 8h3M8 6.5v3" strokeLinecap="round" />
                </svg>
                Pick an object type or run a search to find objects.
              </div>
            ) : (
              <>
                <div className={styles.modalObjectSearchBar}>
                  <svg className={styles.modalObjectSearchIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <circle cx="8" cy="8" r="5.5" /><path d="M12 12l4 4" />
                  </svg>
                  <input
                    className={styles.modalObjectSearchInput}
                    placeholder="Filter objects…"
                    value={objectSearch}
                    onChange={(e) => setObjectSearch(e.target.value)}
                  />
                  {objectSearch && (
                    <button className={styles.modalObjectSearchClear} onClick={() => setObjectSearch('')} aria-label="Clear">
                      <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M4 4l8 8M12 4l-8 8" /></svg>
                    </button>
                  )}
                </div>

                {loadingObjects ? (
                  <div className={styles.loadingCenter}><div className={styles.spinner} /> Loading objects…</div>
                ) : objects.length === 0 ? (
                  <div className={styles.modalRightEmpty}>
                    {debouncedObjectSearch ? 'No matches' : 'No objects found for this type'}
                  </div>
                ) : (
                  <div className={styles.modalRightList}>
                    {objects.map((obj) => {
                      const isObjSelected = selectedObjectIds.has(obj.id);
                      const c = resolveColor(selectedType?.color || '#2d72d2');
                      const preview = getPreviewProps(obj);
                      return (
                        <div
                          key={obj.id}
                          className={`${styles.modalObjectRow} ${isObjSelected ? styles.modalObjectRowSelected : ''}`}
                          onClick={() => toggleObject(obj.id)}
                        >
                          <div className={styles.modalObjectIcon} style={{ background: `${c}18` }}>
                            {renderIconByName(selectedType?.icon || 'cube', 16, c)}
                          </div>
                          <div className={styles.modalObjectInfo}>
                            <div className={styles.modalObjectName}>{obj.name || obj.primary_key}</div>
                            <div className={styles.modalObjectType}>&quot;{selectedType?.name}&quot;</div>
                            <div className={styles.modalObjectProps}>
                              {preview.map(([k, v]) => (
                                <span key={k}><span className={styles.modalObjectPropKey}>{k}:</span> {v}</span>
                              ))}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {objectTotalPages > 1 && (
                  <div className={styles.modalPagination}>
                    <button className={styles.modalPageBtn} disabled={objectPage <= 1} onClick={() => setObjectPage((p) => p - 1)} aria-label="Previous page">
                      <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M10 4l-4 4 4 4" /></svg>
                    </button>
                    <span className={styles.modalPageInfo}>
                      {objectPage} / {objectTotalPages}
                      <span className={styles.modalPageTotal}>{formatCount(objectTotal)} objects</span>
                    </span>
                    <button className={styles.modalPageBtn} disabled={objectPage >= objectTotalPages} onClick={() => setObjectPage((p) => p + 1)} aria-label="Next page">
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
          <button className={styles.modalFooterBtn} onClick={handleAddAll} disabled={!selectedTypeId}>
            Add all{selectedTypeId ? ` (${formatCount(objectTotal)})` : ''}
          </button>
          <button className={styles.modalFooterPrimary} onClick={handleAddSelected} disabled={selectedObjectIds.size === 0}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="8" cy="8" r="6" /><path d="M8 5.5v5M5.5 8h5" />
            </svg>
            Add selected {selectedObjectIds.size > 0 && `(${selectedObjectIds.size})`}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
