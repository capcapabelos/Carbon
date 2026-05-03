// ═══════════════════════════════════════════════════════════════════
// BackingObjectMapping.tsx
//
// Property-mapping table for an action type whose backing link_type
// uses the `backing_object` join method. The OT is fixed (the backing
// OT itself), and the two FK columns wired to source/target are
// excluded from the mapping rows entirely — the runtime auto-fills
// them from the chosen source/target object IDs at execution time.
//
// Kinds exposed (subset of ModifyMapping):
//   · parameter     — caller-supplied at execution
//   · static        — fixed literal value
//   · current_user  — captured user id
//   · unique_id     — auto-generated identifier (e.g. for the PK)
//
// `property_ref` is intentionally omitted for now — it would imply
// referencing source/target object properties (a 3-entity ref), which
// deserves its own UX and isn't needed for the first cut.
//
// On mount, every non-excluded property is auto-seeded as a `parameter`
// row so the user starts with the full surface area of the backing OT
// pre-staged. They can remove / re-map / re-add freely.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import s from '../actionwizard.module.css';
import { renderIconByName, renderDataTypeIcon } from '../../objecttype/IconColorPicker';
import { PkBadge, TitleBadge, IdBadge, RoleTooltip, formatTypeLabel } from '../../objecttype/PropertyRoleBadges';
import { propertyRoleIcon } from './_propertyIcon';
import type {
  ObjectTypeProperty,
  ModifyMapping,
  ModifyMappingRow,
  LinkBackingMappingValue,
  BackingObjectTypeInfo,
} from './types';

interface Props {
  backing: BackingObjectTypeInfo;
  value: LinkBackingMappingValue;
  onChange: (v: LinkBackingMappingValue) => void;
}

// ============================================================================
// KIND ICONS — only the non-property-role icons stay local. PK / Title
// come from the canonical PropertyRoleBadges (gold key + blue bookmark
// + tooltips) so the visuals match the model manager surfaces exactly.
// ============================================================================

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

// Property-role icon — delegates to the canonical PropertyRoleBadges
// so PK gold / Title blue + tooltip behavior stay aligned everywhere.
const propertyIcon = propertyRoleIcon;

// ============================================================================
// HELPERS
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

function rowFromProperty(p: ObjectTypeProperty): ModifyMappingRow {
  return {
    id: cryptoRandomId(),
    propertyColumn: p.columnName,
    propertyDisplayName: p.displayName,
    propertyDataType: p.dataType,
    isPrimaryKey: p.isPrimaryKey,
    isTitle: p.isTitle,
    mapping: defaultMappingFor(p),
  };
}

