// ═══════════════════════════════════════════════════════════════════
// CreateObjectMapping.tsx
// Variant of Step 2 for kind='object' + operation='create'.
// Picks target object type, shows PROPERTY ↔ MAP TO rows.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import s from '../actionwizard.module.css';
import { renderIconByName, renderDataTypeIcon } from '../../objecttype/IconColorPicker';
import {
  type SelectedObjectType,
  type ObjectTypeProperty,
  type CreateObjectMappingValue,
  type MappingRow,
  nextIdentifierLabel,
} from './types';

interface Props {
  value: CreateObjectMappingValue;
  onChange: (v: CreateObjectMappingValue) => void;
}

// ============================================================================
// ROLE ICONS (mirrors ObjectTypeProperties.tsx)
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

function propertyIcon(isPk: boolean, isTitle: boolean, dataType: string, size = 14): React.ReactNode {
  if (isPk) return <PkIcon size={size} />;
  if (isTitle) return <TitleIcon size={size} />;
  return renderDataTypeIcon(dataType, size) || renderIconByName('citation', size, 'var(--ws-text-tertiary, #8b949e)');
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
          const seedRow: MappingRow = {
            id: cryptoRandomId(),
            propertyColumn: pkProp.columnName,
            propertyDisplayName: pkProp.displayName,
            propertyDataType: pkProp.dataType,
            isPrimaryKey: true,
            isTitle: pkProp.isTitle,
            identifierLabel: nextIdentifierLabel([]),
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
    const row: MappingRow = {
      id: cryptoRandomId(),
      propertyColumn: p.columnName,
      propertyDisplayName: p.displayName,
      propertyDataType: p.dataType,
      isPrimaryKey: p.isPrimaryKey,
      isTitle: p.isTitle,
      identifierLabel: nextIdentifierLabel(value.rows),
    };
    onChange({ ...value, rows: [...value.rows, row] });
    setAddOpen(false);
  }, [value, onChange]);

  const handleRemoveRow = useCallback((rowId: string) => {
    onChange({ ...value, rows: value.rows.filter(r => r.id !== rowId) });
  }, [value, onChange]);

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
            value.rows.map(row => (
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

                {/* Identifier cell */}
                <div className={s.mapIdentifier}>
                  <span className={s.mapIdentifierIcon}>
                    <PkIcon size={14} />
                  </span>
                  <span className={s.mapIdentifierLabel}>{row.identifierLabel}</span>
                  <span className={s.mapIdentifierCaret}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="6 9 12 15 18 9"/></svg>
                  </span>
                  {!row.isPrimaryKey && (
                    <button
                      type="button"
                      className={s.mapRowRemove}
                      onClick={() => handleRemoveRow(row.id)}
                      title="Remove"
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                        <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                      </svg>
                    </button>
                  )}
                </div>
              </div>
            ))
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
        </>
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
