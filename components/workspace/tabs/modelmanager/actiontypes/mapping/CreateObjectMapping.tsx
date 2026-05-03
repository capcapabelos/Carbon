// ═══════════════════════════════════════════════════════════════════
// CreateObjectMapping.tsx
// Variant of Step 2 for kind='object' + operation='create'.
// Picks target object type, shows PROPERTY ↔ MAP TO rows.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import s from '../actionwizard.module.css';
import { renderIconByName } from '../../objecttype/IconColorPicker';
import { IdBadge } from '../../objecttype/PropertyRoleBadges';
import { propertyRoleIcon, propertyRoleIconFromFlags } from './_propertyIcon';
import {
  type SelectedObjectType,
  type ObjectTypeProperty,
  type CreateObjectMappingValue,
  type MappingRow,
  type ModifyMapping,
  nextIdentifierLabel,
} from './types';

interface Props {
  value: CreateObjectMappingValue;
  onChange: (v: CreateObjectMappingValue) => void;
}

// ============================================================================
// ROLE ICONS — delegated to the canonical PropertyRoleBadges via the
// shared `propertyRoleIconFromFlags` helper. Keeps PK gold / Title blue
// + tooltip behavior consistent with the model manager surfaces.
// ============================================================================

const propertyIcon = propertyRoleIconFromFlags;

// ── Map-to kind icons (mirrors ModifyObjectMapping) ──
function UserIcon({ size = 14, color = 'var(--ws-text-secondary, #57606a)' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>
    </svg>
  );
}

function ParamIcon({ size = 14, color = 'var(--ws-text-secondary, #57606a)' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/>
      <line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/>
    </svg>
  );
}

function CheckIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

// ── Mapping defaults / numbering helpers ──
function defaultMappingFor(p: ObjectTypeProperty): ModifyMapping {
  return { kind: 'parameter', parameterName: p.displayName };
}

