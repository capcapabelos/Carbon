// ═══════════════════════════════════════════════════════════════════
// ModifyObjectMapping.tsx
// Variant of Step 2 for kind='object' + operation='modify'.
// Lets user pick which properties to update and what each maps to.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import s from '../actionwizard.module.css';
import { renderIconByName, renderDataTypeIcon } from '../../objecttype/IconColorPicker';
import {
  type SelectedObjectType,
  type ObjectTypeProperty,
  type ModifyObjectMappingValue,
  type ModifyMappingRow,
  type ModifyMapping,
} from './types';

// ── Type category helpers (for compat-filtered Parameter / Property submenus) ──
type TypeCategory = 'STRING' | 'NUMBER' | 'BOOLEAN' | 'DATE';
function typeCategory(dataType: string): TypeCategory {
  const t = (dataType || '').toLowerCase();
  if (t.includes('bool')) return 'BOOLEAN';
  if (t.includes('date') || t.includes('time')) return 'DATE';
  if (t.includes('int') || t.includes('number') || t.includes('decimal') || t.includes('float') || t.includes('numeric')) return 'NUMBER';
  return 'STRING';
}

function CheckIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

interface Props {
  value: ModifyObjectMappingValue;
  onChange: (v: ModifyObjectMappingValue) => void;
  /** When true, render the modify-or-create (upsert) card header instead of the bare OT selector. */
  upsertHeader?: boolean;
}

// ============================================================================
// Role icons (same pattern as CreateObjectMapping)
// ============================================================================

function PkIcon({ size = 14, color = 'var(--ws-text-secondary, #57606a)' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4" />
    </svg>
  );
}

function TitleIcon({ size = 14, color = 'var(--ws-text-secondary, #57606a)' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 7V4h16v3M9 20h6M12 4v16" />
    </svg>
  );
}

function UserIcon({ size = 14, color = 'var(--ws-text-secondary, #57606a)' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" />
    </svg>
  );
}

function ParamIcon({ size = 14, color = 'var(--ws-text-secondary, #57606a)' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" />
      <line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" />
    </svg>
  );
}

function propertyIcon(isPk: boolean, isTitle: boolean, dataType: string, size = 14): React.ReactNode {
  if (isPk) return <PkIcon size={size} />;
  if (isTitle) return <TitleIcon size={size} />;
  return renderDataTypeIcon(dataType, size) || renderIconByName('citation', size, 'var(--ws-text-tertiary, #8b949e)');
}

// ============================================================================
// Defaults & numbering helpers
// ============================================================================

function defaultMappingFor(p: ObjectTypeProperty): ModifyMapping {
  return { kind: 'parameter', parameterName: p.displayName, parameterSourceColumn: p.columnName };
}

