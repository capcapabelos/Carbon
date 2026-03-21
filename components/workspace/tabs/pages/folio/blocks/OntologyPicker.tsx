// components/workspace/tabs/pages/folio/blocks/OntologyPicker.tsx
/**
 * Ontology Picker — Foundry-style modal for browsing object types & objects
 *
 * Two tabs: "Object types" and "Objects"
 * Object types tab: lists all types with icon, name, description, record count
 * Objects tab: left sidebar = type filter, main area = object list with properties
 * Search bar filters both tabs
 * Clicking an object type in the first tab switches to Objects tab filtered by that type
 */

'use client';

import React, { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import styles from './ontologyPicker.module.css';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';

// ============================================================================
// TYPES
// ============================================================================

export interface OntologyObjectType {
  id: string;
  name: string;
  plural_name: string | null;
  description: string | null;
  icon: string;
  color: string;
  record_count: number;
  property_count: number;
}

export interface OntologyObject {
  id: string;
  name: string;
  object_type_id: string;
  properties: Record<string, any>;
  primary_key: string;
  created_at: string;
}

export interface OntologySelection {
  type: 'object_type' | 'object';
  objectType: OntologyObjectType;
  object?: OntologyObject;
}

interface OntologyPickerProps {
  userId: string;
  onSelect: (selection: OntologySelection) => void;
  onClose: () => void;
}

type Tab = 'types' | 'objects';

// ============================================================================
// COMPONENT
// ============================================================================

export default function OntologyPicker({ userId, onSelect, onClose }: OntologyPickerProps) {
  const [tab, setTab] = useState<Tab>('types');
  const [search, setSearch] = useState('');
  const [objectTypes, setObjectTypes] = useState<OntologyObjectType[]>([]);
  const [objects, setObjects] = useState<OntologyObject[]>([]);
  const [selectedType, setSelectedType] = useState<OntologyObjectType | null>(null);
  const [selectedObject, setSelectedObject] = useState<OntologyObject | null>(null);
  const [loadingTypes, setLoadingTypes] = useState(true);
  const [loadingObjects, setLoadingObjects] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  // ── Focus search on mount ──
  useEffect(() => { searchRef.current?.focus(); }, []);

  // ── Close on Escape ──
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);

  // ── Fetch object types ──
  const fetchObjectTypes = useCallback(async () => {
    setLoadingTypes(true);
    try {
      const res = await fetch(`/api/model?userId=${userId}&scope=types`);
      if (!res.ok) { setObjectTypes([]); return; }
      const data = await res.json();
      setObjectTypes((data.objectTypes || data.types || []).map((t: any) => ({
        id: t.id,
        name: t.name,
        plural_name: t.plural_name || t.name + 's',
        description: t.description || '',
        icon: t.icon || 'cube',
        color: t.color || '#2d72d2',
        record_count: t.record_count ?? 0,
        property_count: t.property_count ?? 0,
      })));
    } catch { setObjectTypes([]); }
    finally { setLoadingTypes(false); }
  }, [userId]);

  useEffect(() => { fetchObjectTypes(); }, [fetchObjectTypes]);

  // ── Fetch objects for a type ──
  const fetchObjects = useCallback(async (typeId: string) => {
    setLoadingObjects(true);
    setObjects([]);
    try {
      const res = await fetch(`/api/model/objects?userId=${userId}&objectTypeId=${typeId}&limit=50`);
      if (!res.ok) { setObjects([]); return; }
      const data = await res.json();
      setObjects((data.objects || []).map((o: any) => ({
        id: o.id,
        name: o.name,
        object_type_id: o.object_type_id,
        properties: o.properties || {},
        primary_key: o.primary_key || '',
        created_at: o.created_at || '',
      })));
    } catch { setObjects([]); }
    finally { setLoadingObjects(false); }
  }, [userId]);

  // ── When selectedType changes, fetch its objects ──
  useEffect(() => {
    if (selectedType) fetchObjects(selectedType.id);
  }, [selectedType, fetchObjects]);

  // ── Filtered types ──
  const filteredTypes = useMemo(() => {
    if (!search.trim()) return objectTypes;
    const q = search.toLowerCase();
    return objectTypes.filter(t =>
      t.name.toLowerCase().includes(q) ||
      (t.description || '').toLowerCase().includes(q)
    );
  }, [objectTypes, search]);

  // ── Filtered objects ──
  const filteredObjects = useMemo(() => {
    if (!search.trim()) return objects;
    const q = search.toLowerCase();
    return objects.filter(o => {
      if (o.name.toLowerCase().includes(q)) return true;
      return Object.values(o.properties).some(v =>
        String(v).toLowerCase().includes(q)
      );
    });
  }, [objects, search]);

  // ── Click a type → switch to objects tab ──
  const handleTypeDrillDown = (ot: OntologyObjectType) => {
    setSelectedType(ot);
    setTab('objects');
    setSearch('');
    setSelectedObject(null);
  };

  // ── Select an object and insert ──
  const handleSelectObject = (obj: OntologyObject) => {
    if (!selectedType) return;
    onSelect({ type: 'object', objectType: selectedType, object: obj });
  };

  // ── Format properties for display ──
  const formatProps = (props: Record<string, any>) => {
    const entries = Object.entries(props).filter(([, v]) => v != null && v !== '');
    if (entries.length === 0) return null;
    return entries.slice(0, 6).map(([k, v], i) => (
      <span key={k}>
        {i > 0 && <span className={styles.propSep}>•</span>}
        <span className={styles.propKey}>{k.replace(/_/g, ' ')}:</span>{' '}
        {String(v).length > 60 ? String(v).slice(0, 60) + '…' : String(v)}
      </span>
    ));
  };

  return (
    <div className={styles.overlay} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={styles.modal} onClick={e => e.stopPropagation()}>

        {/* Search bar */}
        <div className={styles.searchBar}>
          <svg className={styles.searchIcon} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="9" cy="9" r="6" /><path d="M14 14l4 4" />
          </svg>
          {selectedType && tab === 'objects' && (
            <span className={styles.typeChip} style={{ background: selectedType.color }}>
              {renderIconByName(selectedType.icon || 'cube', 12, 'white')} {selectedType.name}
              <svg
                className={styles.typeChipClose}
                width={12} height={12} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2"
                onClick={() => { setSelectedType(null); setTab('types'); setObjects([]); }}
              >
                <path d="M3 3l6 6M9 3l-6 6" />
              </svg>
            </span>
          )}
          <input
            ref={searchRef}
            className={styles.searchInput}
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder={
              tab === 'types'
                ? 'Search object types and objects…'
                : 'Search all object names and properties…'
            }
          />
        </div>

        {/* Tabs */}
        <div className={styles.tabs}>
          <button
            className={`${styles.tab} ${tab === 'types' ? styles.tabActive : ''}`}
            onClick={() => { setTab('types'); setSearch(''); }}
          >
            <span className={styles.tabLabel}>ADD DATA</span>
            <svg width={14} height={14} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
              <path d="M8 1.5l5.5 3.2v6.6L8 14.5l-5.5-3.2V4.7z" />
            </svg>
            Object types
            <span className={styles.tabBadge}>{objectTypes.length}+</span>
          </button>
          <button
            className={`${styles.tab} ${tab === 'objects' ? styles.tabActive : ''}`}
            onClick={() => setTab('objects')}
          >
            <span className={styles.tabLabel}>ADD DATA</span>
            <svg width={14} height={14} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
              <rect x="2" y="2" width="12" height="12" rx="2" />
              <path d="M6 6h4M6 8.5h4M6 11h2" />
            </svg>
            Objects
            {selectedType && <span className={styles.tabBadge}>{objects.length}+</span>}
          </button>
        </div>

        {/* Body */}
        <div className={styles.body}>

          {/* ── Types tab ── */}
          {tab === 'types' && (
            <div className={styles.typeList}>
              {loadingTypes ? (
                <div className={styles.center}>Loading ontology…</div>
              ) : filteredTypes.length === 0 ? (
                <div className={styles.center}>No object types found</div>
              ) : (
                filteredTypes.map(ot => (
                  <div
                    key={ot.id}
                    className={`${styles.typeRow} ${selectedType?.id === ot.id ? styles.typeRowActive : ''}`}
                    onClick={() => handleTypeDrillDown(ot)}
                  >
                    <div className={styles.typeIcon} style={{ background: ot.color + '18' }}>{renderIconByName(ot.icon || 'cube', 16, ot.color)}</div>
                    <div className={styles.typeInfo}>
                      <span className={styles.typeName} style={{ background: ot.color }}>{ot.name}</span>
                      {ot.description && <div className={styles.typeDesc}>{ot.description}</div>}
                    </div>
                    <div className={styles.typeActions}>
                      <button
                        className={styles.searchObjectsBtn}
                        onClick={e => { e.stopPropagation(); handleTypeDrillDown(ot); }}
                      >
                        Search objects
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* ── Objects tab ── */}
          {tab === 'objects' && (
            <>
              {/* Left sidebar: type filter */}
              <div className={styles.objectsSidebar}>
                {objectTypes.map(ot => (
                  <div
                    key={ot.id}
                    className={`${styles.sidebarType} ${selectedType?.id === ot.id ? styles.sidebarTypeActive : ''}`}
                    onClick={() => { setSelectedType(ot); setSelectedObject(null); setSearch(''); }}
                  >
                    <span className={styles.sidebarIcon}>{renderIconByName(ot.icon || 'cube', 14, ot.color)}</span>
                    <span className={styles.sidebarName}>{ot.name}</span>
                    <svg className={styles.sidebarBrowse} viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4">
                      <rect x="1" y="1" width="12" height="12" rx="2" />
                      <path d="M5 4l3 3-3 3" />
                    </svg>
                  </div>
                ))}
              </div>

              {/* Object list */}
              <div className={styles.objectsList}>
                {!selectedType ? (
                  <div className={styles.center}>Select an object type from the left</div>
                ) : loadingObjects ? (
                  <div className={styles.center}>Loading objects…</div>
                ) : filteredObjects.length === 0 ? (
                  <div className={styles.center}>No objects found</div>
                ) : (
                  filteredObjects.map(obj => (
                    <div key={obj.id} className={styles.objectRowWrap}>
                      <div
                        className={`${styles.objectRow} ${selectedObject?.id === obj.id ? styles.objectRowActive : ''}`}
                        onClick={() => setSelectedObject(obj)}
                        onDoubleClick={() => handleSelectObject(obj)}
                      >
                        <div className={styles.objectHeader}>
                          <span className={styles.objectTypeIcon} style={{ color: selectedType.color }}>{renderIconByName(selectedType.icon || 'cube', 14, selectedType.color)}</span>
                          <span className={styles.objectName}>{obj.name}</span>
                        </div>
                        <div className={styles.objectProps}>{formatProps(obj.properties)}</div>
                      </div>
                      <button
                        className={styles.addBtn}
                        onClick={e => { e.stopPropagation(); handleSelectObject(obj); }}
                      >
                        Add object
                      </button>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className={styles.footer}>
          <div className={styles.footerLeft}>
            <span className={styles.footerHint}>Searching the ontology</span>
            {tab === 'objects' && (
              <>
                <span className={styles.footerHint}>|</span>
                <span className={styles.footerHint}><strong>tab</strong> Switch Sections</span>
              </>
            )}
            <span className={styles.footerHint}>|</span>
            <span className={styles.footerHint}><strong>abc</strong> Type to search</span>
          </div>
          <span className={styles.footerCount}>
            {tab === 'types'
              ? `${filteredTypes.length} of ${objectTypes.length}`
              : `${filteredObjects.length} of ${objects.length}`
            }
          </span>
        </div>
      </div>
    </div>
  );
}