function nextUniqueIdNumber(rows: MappingRow[]): number {
  const used = new Set(
    rows
      .map(r => r.mapping)
      .filter((m): m is ModifyMapping => !!m)
      .filter(m => m.kind === 'unique_id' && m.uniqueIdNumber != null)
      .map(m => (m as any).uniqueIdNumber as number),
  );
  let n = 1;
  while (used.has(n)) n++;
  return n;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function CreateObjectMapping({ value, onChange }: Props) {
  const [otList, setOtList] = useState<SelectedObjectType[]>([]);
  const [otLoading, setOtLoading] = useState(false);
  const [otOpen, setOtOpen] = useState(false);
  const otRef = useRef<HTMLDivElement>(null);

  const [properties, setProperties] = useState<ObjectTypeProperty[]>([]);
  const [propsLoading, setPropsLoading] = useState(false);

  const [addOpen, setAddOpen] = useState(false);
  const addRef = useRef<HTMLDivElement>(null);
  const addPanelRef = useRef<HTMLDivElement>(null);
  const [addPos, setAddPos] = useState<{ top: number; left: number; width: number } | null>(null);

  // ── Map-to popover state (mirrors ModifyObjectMapping, sans property_ref) ──
  const [mapToOpenRowId, setMapToOpenRowId] = useState<string | null>(null);
  const [mapToPanel, setMapToPanel] = useState<'parameter' | 'static' | null>(null);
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

  // ── Close OT dropdown on outside click ──
  useEffect(() => {
    if (!otOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (otRef.current && !otRef.current.contains(e.target as Node)) setOtOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [otOpen]);

  // ── Close Add dropdown on outside click (accounts for portal panel) ──
  useEffect(() => {
    if (!addOpen) return;
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      const insideTrigger = addRef.current?.contains(t);
      const insidePanel = addPanelRef.current?.contains(t);
      if (!insideTrigger && !insidePanel) setAddOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [addOpen]);

  // ── Close Map-to popover on outside click (accounts for portal panel) ──
  useEffect(() => {
    if (!mapToOpenRowId) return;
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      const anchor = mapToAnchorRef.current.get(mapToOpenRowId);
      if (!anchor?.contains(t) && !mapToPanelRef.current?.contains(t)) {
        setMapToOpenRowId(null);
        setMapToPanel(null);
      }
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [mapToOpenRowId]);

  // ── Position Map-to popover ──
  useEffect(() => {
    if (!mapToOpenRowId) return;
    const anchor = mapToAnchorRef.current.get(mapToOpenRowId);
    if (!anchor) return;
    const update = () => {
      const r = anchor.getBoundingClientRect();
      const totalW = mapToPanel ? 520 : 240;
      const left = Math.max(16, Math.min(r.left, window.innerWidth - totalW - 16));
      setMapToPos({ top: r.bottom + 4, left });
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => { window.removeEventListener('resize', update); window.removeEventListener('scroll', update, true); };
  }, [mapToOpenRowId, mapToPanel]);

  // ── Position Add dropdown via portal (escapes wizContentInner overflow) ──
  useEffect(() => {
    if (!addOpen || !addRef.current) return;
    const updatePos = () => {
      const rect = addRef.current!.getBoundingClientRect();
      setAddPos({ top: rect.bottom + 4, left: rect.left, width: Math.max(280, rect.width) });
    };
    updatePos();
    window.addEventListener('resize', updatePos);
    window.addEventListener('scroll', updatePos, true);
    return () => {
      window.removeEventListener('resize', updatePos);
      window.removeEventListener('scroll', updatePos, true);
    };
  }, [addOpen]);

  // ── When OT changes, fetch its properties and seed PK row ──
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

        const pkProp = props.find(p => p.isPrimaryKey);
        if (pkProp && !value.rows.some(r => r.propertyColumn === pkProp.columnName)) {
          // The PK row is locked to `unique_id` — every new object must
          // get a fresh identifier; users don't edit the mapping on it.
          const seedRow: MappingRow = {
            id: cryptoRandomId(),
            propertyColumn: pkProp.columnName,
            propertyDisplayName: pkProp.displayName,
            propertyDataType: pkProp.dataType,
            isPrimaryKey: true,
            isTitle: pkProp.isTitle,
            identifierLabel: nextIdentifierLabel([]),
            mapping: { kind: 'unique_id', uniqueIdNumber: 1 },
          };
          onChange({ ...value, rows: [seedRow, ...value.rows.filter(r => !r.isPrimaryKey)] });
        }
      })
      .finally(() => { if (!cancelled) setPropsLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  const handleAddProperty = useCallback((p: ObjectTypeProperty) => {
    // New non-PK rows default to `parameter` so callers supply values
    // by name. The user can switch to static / current_user / unique_id
    // via the Map-to popover.
    const row: MappingRow = {
      id: cryptoRandomId(),
      propertyColumn: p.columnName,
      propertyDisplayName: p.displayName,
      propertyDataType: p.dataType,
      isPrimaryKey: p.isPrimaryKey,
      isTitle: p.isTitle,
      identifierLabel: nextIdentifierLabel(value.rows),
      mapping: defaultMappingFor(p),
    };
    onChange({ ...value, rows: [...value.rows, row] });
    setAddOpen(false);
  }, [value, onChange]);

  const handleRemoveRow = useCallback((rowId: string) => {
    onChange({ ...value, rows: value.rows.filter(r => r.id !== rowId) });
  }, [value, onChange]);

  // ── Map-to popover handlers ──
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

  const openMapToMenu = useCallback((row: MappingRow) => {
    if (row.isPrimaryKey) return; // PK row is locked
    setMapToOpenRowId(row.id);
    if (row.mapping?.kind === 'parameter') setMapToPanel('parameter');
    else if (row.mapping?.kind === 'static') setMapToPanel('static');
    else setMapToPanel(null);
  }, []);

  const iconForMapping = useCallback((m: ModifyMapping | undefined, row: MappingRow): React.ReactNode => {
    if (!m) return <IdBadge size={14} />;
    switch (m.kind) {
      // Parameter mirrors the property's data type. PK keeps the gold
      // badge (the value really IS a primary-key-shaped value), but
      // Title falls through to the data-type icon — the title role is
      // a display concern of the OT, not the parameter's runtime shape.
      case 'parameter':    return propertyRoleIcon({
        isPrimaryKey: row.isPrimaryKey,
        isTitle:      false,                 // intentionally suppressed
        dataType:     row.propertyDataType,
      });
      case 'static':       return renderIconByName('citation', 14, 'var(--ws-text-secondary)');
      case 'unique_id':    return <IdBadge size={14} />;
      case 'current_user': return <UserIcon size={14} />;
      // property_ref is not exposed in Create — fall through to generic.
      default:             return <IdBadge size={14} />;
    }
  }, []);

  const labelForMapping = useCallback((m: ModifyMapping | undefined, fallback: string): string => {
    if (!m) return fallback;
    switch (m.kind) {
      case 'parameter':    return m.parameterName || 'Parameter';
      case 'static':       return m.staticValue ? `"${m.staticValue}"` : 'Static value';
      case 'unique_id':    return `Unique Identifier ${m.uniqueIdNumber ?? ''}`.trim();
      case 'current_user': return 'Current User';
      default:             return fallback;
    }
  }, []);

  const availableProps = properties.filter(p => !value.rows.some(r => r.propertyColumn === p.columnName));

  // ────────────────────────────────────────────────────────────────────
  // Render
  // ────────────────────────────────────────────────────────────────────

  return (
    <div>
      {/* ── Object type selector ── */}
      <div className={s.otSelector} ref={otRef}>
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

      {/* ── Mapping table ── */}
      {value.objectType && (
        <>
          <div className={s.mapColHeader}>
            <span className={s.mapColProperty}>PROPERTY</span>
            <span className={s.mapColSpacer} />
            <span className={s.mapColMapTo}>MAP TO</span>
          </div>

          {propsLoading && value.rows.length === 0 ? (
            <div className={s.otEmpty} style={{ padding: '24px 0' }}>Loading properties…</div>
          ) : (
            value.rows.map(row => {
              const setAnchor = (el: HTMLDivElement | null) => {
                if (el) mapToAnchorRef.current.set(row.id, el);
                else mapToAnchorRef.current.delete(row.id);
              };
              const isLocked = row.isPrimaryKey;
              return (
                <div key={row.id} className={s.mapRow}>
                  {/* Property cell */}
                  <div className={s.mapProperty}>
                    <span className={s.mapPropertyIcon}>
                      {propertyIcon(row.isPrimaryKey, row.isTitle, row.propertyDataType, 14)}
                    </span>
                    <span className={s.mapPropertyName}>{row.propertyDisplayName}</span>
                  </div>

                  {/* Arrow */}
                  <div className={s.mapArrow}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                      <line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/>
                    </svg>
                  </div>

                  {/* Identifier cell — PK row is locked (auto unique_id);
                      other rows open the Map-to popover on click. */}
                  <div
                    ref={isLocked ? undefined : setAnchor}
                    className={s.mapIdentifier}
                    onClick={isLocked ? undefined : () => openMapToMenu(row)}
                    style={isLocked ? { cursor: 'default', borderColor: 'var(--ws-border, rgba(0,0,0,0.08))' } : undefined}
                  >
                    <span className={s.mapIdentifierIcon}>
                      {isLocked ? <IdBadge size={14} /> : iconForMapping(row.mapping, row)}
                    </span>
                    <span className={s.mapIdentifierLabel}>
                      {isLocked
                        ? row.identifierLabel
                        : labelForMapping(row.mapping, row.identifierLabel)}
                    </span>
                    {!isLocked && (
                      <span className={s.mapIdentifierCaret}>
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="6 9 12 15 18 9"/></svg>
                      </span>
                    )}
                    {!isLocked && (
                      <button
                        type="button"
                        className={s.mapRowRemove}
                        onClick={e => { e.stopPropagation(); handleRemoveRow(row.id); }}
                        title="Remove"
                      >
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                          <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                        </svg>
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}

          {/* Add property */}
          <div className={s.mapAddWrap} ref={addRef}>
            <button
              type="button"
              className={s.mapAddBtn}
              onClick={() => setAddOpen(o => !o)}
              disabled={availableProps.length === 0}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
              Add property
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="6 9 12 15 18 9"/></svg>
            </button>

            {addOpen && availableProps.length > 0 && addPos && typeof document !== 'undefined' && createPortal(
              <div
                ref={addPanelRef}
                className={s.mapAddDropdown}
                style={{ position: 'fixed', top: addPos.top, left: addPos.left, minWidth: addPos.width }}
              >
                {availableProps.map(p => (
                  <div key={p.columnName} className={s.otItem} onClick={() => handleAddProperty(p)}>
                    <span className={s.otBtnIcon}>
                      {propertyIcon(p.isPrimaryKey, p.isTitle, p.dataType, 14)}
                    </span>
                    <span className={s.otItemName}>{p.displayName}</span>
                    <span style={{ fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)' }}>{p.dataType}</span>
                  </div>
                ))}
              </div>,
              document.body,
            )}
          </div>

          {/* MAP TO popover (rendered for non-PK rows). Mirrors the
              ModifyObjectMapping popover, minus property_ref since
              Create has no upstream OT row to reference. */}
          {mapToOpenRowId && mapToPos && typeof document !== 'undefined' && (() => {
            const row = value.rows.find(r => r.id === mapToOpenRowId);
            if (!row) return null;
            const isParamActive  = mapToPanel === 'parameter';
            const isStaticActive = mapToPanel === 'static';

            return createPortal(
              <div
                ref={mapToPanelRef}
                className={s.mapToMenu}
                style={{ position: 'fixed', top: mapToPos.top, left: mapToPos.left }}
              >
                {/* Left panel — kind options */}
                <div className={s.mapToLeft}>
                  <div className={s.mapToMenuHeader}>SELECT MAPPING TYPE</div>
                  <MapToOption
                    icon={<ParamIcon size={14} />}
                    label="Parameter"
                    hasSubmenu
                    active={isParamActive}
                    onClick={() => {
                      if (row.mapping?.kind !== 'parameter') {
                        applyMapping(row.id, { kind: 'parameter', parameterName: row.propertyDisplayName });
                      }
                      setMapToPanel('parameter');
                    }}
                  />
                  <MapToOption
                    icon={renderIconByName('citation', 14, 'var(--ws-text-secondary)')}
                    label="Static value"
                    hasSubmenu
                    active={isStaticActive}
                    onClick={() => {
                      if (row.mapping?.kind !== 'static') {
                        applyMapping(row.id, { kind: 'static', staticValue: '' });
                      }
                      setMapToPanel('static');
                    }}
                  />
                  <MapToOption
                    icon={<IdBadge size={14} />}
                    label="Unique Identifier"
                    onClick={() => {
                      if (row.mapping?.kind !== 'unique_id') {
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
                </div>

                {/* Right panel — Parameter rename */}
                {isParamActive && (
                  <div className={s.mapToRight}>
                    <div className={s.mapToMenuHeader}>PARAMETER NAME</div>
                    <div style={{ padding: '8px 12px' }}>
                      <input
                        className={s.addSearchInput}
                        placeholder="Parameter name…"
                        value={row.mapping?.kind === 'parameter' ? (row.mapping.parameterName ?? '') : ''}
                        onChange={e => applyMapping(row.id, { kind: 'parameter', parameterName: e.target.value })}
                        autoFocus
                      />
                    </div>
                  </div>
                )}

                {/* Right panel — Static value */}
                {isStaticActive && (
                  <div className={s.mapToRight}>
                    <div className={s.mapToMenuHeader}>STATIC VALUE</div>
                    <div style={{ padding: '8px 12px' }}>
                      <input
                        className={s.addSearchInput}
                        placeholder="Enter a fixed value…"
                        value={row.mapping?.kind === 'static' ? (row.mapping.staticValue ?? '') : ''}
                        onChange={e => applyMapping(row.id, { kind: 'static', staticValue: e.target.value })}
                        autoFocus
                      />
                    </div>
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
// Map-to option row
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
// HELPERS
// ============================================================================

function cryptoRandomId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return (crypto as any).randomUUID();
  }
  return `row_${Math.random().toString(36).slice(2, 10)}`;
}