function nextUniqueIdNumber(rows: ModifyMappingRow[]): number {
  const used = new Set(
    rows
      .filter(r => r.mapping.kind === 'unique_id' && r.mapping.uniqueIdNumber != null)
      .map(r => r.mapping.uniqueIdNumber!)
  );
  let n = 1;
  while (used.has(n)) n++;
  return n;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function ModifyObjectMapping({ value, onChange, upsertHeader }: Props) {
  const [otList, setOtList] = useState<SelectedObjectType[]>([]);
  const [otLoading, setOtLoading] = useState(false);
  const [otOpen, setOtOpen] = useState(false);
  const otRef = useRef<HTMLDivElement>(null);

  const [properties, setProperties] = useState<ObjectTypeProperty[]>([]);
  const [propsLoading, setPropsLoading] = useState(false);

  const [addOpen, setAddOpen] = useState(false);
  const [addSearch, setAddSearch] = useState('');
  const addRef = useRef<HTMLDivElement>(null);
  const addPanelRef = useRef<HTMLDivElement>(null);
  const [addPos, setAddPos] = useState<{ top: number; left: number; width: number } | null>(null);

  const [mapToOpenRowId, setMapToOpenRowId] = useState<string | null>(null);
  const [mapToPanel, setMapToPanel] = useState<'parameter' | 'property_ref' | 'static' | null>(null);
  const mapToAnchorRef = useRef<Map<string, HTMLElement>>(new Map());
  const mapToPanelRef = useRef<HTMLDivElement>(null);
  const [mapToPos, setMapToPos] = useState<{ top: number; left: number } | null>(null);

  // ── Fetch object types once ──
  useEffect(() => {
    let cancelled = false;
    setOtLoading(true);
    fetch('/api/model')
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        if (cancelled || !data) return;
        const list: SelectedObjectType[] = (data.objectTypes || []).map((ot: any) => ({
          id: ot.id,
          name: ot.name,
          color: ot.color || '#2d72d2',
          icon: ot.icon || 'cube',
          status: ot.status || 'active',
          primaryKeyColumn: ot.primary_key_column || null,
        }));
        setOtList(list);
      })
      .finally(() => { if (!cancelled) setOtLoading(false); });
    return () => { cancelled = true; };
  }, []);

  // ── Outside-click dismissers ──
  useEffect(() => {
    if (!otOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (otRef.current && !otRef.current.contains(e.target as Node)) setOtOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [otOpen]);

  useEffect(() => {
    if (!addOpen) return;
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!addRef.current?.contains(t) && !addPanelRef.current?.contains(t)) {
        setAddOpen(false); setAddSearch('');
      }
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [addOpen]);

  useEffect(() => {
    if (!mapToOpenRowId) return;
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      const anchor = mapToAnchorRef.current.get(mapToOpenRowId);
      if (!anchor?.contains(t) && !mapToPanelRef.current?.contains(t)) {
        setMapToOpenRowId(null);
      }
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [mapToOpenRowId]);

  // ── Portal positioning ──
  useEffect(() => {
    if (!addOpen || !addRef.current) return;
    const update = () => {
      const r = addRef.current!.getBoundingClientRect();
      setAddPos({ top: r.bottom + 4, left: r.left, width: Math.max(300, r.width) });
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => { window.removeEventListener('resize', update); window.removeEventListener('scroll', update, true); };
  }, [addOpen]);

  useEffect(() => {
    if (!mapToOpenRowId) return;
    const anchor = mapToAnchorRef.current.get(mapToOpenRowId);
    if (!anchor) return;
    const update = () => {
      const r = anchor.getBoundingClientRect();
      const totalW = mapToPanel ? 560 : 260;
      const left = Math.max(16, Math.min(r.left, window.innerWidth - totalW - 16));
      setMapToPos({ top: r.bottom + 4, left });
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => { window.removeEventListener('resize', update); window.removeEventListener('scroll', update, true); };
  }, [mapToOpenRowId, mapToPanel]);

  // ── Load OT properties ──
  const selectedOtId = value.objectType?.id || null;

  useEffect(() => {
    if (!selectedOtId) { setProperties([]); return; }
    let cancelled = false;
    setPropsLoading(true);
    fetch(`/api/model?objectTypeId=${selectedOtId}`)
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        if (cancelled || !data) return;
        const pkCol: string | null = data.objectType?.primary_key_column || null;
        const titleCol: string | null = data.objectType?.title_column || null;
        const props: ObjectTypeProperty[] = (data.properties || []).map((p: any) => ({
          columnName: p.column_name,
          displayName: p.display_name || p.column_name,
          dataType: p.data_type || 'text',
          isPrimaryKey: pkCol ? p.column_name === pkCol : false,
          isTitle: titleCol ? p.column_name === titleCol : false,
        }));
        setProperties(props);
      })
      .finally(() => { if (!cancelled) setPropsLoading(false); });
    return () => { cancelled = true; };
  }, [selectedOtId]);

  // ── Helpers ──
  const handleSelectOt = useCallback((ot: SelectedObjectType) => {
    onChange({ objectType: ot, rows: [] });
    setOtOpen(false);
  }, [onChange]);

  const handleClearOt = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    onChange({ objectType: null, rows: [] });
  }, [onChange]);

  const addProperty = useCallback((p: ObjectTypeProperty) => {
    if (p.isPrimaryKey) return;
    const row: ModifyMappingRow = {
      id: cryptoRandomId(),
      propertyColumn: p.columnName,
      propertyDisplayName: p.displayName,
      propertyDataType: p.dataType,
      isPrimaryKey: p.isPrimaryKey,
      isTitle: p.isTitle,
      mapping: defaultMappingFor(p),
    };
    onChange({ ...value, rows: [...value.rows, row] });
    setAddOpen(false);
    setAddSearch('');
  }, [value, onChange]);

  const addAllProperties = useCallback(() => {
    const taken = new Set(value.rows.map(r => r.propertyColumn));
    const newRows: ModifyMappingRow[] = properties
      .filter(p => !p.isPrimaryKey && !taken.has(p.columnName))
      .map(p => ({
        id: cryptoRandomId(),
        propertyColumn: p.columnName,
        propertyDisplayName: p.displayName,
        propertyDataType: p.dataType,
        isPrimaryKey: p.isPrimaryKey,
        isTitle: p.isTitle,
        mapping: defaultMappingFor(p),
      }));
    onChange({ ...value, rows: [...value.rows, ...newRows] });
    setAddOpen(false);
    setAddSearch('');
  }, [value, onChange, properties]);

  const removeRow = useCallback((rowId: string) => {
    onChange({ ...value, rows: value.rows.filter(r => r.id !== rowId) });
  }, [value, onChange]);

  const applyMapping = useCallback((rowId: string, mapping: ModifyMapping) => {
    onChange({
      ...value,
      rows: value.rows.map(r => r.id === rowId ? { ...r, mapping } : r),
    });
  }, [value, onChange]);

  const closeMapToMenu = useCallback(() => {
    setMapToOpenRowId(null);
    setMapToPanel(null);
  }, []);

  const openMapToMenu = useCallback((row: ModifyMappingRow) => {
    setMapToOpenRowId(row.id);
    if (row.mapping.kind === 'parameter') setMapToPanel('parameter');
    else if (row.mapping.kind === 'property_ref') setMapToPanel('property_ref');
    else if (row.mapping.kind === 'static') setMapToPanel('static');
    else setMapToPanel(null);
  }, []);

  // ── Mapping icon + label (closures — need properties + objectType) ──
  const iconForMapping = useCallback((m: ModifyMapping, row: ModifyMappingRow): React.ReactNode => {
    switch (m.kind) {
      case 'parameter': {
        if (m.parameterSourceColumn) {
          const p = properties.find(pp => pp.columnName === m.parameterSourceColumn);
          if (p) return propertyIcon(p.isPrimaryKey, p.isTitle, p.dataType, 14);
        }
        if (value.objectType) return renderIconByName(value.objectType.icon, 14, value.objectType.color);
        return propertyIcon(row.isPrimaryKey, row.isTitle, row.propertyDataType, 14);
      }
      case 'property_ref': {
        const p = properties.find(pp => pp.columnName === m.refPropertyColumn);
        if (p) return propertyIcon(p.isPrimaryKey, p.isTitle, p.dataType, 14);
        if (value.objectType) return renderIconByName(value.objectType.icon, 14, value.objectType.color);
        return <ParamIcon size={14} />;
      }
      case 'static':       return renderIconByName('citation', 14, 'var(--ws-text-secondary)');
      case 'unique_id':    return <PkIcon size={14} />;
      case 'current_user': return <UserIcon size={14} />;
    }
  }, [properties, value.objectType]);

  const labelForMapping = useCallback((m: ModifyMapping): string => {
    switch (m.kind) {
      case 'parameter':    return m.parameterName || 'Parameter';
      case 'static':       return m.staticValue ? `"${m.staticValue}"` : 'Static value';
      case 'unique_id':    return `Unique Identifier ${m.uniqueIdNumber ?? ''}`.trim();
      case 'current_user': return 'Current User';
      case 'property_ref': {
        const p = properties.find(pp => pp.columnName === m.refPropertyColumn);
        return p?.displayName || m.refPropertyColumn || 'Object property';
      }
    }
  }, [properties]);

  // ── Derived ──
  const availableProps = useMemo(() => {
    const taken = new Set(value.rows.map(r => r.propertyColumn));
    const q = addSearch.trim().toLowerCase();
    return properties.filter(p => {
      if (taken.has(p.columnName)) return false;
      if (!q) return true;
      return p.displayName.toLowerCase().includes(q) || p.columnName.toLowerCase().includes(q);
    });
  }, [properties, value.rows, addSearch]);

  // ────────────────────────────────────────────────────────────────────
  // Render
  // ────────────────────────────────────────────────────────────────────

  const otSelectorBlock = (
    <div className={s.otSelector} ref={otRef} style={upsertHeader ? { marginBottom: 0 } : undefined}>
      <button
        type="button"
        className={[s.otBtn, otOpen ? s.otBtnOpen : ''].join(' ')}
        onClick={() => setOtOpen(o => !o)}
      >
        {value.objectType ? (
          <>
            <span className={s.otBtnIcon}>{renderIconByName(value.objectType.icon, 16, value.objectType.color)}</span>
            <span className={s.otBtnName}>{value.objectType.name}</span>
            {value.objectType.status === 'draft' && (
              <span className={s.otBadge}>
                {renderIconByName('lab-test', 11, '#B86E00')}
                Experimental
              </span>
            )}
            <span className={s.otBtnClear} onClick={handleClearOt} title="Clear">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </span>
          </>
        ) : (
          <span className={s.otBtnPlaceholder}>Select an object type…</span>
        )}
        <span className={s.otBtnCaret}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="6 9 12 15 18 9"/></svg>
        </span>
      </button>

      {otOpen && (
        <div className={s.otDropdown}>
          {otLoading ? (
            <div className={s.otEmpty}>Loading…</div>
          ) : otList.length === 0 ? (
            <div className={s.otEmpty}>No object types available</div>
          ) : (
            otList.map(ot => (
              <div key={ot.id} className={s.otItem} onClick={() => handleSelectOt(ot)}>
                <span className={s.otBtnIcon}>{renderIconByName(ot.icon, 16, ot.color)}</span>
                <span className={s.otItemName}>{ot.name}</span>
                {ot.status === 'draft' && (
                  <span className={s.otBadge}>
                    {renderIconByName('lab-test', 11, '#B86E00')}
                    Experimental
                  </span>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );

  const setPkMode = (m: 'auto' | 'user') => onChange({ ...value, pkMode: m });

  return (
    <div>
      {upsertHeader ? (
        <div className={s.upsertCard}>
          <div className={s.upsertRow}>
            <div className={s.upsertLabel}>Modify existing selected</div>
            {otSelectorBlock}
          </div>
          <div className={s.upsertRow}>
            <div className={s.upsertLabel}>Or create a new object with</div>
            <PkModeSelector value={value.pkMode || 'auto'} onChange={setPkMode} />
          </div>
        </div>
      ) : (
        otSelectorBlock
      )}

      {/* Table */}
      {value.objectType && (
        <>
          <div className={s.mapColHeader}>
            <span className={s.mapColProperty}>PROPERTY</span>
            <span className={s.mapColSpacer} />
            <span className={s.mapColMapTo}>MAP TO</span>
          </div>

          {value.rows.map(row => {
            const setAnchor = (el: HTMLDivElement | null) => {
              if (el) mapToAnchorRef.current.set(row.id, el);
              else mapToAnchorRef.current.delete(row.id);
            };
            return (
              <div key={row.id} className={s.mapRow}>
                <div className={s.mapProperty}>
                  <span className={s.mapPropertyIcon}>
                    {propertyIcon(row.isPrimaryKey, row.isTitle, row.propertyDataType, 14)}
                  </span>
                  <span className={s.mapPropertyName}>{row.propertyDisplayName}</span>
                </div>

                <div className={s.mapArrow}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/>
                  </svg>
                </div>

                <div
                  ref={setAnchor}
                  className={s.mapIdentifier}
                  onClick={() => openMapToMenu(row)}
                >
                  <span className={s.mapIdentifierIcon}>{iconForMapping(row.mapping, row)}</span>
                  <span className={s.mapIdentifierLabel}>{labelForMapping(row.mapping)}</span>
                  <span className={s.mapIdentifierCaret}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="6 9 12 15 18 9"/></svg>
                  </span>
                  <button
                    type="button"
                    className={s.mapRowRemove}
                    onClick={e => { e.stopPropagation(); removeRow(row.id); }}
                    title="Remove"
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                      <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                    </svg>
                  </button>
                </div>
              </div>
            );
          })}

          {/* Add property */}
          <div className={s.mapAddWrap} ref={addRef}>
            <button
              type="button"
              className={s.mapAddBtn}
              onClick={() => setAddOpen(o => !o)}
              disabled={properties.length === 0}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
              Add property
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="6 9 12 15 18 9"/></svg>
            </button>

            {addOpen && addPos && typeof document !== 'undefined' && createPortal(
              <div
                ref={addPanelRef}
                className={s.mapAddDropdown}
                style={{ position: 'fixed', top: addPos.top, left: addPos.left, minWidth: addPos.width }}
              >
                <div className={s.addSearchRow}>
                  <input
                    className={s.addSearchInput}
                    placeholder="Search…"
                    value={addSearch}
                    onChange={e => setAddSearch(e.target.value)}
                    autoFocus
                  />
                </div>

                {propsLoading ? (
                  <div className={s.otEmpty}>Loading…</div>
                ) : properties.length === 0 ? (
                  <div className={s.otEmpty}>No properties</div>
                ) : (
                  <>
                    {properties
                      .filter(p => {
                        const q = addSearch.trim().toLowerCase();
                        if (!q) return true;
                        return p.displayName.toLowerCase().includes(q) || p.columnName.toLowerCase().includes(q);
                      })
                      .map(p => {
                        const taken = value.rows.some(r => r.propertyColumn === p.columnName);
                        const disabled = p.isPrimaryKey || taken;
                        return (
                          <div
                            key={p.columnName}
                            className={[s.otItem, disabled ? s.otItemDisabled : ''].join(' ')}
                            onClick={() => !disabled && addProperty(p)}
                          >
                            <span className={s.otBtnIcon}>
                              {renderDataTypeIcon(p.dataType, 14) || renderIconByName('citation', 14, 'var(--ws-text-tertiary)')}
                            </span>
                            <span className={s.otItemName}>{p.displayName}</span>
                            {p.isPrimaryKey && <PkIcon size={13} />}
                            {p.isTitle && !p.isPrimaryKey && <TitleIcon size={13} />}
                          </div>
                        );
                      })}
                  </>
                )}

                <div
                  className={s.addAllBtn}
                  onClick={() => availableProps.filter(p => !p.isPrimaryKey).length > 0 && addAllProperties()}
                >
                  Add all properties
                </div>
              </div>,
              document.body,
            )}
          </div>

          {/* MAP TO dropdown (two-panel) */}
          {mapToOpenRowId && mapToPos && typeof document !== 'undefined' && (() => {
            const row = value.rows.find(r => r.id === mapToOpenRowId);
            if (!row) return null;
            const cat = typeCategory(row.propertyDataType);
            const compatProps = properties.filter(p => typeCategory(p.dataType) === cat);

            const isParamActive   = mapToPanel === 'parameter';
            const isStaticActive  = mapToPanel === 'static';
            const isPropActive    = mapToPanel === 'property_ref';

            const otSelected = row.mapping.kind === 'parameter' && !row.mapping.parameterSourceColumn;

            return createPortal(
              <div
                ref={mapToPanelRef}
                className={s.mapToMenu}
                style={{ position: 'fixed', top: mapToPos.top, left: mapToPos.left }}
              >
                {/* Left panel */}
                <div className={s.mapToLeft}>
                  <div className={s.mapToMenuHeader}>SELECT MAPPING TYPE</div>
                  <MapToOption
                    icon={<ParamIcon size={14} />}
                    label="Parameter"
                    hasSubmenu
                    active={isParamActive}
                    onClick={() => setMapToPanel('parameter')}
                  />
                  <MapToOption
                    icon={renderIconByName('citation', 14, 'var(--ws-text-secondary)')}
                    label="Static value"
                    hasSubmenu
                    active={isStaticActive}
                    onClick={() => {
                      if (row.mapping.kind !== 'static') applyMapping(row.id, { kind: 'static', staticValue: '' });
                      setMapToPanel('static');
                    }}
                  />
                  <MapToOption
                    icon={<PkIcon size={14} />}
                    label="Unique Identifier"
                    onClick={() => {
                      if (row.mapping.kind !== 'unique_id') {
                        const n = nextUniqueIdNumber(value.rows);
                        applyMapping(row.id, { kind: 'unique_id', uniqueIdNumber: n });
                      }
                      closeMapToMenu();
                    }}
                  />
                  <MapToOption
                    icon={<UserIcon size={14} />}
                    label="Current User"
                    onClick={() => { applyMapping(row.id, { kind: 'current_user' }); closeMapToMenu(); }}
                  />
                  {value.objectType && (
                    <MapToOption
                      icon={renderIconByName(value.objectType.icon, 14, value.objectType.color)}
                      label={
                        <>
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{value.objectType.name}</span>
                          <span style={{ margin: '0 6px', color: 'var(--ws-text-quaternary)' }}>›</span>
                          <span style={{ fontStyle: 'italic' }}>Property</span>
                        </>
                      }
                      hasSubmenu
                      active={isPropActive}
                      onClick={() => setMapToPanel('property_ref')}
                    />
                  )}
                </div>

                {/* Right panel — Parameter submenu (OT + all source properties) */}
                {isParamActive && (
                  <div className={s.mapToRight}>
                    <div className={s.mapToMenuHeader}>PARAMETERS</div>

                    {value.objectType && (
                      <div
                        className={s.otItem}
                        onClick={() => {
                          applyMapping(row.id, { kind: 'parameter', parameterName: value.objectType!.name });
                          closeMapToMenu();
                        }}
                      >
                        <span className={s.otBtnIcon}>{renderIconByName(value.objectType.icon, 14, value.objectType.color)}</span>
                        <span className={s.otItemName}>{value.objectType.name}</span>
                        {otSelected && <span className={s.mapToCheck}><CheckIcon size={14} /></span>}
                      </div>
                    )}

                    {properties.length === 0 ? (
                      <div className={s.mapToEmpty}>No source properties.</div>
                    ) : (
                      properties.map(p => {
                        const selected = row.mapping.kind === 'parameter' && row.mapping.parameterSourceColumn === p.columnName;
                        return (
                          <div
                            key={p.columnName}
                            className={s.otItem}
                            onClick={() => {
                              applyMapping(row.id, {
                                kind: 'parameter',
                                parameterName: p.displayName,
                                parameterSourceColumn: p.columnName,
                              });
                              closeMapToMenu();
                            }}
                          >
                            <span className={s.otBtnIcon}>
                              {propertyIcon(p.isPrimaryKey, p.isTitle, p.dataType, 14)}
                            </span>
                            <span className={s.otItemName}>{p.displayName}</span>
                            {selected && <span className={s.mapToCheck}><CheckIcon size={14} /></span>}
                          </div>
                        );
                      })
                    )}
                  </div>
                )}

                {/* Right panel — Static value input */}
                {isStaticActive && (
                  <div className={s.mapToRight}>
                    <div className={s.mapToMenuHeader}>STATIC VALUE</div>
                    <div style={{ padding: '8px 12px' }}>
                      <input
                        className={s.addSearchInput}
                        placeholder="Enter a fixed value…"
                        value={row.mapping.kind === 'static' ? (row.mapping.staticValue || '') : ''}
                        onChange={e => applyMapping(row.id, { kind: 'static', staticValue: e.target.value })}
                        autoFocus
                      />
                    </div>
                  </div>
                )}

                {/* Right panel — Object property submenu (type-filtered) */}
                {isPropActive && (
                  <div className={s.mapToRight}>
                    <div className={s.mapToMenuHeader}>{cat} PROPERTIES</div>
                    {compatProps.length === 0 ? (
                      <div className={s.mapToEmpty}>No compatible properties.</div>
                    ) : (
                      compatProps.map(p => {
                        const selected = row.mapping.kind === 'property_ref' && row.mapping.refPropertyColumn === p.columnName;
                        return (
                          <div
                            key={p.columnName}
                            className={s.otItem}
                            onClick={() => { applyMapping(row.id, { kind: 'property_ref', refPropertyColumn: p.columnName }); closeMapToMenu(); }}
                          >
                            <span className={s.otBtnIcon}>
                              {propertyIcon(p.isPrimaryKey, p.isTitle, p.dataType, 14)}
                            </span>
                            <span className={s.otItemName}>{p.displayName}</span>
                            {selected && <span className={s.mapToCheck}><CheckIcon size={14} /></span>}
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>,
              document.body,
            );
          })()}
        </>
      )}
    </div>
  );
}

// ============================================================================
// Mapping option row
// ============================================================================

function MapToOption({
  icon, label, hasSubmenu, active, onClick,
}: {
  icon: React.ReactNode;
  label: React.ReactNode;
  hasSubmenu?: boolean;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <div className={[s.mapToOption, active ? s.mapToOptionActive : ''].filter(Boolean).join(' ')} onClick={onClick}>
      <span className={s.mapToOptionIcon}>{icon}</span>
      <span className={s.mapToOptionLabel}>{label}</span>
      {hasSubmenu && (
        <span className={s.mapToOptionArrow}>
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><polyline points="9 6 15 12 9 18"/></svg>
        </span>
      )}
    </div>
  );
}

// ============================================================================
// Primary-key mode selector (modify-or-create variant)
// ============================================================================

function PkModeSelector({
  value, onChange,
}: {
  value: 'auto' | 'user';
  onChange: (m: 'auto' | 'user') => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  const label = value === 'user' ? 'User-entered primary key' : 'Auto-generated primary key';

  return (
    <div className={s.otSelector} ref={ref} style={{ marginBottom: 0 }}>
      <button
        type="button"
        className={[s.otBtn, open ? s.otBtnOpen : ''].join(' ')}
        onClick={() => setOpen(o => !o)}
      >
        <span className={s.otBtnName}>{label}</span>
        <span className={s.otBtnCaret}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="6 9 12 15 18 9"/></svg>
        </span>
      </button>

      {open && (
        <div className={s.otDropdown}>
          <div
            className={[s.otItem, value === 'user' ? s.otItemActive : ''].join(' ')}
            onClick={() => { onChange('user'); setOpen(false); }}
          >
            <span className={s.otItemName}>User-entered primary key</span>
          </div>
          <div
            className={[s.otItem, value === 'auto' ? s.otItemActive : ''].join(' ')}
            onClick={() => { onChange('auto'); setOpen(false); }}
          >
            <span className={s.otItemName}>Auto-generated primary key</span>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// Helpers
// ============================================================================

function cryptoRandomId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return (crypto as any).randomUUID();
  }
  return `row_${Math.random().toString(36).slice(2, 10)}`;
}