function cryptoRandomId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return (crypto as any).randomUUID();
  }
  return `row_${Math.random().toString(36).slice(2, 10)}`;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function BackingObjectMapping({ backing, value, onChange }: Props) {
  const [properties, setProperties] = useState<ObjectTypeProperty[]>([]);
  const [propsLoading, setPropsLoading] = useState(false);
  const [pkColumn, setPkColumn] = useState<string | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [addSearch, setAddSearch] = useState('');
  const addRef = useRef<HTMLDivElement>(null);
  const addPanelRef = useRef<HTMLDivElement>(null);
  const [addPos, setAddPos] = useState<{ top: number; left: number; width: number } | null>(null);

  const [mapToOpenRowId, setMapToOpenRowId] = useState<string | null>(null);
  const [mapToPanel, setMapToPanel] = useState<'parameter' | 'static' | null>(null);
  const mapToAnchorRef = useRef<Map<string, HTMLElement>>(new Map());
  const mapToPanelRef = useRef<HTMLDivElement>(null);
  const [mapToPos, setMapToPos] = useState<{ top: number; left: number } | null>(null);

  // ── Columns excluded from the mapping table ──────────────────────
  // The two backing FKs are auto-filled by the runtime; the PK is
  // either auto-generated by the DB (default) or surfaced as a
  // unique_id row — never as a parameter — to keep the contract clean.
  const excluded = useMemo(() => {
    const set = new Set<string>();
    if (backing.fkToSourceColumn) set.add(backing.fkToSourceColumn);
    if (backing.fkToTargetColumn) set.add(backing.fkToTargetColumn);
    if (pkColumn) set.add(pkColumn);
    return set;
  }, [backing.fkToSourceColumn, backing.fkToTargetColumn, pkColumn]);

  // ── Load backing OT properties + seed rows ───────────────────────
  // We keep a `seededRef` flag so the auto-seed runs once per backing
  // selection. Re-mounts with a different backing OT trigger a reseed.
  const seededRef = useRef<string | null>(null);

  useEffect(() => {
    if (!backing.id) return;
    let cancelled = false;
    setPropsLoading(true);
    fetch(`/api/model?objectTypeId=${backing.id}`)
      .then(r => (r.ok ? r.json() : null))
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
        setPkColumn(pkCol);

        // First-time seed for this backing OT — fill rows with every
        // non-excluded property as a parameter binding so the user
        // sees the full surface area pre-staged.
        if (seededRef.current !== backing.id && value.rows.length === 0) {
          const skip = new Set<string>([
            backing.fkToSourceColumn ?? '',
            backing.fkToTargetColumn ?? '',
            pkCol ?? '',
          ].filter(Boolean));
          const seeded = props
            .filter(p => !skip.has(p.columnName))
            .map(rowFromProperty);
          if (seeded.length > 0) onChange({ rows: seeded });
        }
        seededRef.current = backing.id;
      })
      .finally(() => { if (!cancelled) setPropsLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backing.id]);

  // ── Outside-click dismissers ─────────────────────────────────────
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
        setMapToPanel(null);
      }
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [mapToOpenRowId]);

  // ── Portal positioning ───────────────────────────────────────────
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
      const totalW = mapToPanel ? 520 : 240;
      const left = Math.max(16, Math.min(r.left, window.innerWidth - totalW - 16));
      setMapToPos({ top: r.bottom + 4, left });
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => { window.removeEventListener('resize', update); window.removeEventListener('scroll', update, true); };
  }, [mapToOpenRowId, mapToPanel]);

  // ── Row mutations ────────────────────────────────────────────────
  const addProperty = useCallback((p: ObjectTypeProperty) => {
    if (excluded.has(p.columnName)) return;
    onChange({ rows: [...value.rows, rowFromProperty(p)] });
    setAddOpen(false);
    setAddSearch('');
  }, [value.rows, onChange, excluded]);

  const addAllProperties = useCallback(() => {
    const taken = new Set(value.rows.map(r => r.propertyColumn));
    const newRows = properties
      .filter(p => !excluded.has(p.columnName) && !taken.has(p.columnName))
      .map(rowFromProperty);
    if (newRows.length === 0) return;
    onChange({ rows: [...value.rows, ...newRows] });
    setAddOpen(false);
    setAddSearch('');
  }, [value.rows, onChange, properties, excluded]);

  const removeRow = useCallback((rowId: string) => {
    onChange({ rows: value.rows.filter(r => r.id !== rowId) });
  }, [value.rows, onChange]);

  const applyMapping = useCallback((rowId: string, mapping: ModifyMapping) => {
    onChange({
      rows: value.rows.map(r => r.id === rowId ? { ...r, mapping } : r),
    });
  }, [value.rows, onChange]);

  const closeMapToMenu = useCallback(() => {
    setMapToOpenRowId(null);
    setMapToPanel(null);
  }, []);

  const openMapToMenu = useCallback((row: ModifyMappingRow) => {
    setMapToOpenRowId(row.id);
    if (row.mapping.kind === 'parameter') setMapToPanel('parameter');
    else if (row.mapping.kind === 'static') setMapToPanel('static');
    else setMapToPanel(null);
  }, []);

  // ── Display helpers ──────────────────────────────────────────────
  const iconForMapping = useCallback((m: ModifyMapping, row: ModifyMappingRow): React.ReactNode => {
    switch (m.kind) {
      // PK keeps its gold badge; Title falls through to the data-type
      // icon. The title role is a display concern of the OT, not the
      // shape of the runtime value flowing through this mapping.
      case 'parameter': {
        if (m.parameterSourceColumn) {
          const p = properties.find(pp => pp.columnName === m.parameterSourceColumn);
          if (p) return propertyIcon({ isPrimaryKey: p.isPrimaryKey, isTitle: false, dataType: p.dataType });
        }
        return renderIconByName(backing.icon, 14, backing.color);
      }
      case 'static':       return renderIconByName('citation', 14, 'var(--ws-text-secondary)');
      case 'unique_id':    return <IdBadge size={14} />;
      case 'current_user': return <UserIcon size={14} />;
      case 'property_ref': return propertyIcon({
        isPrimaryKey: row.isPrimaryKey,
        isTitle:      false,                 // intentionally suppressed
        dataType:     row.propertyDataType,
      });
    }
  }, [properties, backing.icon, backing.color]);

  const labelForMapping = useCallback((m: ModifyMapping): string => {
    switch (m.kind) {
      case 'parameter':    return m.parameterName || 'Parameter';
      case 'static':       return m.staticValue ? `"${m.staticValue}"` : 'Static value';
      case 'unique_id':    return `Unique Identifier ${m.uniqueIdNumber ?? ''}`.trim();
      case 'current_user': return 'Current User';
      case 'property_ref': return m.refPropertyColumn || 'Property';
    }
  }, []);

  // ── Add-property dropdown items ──────────────────────────────────
  const addableProperties = useMemo(() => {
    const taken = new Set(value.rows.map(r => r.propertyColumn));
    const q = addSearch.trim().toLowerCase();
    return properties.filter(p => {
      if (excluded.has(p.columnName)) return false;
      if (taken.has(p.columnName)) return false;
      if (!q) return true;
      return p.displayName.toLowerCase().includes(q) || p.columnName.toLowerCase().includes(q);
    });
  }, [properties, value.rows, addSearch, excluded]);

  // ────────────────────────────────────────────────────────────────────
  // Render
  // ────────────────────────────────────────────────────────────────────

  if (propsLoading && value.rows.length === 0) {
    return (
      <div className={s.otEmpty} style={{ padding: '16px 0' }}>Loading {backing.name} properties…</div>
    );
  }

  return (
    <div style={{ marginTop: 14 }}>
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
                {propertyIcon({
                  isPrimaryKey: row.isPrimaryKey,
                  isTitle: row.isTitle,
                  dataType: row.propertyDataType,
                })}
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

      {value.rows.length === 0 && !propsLoading && (
        <div className={s.otEmpty} style={{ padding: '16px 0' }}>
          No metadata to map. Add a property below or skip — the backing object
          will be created with auto-filled FKs only.
        </div>
      )}

      {/* Add property */}
      <div className={s.mapAddWrap} ref={addRef}>
        <button
          type="button"
          className={s.mapAddBtn}
          onClick={() => setAddOpen(o => !o)}
          disabled={addableProperties.length === 0 && !addSearch}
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

            {addableProperties.length === 0 ? (
              <div className={s.otEmpty}>
                {addSearch ? `No matches for "${addSearch}"` : 'All properties already mapped'}
              </div>
            ) : (
              addableProperties.map(p => (
                <div
                  key={p.columnName}
                  className={s.otItem}
                  onClick={() => addProperty(p)}
                >
                  <span className={s.otBtnIcon}>
                    {propertyIcon(p)}
                  </span>
                  <span className={s.otItemName}>{p.displayName}</span>
                  {p.isTitle && !p.isPrimaryKey && <TitleBadge size={13} />}
                </div>
              ))
            )}

            {addableProperties.length > 0 && (
              <div
                className={s.addAllBtn}
                onClick={addAllProperties}
              >
                Add all properties
              </div>
            )}
          </div>,
          document.body,
        )}
      </div>

      {/* MAP TO popover */}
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
                icon={<IdBadge size={14} />}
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
            </div>

            {/* Parameter submenu — backing OT itself + per-property options */}
            {isParamActive && (
              <div className={s.mapToRight}>
                <div className={s.mapToMenuHeader}>PARAMETERS</div>

                <div
                  className={s.otItem}
                  onClick={() => {
                    applyMapping(row.id, { kind: 'parameter', parameterName: backing.name });
                    closeMapToMenu();
                  }}
                >
                  <span className={s.otBtnIcon}>{renderIconByName(backing.icon, 14, backing.color)}</span>
                  <span className={s.otItemName}>{backing.name}</span>
                  {row.mapping.kind === 'parameter' && !row.mapping.parameterSourceColumn && (
                    <span className={s.mapToCheck}><CheckIcon size={14} /></span>
                  )}
                </div>

                {properties.length === 0 ? (
                  <div className={s.mapToEmpty}>No properties.</div>
                ) : (
                  properties
                    .filter(p => !excluded.has(p.columnName))
                    .map(p => {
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
                          <span className={s.otBtnIcon}>{propertyIcon(p)}</span>
                          <span className={s.otItemName}>{p.displayName}</span>
                          {selected && <span className={s.mapToCheck}><CheckIcon size={14} /></span>}
                        </div>
                      );
                    })
                )}
              </div>
            )}

            {/* Static value submenu */}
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
          </div>,
          document.body,
        );
      })()}
    </div>
  );
}

// ============================================================================
// Map-to option row (kept local to avoid coupling with ModifyObjectMapping)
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
