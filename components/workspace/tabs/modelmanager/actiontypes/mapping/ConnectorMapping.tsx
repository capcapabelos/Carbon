// ═══════════════════════════════════════════════════════════════════
// ConnectorMapping.tsx — Step 2 variant for connector action types
//
// Renders the template fields for the selected connector action,
// lets the user pick a backing Object Type, and map external fields
// ↔ OT properties with full traceability.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import dynamic from 'next/dynamic';

// Fase 5.7 — lazy-load del editor Monaco. jsonata + monaco quedan
// fuera del bundle principal hasta que un user abra la submenu de
// `computed` por primera vez.
const ExpressionEditor = dynamic(() => import('./ExpressionEditor'), {
  ssr:     false,
  loading: () => <div style={{ padding: 12, fontSize: 11.5, color: 'var(--ws-text-tertiary, #8b949e)' }}>Loading editor…</div>,
});
import s from '../actionwizard.module.css';
import ObjectTypeSelector from '../ObjectTypeSelector';
import type { ConnectorSelection } from '../ConnectorPicker';
import type { ConnectorMappingValue, ConnectorMappingRow, ConnectorFieldMapping, TemplateField } from '../templates/types';
import { getTemplate, getFieldsForAction, seedMappingRows, getMappingLabel, isTypeCompatible, getAllowedCustomDirections, getAllowedFieldTypes, getRemainingCustomSlots, findIdentityAnchor } from '../templates';
import type { ExternalFieldType } from '../templates';
import { getServiceIconUrl } from '@/lib/nodes/service-utils';
import { renderIconByName, renderDataTypeIcon } from '../../objecttype/IconColorPicker';
import type { SelectedObjectType } from './types';
// Fase 8.5.c — contract mode header + override drawer
import ContractModeHeader from './ContractModeHeader';
import ContractModeDrawer from './ContractModeDrawer';
import {
  contractBehavior,
  deriveContractFromOperation,
} from '@/lib/executors/actiontype/contract';
import type { Contract } from '@/lib/executors/actiontype/types';

// ============================================================================
// TYPES
// ============================================================================

interface ObjectTypeProperty {
  columnName: string;
  displayName: string;
  dataType: string;
  isPrimaryKey: boolean;
  isTitle: boolean;
}

interface Props {
  connectorSelection: ConnectorSelection;
  value: ConnectorMappingValue;
  onChange: (v: ConnectorMappingValue) => void;
}

// ============================================================================
// HELPERS
// ============================================================================

let idCounter = 0;
function genId(): string { return `cm_${Date.now()}_${++idCounter}`; }

// Fase 5.7 — ExternalFieldType (wizard) → InferredType (engine).
// Usado para dar el `targetType` al ExpressionEditor → soft warning si
// el user escribe algo que no encaja con el tipo del campo destino.
function mapFieldTypeToInferred(
  ft?: string,
): 'number' | 'string' | 'boolean' | 'array' | 'object' | 'date' | 'unknown' {
  switch (ft) {
    case 'number':
    case 'decimal':   return 'number';
    case 'boolean':   return 'boolean';
    case 'date':
    case 'datetime':  return 'date';
    case 'json':      return 'object';
    case 'string':
    case 'text':
    case 'email':
    case 'url':
    case 'uuid':
    case 'richtext':
    case 'file':
    case 'enum':      return 'string';
    default:          return 'unknown';
  }
}

function fieldDirectionLabel(dir: string): string {
  if (dir === 'input') return 'INPUT';
  if (dir === 'output') return 'OUTPUT';
  return 'IN/OUT';
}

function fieldDirectionColor(dir: string): string {
  if (dir === 'input') return '#2d72d2';
  if (dir === 'output') return '#238551';
  return '#b86e00';
}

// ============================================================================
// PROPERTY ICONS (PK / Title / data-type)
// ============================================================================

function PkIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="#b86e00" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4" />
    </svg>
  );
}

function TitleIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 7V4h16v3M9 20h6M12 4v16" />
    </svg>
  );
}

function propIcon(isPk: boolean, isTitle: boolean, dataType: string, size = 14): React.ReactNode {
  if (isPk) return <PkIcon size={size} />;
  if (isTitle) return <TitleIcon size={size} />;
  return renderDataTypeIcon(dataType, size) || renderIconByName('citation', size, 'var(--ws-text-tertiary, #8b949e)');
}

function propRoleBadge(isPk: boolean, isTitle: boolean): React.ReactNode {
  if (isPk) return <span style={{ fontSize: 9, fontWeight: 700, padding: '1px 4px', borderRadius: 3, background: 'rgba(184,110,0,0.12)', color: '#b86e00', lineHeight: '14px' }}>PK</span>;
  if (isTitle) return <span style={{ fontSize: 9, fontWeight: 700, padding: '1px 4px', borderRadius: 3, background: 'rgba(45,114,210,0.1)', color: '#2d72d2', lineHeight: '14px' }}>TITLE</span>;
  return null;
}

// ============================================================================
// SERVICE ICON
// ============================================================================

function ServiceIcon({ serviceName, size = 18 }: { serviceName: string; size?: number }) {
  const [err, setErr] = useState(false);
  const url = useMemo(() => getServiceIconUrl(serviceName), [serviceName]);
  if (url && !err)
    return <img src={url} alt={serviceName} width={size} height={size}
      onError={() => setErr(true)} style={{ objectFit: 'contain' }} />;
  return <span style={{ width: size, height: size, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
    borderRadius: 4, background: 'var(--ws-bg-subtle, #f6f8fa)', fontSize: size * 0.45, fontWeight: 600,
    color: 'var(--ws-text-secondary, #57606a)' }}>{serviceName.charAt(0).toUpperCase()}</span>;
}

// ============================================================================
// MAPPING STRATEGY LABELS
// ============================================================================

const STRATEGY_OPTIONS: { value: ConnectorFieldMapping['strategy']; label: string; hasSubmenu: boolean }[] = [
  { value: 'direct',   label: 'OT Property',     hasSubmenu: true },
  { value: 'static',   label: 'Static value',    hasSubmenu: true },
  // Fase 5.7 — computed expressions (JSONata) expuestas en el picker.
  { value: 'computed', label: 'Computed (ƒ)',    hasSubmenu: true },
];

// ============================================================================
// COMPONENT
// ============================================================================

export default function ConnectorMapping({ connectorSelection, value, onChange }: Props) {
  const { app, action } = connectorSelection;
  const service = app.name;
  const resource = action.resource ?? '';
  const operation = action.operation ?? '';

  // ── Template lookup ──
  const template = useMemo(() => getTemplate(service), [service]);
  const actionTemplate = useMemo(
    () => template?.actions.find(a => a.resource === resource && a.operation === operation) ?? null,
    [template, resource, operation],
  );
  const templateFields = useMemo(
    () => getFieldsForAction(service, resource, operation),
    [service, resource, operation],
  );

  // ── Constraints derived from the action template ──
  const allowedDirs = useMemo(
    () => actionTemplate ? getAllowedCustomDirections(actionTemplate) : { input: true, output: true },
    [actionTemplate],
  );
  const allowedTypes = useMemo(
    () => actionTemplate ? getAllowedFieldTypes(actionTemplate) : [],
    [actionTemplate],
  );
  const remainingSlots = useMemo(
    () => actionTemplate ? getRemainingCustomSlots(actionTemplate, value.rows, templateFields) : Infinity,
    [actionTemplate, value.rows, templateFields],
  );

  // ── OT properties ──
  const [properties, setProperties] = useState<ObjectTypeProperty[]>([]);
  const [propsLoading, setPropsLoading] = useState(false);

  // ── Fase 8.5.c — contract mode (resolution + drawer state) ──
  //
  // El contract vive en `value.contract` (seteado por el wizard desde
  // ConnectorPicker via useEffect). Si no está, lo derivamos del
  // operation como fallback. La resolución es estable: `useMemo`.
  const contract: Contract = useMemo(
    () => value.contract ?? deriveContractFromOperation(operation),
    [value.contract, operation],
  );
  const behavior = useMemo(() => contractBehavior(contract), [contract]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const applyContract = useCallback((next: Contract) => {
    onChange({ ...value, contract: next });
    setDrawerOpen(false);
  }, [value, onChange]);

  // ── Mapping row menu state ──
  const [activeRowId, setActiveRowId] = useState<string | null>(null);
  const [menuStrategy, setMenuStrategy] = useState<ConnectorFieldMapping['strategy'] | null>(null);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // ── Tooltip for disabled properties ──
  const [disabledTip, setDisabledTip] = useState<{ top: number; left: number; message: string } | null>(null);

  // ── Seed rows when template or action changes ──
  useEffect(() => {
    if (!templateFields.length) return;
    if (value.service === service && value.resource === resource && value.operation === operation && value.rows.length > 0) return;
    onChange({
      ...value,
      service,
      resource,
      operation,
      rows: seedMappingRows(templateFields, genId),
    });
  }, [service, resource, operation, templateFields]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Fetch properties when OT changes ──
  useEffect(() => {
    if (!value.objectType) { setProperties([]); return; }
    let cancelled = false;
    setPropsLoading(true);
    fetch(`/api/model?objectTypeId=${value.objectType.id}`)
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        if (cancelled) return;
        // Source of truth: object_types.primary_key_column / title_column.
        // The role field on each property is a cached mirror that used to
        // drift when the PK changed via the mapping UI.
        const pkCol: string | null    = data?.objectType?.primary_key_column || null;
        const titleCol: string | null = data?.objectType?.title_column || null;
        const props: ObjectTypeProperty[] = (data?.properties ?? []).map((p: any) => ({
          columnName: p.column_name,
          displayName: p.display_name,
          dataType: p.data_type ?? 'text',
          isPrimaryKey: pkCol ? p.column_name === pkCol : false,
          isTitle:      titleCol ? p.column_name === titleCol : false,
        }));
        setProperties(props);
      })
      .finally(() => { if (!cancelled) setPropsLoading(false); });
    return () => { cancelled = true; };
  }, [value.objectType?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Handlers ──
  const handleOtChange = useCallback((ot: SelectedObjectType | null) => {
    const mapped: ConnectorMappingValue['objectType'] = ot ? {
      id: ot.id, name: ot.name, icon: ot.icon, color: ot.color,
      primaryKeyColumn: ot.primaryKeyColumn,
    } : null;
    // Reset mappings when OT changes
    onChange({
      ...value,
      objectType: mapped,
      rows: value.rows.map(r => ({ ...r, mapping: { strategy: 'unmapped' as const } })),
    });
  }, [value, onChange]);

  const selectedOt: SelectedObjectType | null = value.objectType ? {
    id: value.objectType.id, name: value.objectType.name,
    icon: value.objectType.icon, color: value.objectType.color,
    status: 'active', primaryKeyColumn: value.objectType.primaryKeyColumn,
  } : null;

  const applyMapping = useCallback((rowId: string, mapping: ConnectorFieldMapping) => {
    onChange({
      ...value,
      rows: value.rows.map(r => r.id === rowId ? { ...r, mapping } : r),
    });
  }, [value, onChange]);

  const openMenu = useCallback((rowId: string, btnRect: DOMRect) => {
    const row = value.rows.find(r => r.id === rowId);
    const isOutputRow = !!row && (row.field.direction === 'output' || row.field.direction === 'bidirectional');
    const existing = row?.mapping.strategy ?? 'unmapped';

    // Outputs never use `static` — if a legacy row has one saved,
    // the menu still opens on `direct` and any new selection overwrites
    // it.  This is the single choke point that enforces the rule.
    const initial: ConnectorFieldMapping['strategy'] =
      existing === 'unmapped' || (isOutputRow && existing === 'static')
        ? 'direct'
        : existing;

    setActiveRowId(rowId);
    setMenuStrategy(initial);
    const top = btnRect.bottom + 4;
    const left = Math.max(8, btnRect.right - 440);
    setMenuPos({ top, left });
  }, [value.rows]);

  const closeMenu = useCallback(() => {
    setActiveRowId(null);
    setMenuStrategy(null);
    setMenuPos(null);
  }, []);

  // ── Advanced: add / remove fields ──
  const [addingField, setAddingField] = useState<'input' | 'output' | null>(null);
  const [newFieldName, setNewFieldName] = useState('');
  const [newFieldType, setNewFieldType] = useState<TemplateField['type']>('string');

  const removeRow = useCallback((rowId: string) => {
    onChange({ ...value, rows: value.rows.filter(r => r.id !== rowId) });
  }, [value, onChange]);

  const addCustomField = useCallback((direction: 'input' | 'output') => {
    if (!newFieldName.trim()) return;
    const key = newFieldName.trim().toLowerCase().replace(/\s+/g, '_');
    const existingKeys = new Set(value.rows.map(r => r.field.key));
    if (existingKeys.has(key)) return;
    const newField: TemplateField = {
      key,
      displayName: newFieldName.trim(),
      type: newFieldType,
      required: false,
      direction,
      description: 'Custom field',
    };
    onChange({
      ...value,
      rows: [...value.rows, { id: genId(), field: newField, mapping: { strategy: 'unmapped' as const } }],
    });
    setNewFieldName('');
    setNewFieldType('string');
    setAddingField(null);
  }, [value, onChange, newFieldName, newFieldType]);

  const restoreRemovedFields = useMemo(() => {
    const currentKeys = new Set(value.rows.map(r => r.field.key));
    return templateFields.filter(f => !currentKeys.has(f.key));
  }, [value.rows, templateFields]);

  const restoreField = useCallback((field: TemplateField) => {
    onChange({
      ...value,
      rows: [...value.rows, { id: genId(), field, mapping: { strategy: 'unmapped' as const } }],
    });
  }, [value, onChange]);

  // ── No template available ──
  if (!template || !actionTemplate) {
    return (
      <div style={{ padding: '32px 0', textAlign: 'center', color: 'var(--ws-text-tertiary, #8b949e)', fontSize: 13 }}>
        <ServiceIcon serviceName={service} size={32} />
        <p style={{ marginTop: 12 }}>
          No mapping template available for <strong>{app.displayName}</strong> — {action.displayName}.
        </p>
        <p style={{ fontSize: 12, marginTop: 4 }}>
          Template support for this service will be added soon.
        </p>
      </div>
    );
  }

  // ── Classify rows ──
  const dataInputRows = value.rows.filter(r => r.field.direction === 'input' || r.field.direction === 'bidirectional');
  const dataOutputRows = value.rows.filter(r => r.field.direction === 'output' || r.field.direction === 'bidirectional');

  // ── Identity anchor detection (reads must map at least one output to the OT PK) ──
  const pkProperty = properties.find(p => p.isPrimaryKey) ?? null;
  const pkColumn   = pkProperty?.columnName ?? null;
  const needsIdentity = actionTemplate.direction === 'read' || actionTemplate.direction === 'readwrite';
  const identityAnchor = findIdentityAnchor(value.rows as any, pkColumn);

  return (
    <div>
      {/* ── Action summary header ── */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px',
        background: 'var(--ws-bg-subtle, #fafbfc)', borderRadius: 8,
        border: '1px solid var(--ws-border, rgba(0,0,0,0.08))', marginBottom: 12 }}>
        <ServiceIcon serviceName={service} size={22} />
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text, #24292f)' }}>
            {app.displayName} — {actionTemplate.displayName}
          </div>
          <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)', marginTop: 1 }}>
            {actionTemplate.description}
          </div>
        </div>
      </div>

      {/* ── Fase 8.5.c — contract mode header (reemplaza el WRITE/READ badge) ── */}
      <ContractModeHeader
        contract={contract}
        serviceDisplayName={app.displayName}
        objectTypeName={value.objectType?.name ?? null}
        onChangeRequest={() => setDrawerOpen(true)}
      />

      {/* ── Object Type selector ── */}
      {/* Fase 8.5.c — en contracts stepped el OT es opcional (solo audit). */}
      <div className={s.sectionLabel}>
        {behavior.requiresOt ? 'Backing Object Type' : 'Audit object type (optional)'}
      </div>
      <ObjectTypeSelector value={selectedOt} onChange={handleOtChange} />

      {/* ════════════════════════════════════════════════════════
          Input mapping (OT → External) — hidden when the action
          semantically does not accept inputs AND has no pre-existing
          input rows (common sense: no blue "Add" button where it
          wouldn't apply).

          Fase 8.5.c — además gateado por el contract:
          inbound (service → OT) nunca tiene input mapping.
          ════════════════════════════════════════════════════════ */}
      {behavior.requiresInputMapping && (allowedDirs.input || dataInputRows.length > 0) && (
      <>
      <div className={s.sectionLabel} style={{ marginTop: 20 }}>
        Input mapping
        <span style={{ fontWeight: 400, color: 'var(--ws-text-tertiary, #8b949e)', marginLeft: 6, fontSize: 11 }}>
          OT properties → {app.displayName} columns
        </span>
      </div>
      {dataInputRows.length > 0 ? (
        <div style={{ border: '1px solid var(--ws-border, rgba(0,0,0,0.08))', borderRadius: 8, overflow: 'hidden' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 36px 1fr 28px', padding: '8px 6px 8px 14px',
            fontSize: 11, fontWeight: 600, color: 'var(--ws-text-tertiary, #8b949e)',
            letterSpacing: '0.05em', borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
            background: 'var(--ws-bg-subtle, #fafbfc)' }}>
            <span>EXTERNAL FIELD</span>
            <span />
            <span>ONTOLOGY SOURCE</span>
            <span />
          </div>
          {dataInputRows.map(row => (
            <MappingRowView
              key={row.id}
              row={row}
              isActive={activeRowId === row.id}
              hasOt={!!value.objectType}
              properties={properties}
              onOpenMenu={(rect) => openMenu(row.id, rect)}
              onRemove={() => removeRow(row.id)}
              onStaticChange={(v) => applyMapping(row.id, { strategy: 'static', value: v })}
            />
          ))}
        </div>
      ) : (
        <div style={{ padding: '16px', border: '1px dashed var(--ws-border, rgba(0,0,0,0.12))',
          borderRadius: 8, textAlign: 'center', fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)' }}>
          Add fields to send data to the external service
        </div>
      )}
      <FieldToolbar
        direction="input"
        canAdd={allowedDirs.input && remainingSlots > 0}
        allowedTypes={allowedTypes}
        addingField={addingField}
        setAddingField={setAddingField}
        newFieldName={newFieldName}
        setNewFieldName={setNewFieldName}
        newFieldType={newFieldType}
        setNewFieldType={setNewFieldType}
        onAdd={addCustomField}
        restoreFields={restoreRemovedFields.filter(f => f.direction === 'input' || f.direction === 'bidirectional')}
        onRestore={restoreField}
      />
      </>
      )}

      {/* ════════════════════════════════════════════════════════
          Output mapping (External → OT) — hidden when the action
          semantically does not produce outputs AND has no pre-existing
          output rows.

          Fase 8.5.c — gateado también por contract:
          outbound (OT → service) y stepped no tienen output mapping.
          ════════════════════════════════════════════════════════ */}
      {behavior.requiresOutputMapping && (allowedDirs.output || dataOutputRows.length > 0) && (
      <>
      <div className={s.sectionLabel} style={{ marginTop: 20 }}>
        Output mapping
        <span style={{ fontWeight: 400, color: 'var(--ws-text-tertiary, #8b949e)', marginLeft: 6, fontSize: 11 }}>
          {app.displayName} response → OT properties
        </span>
      </div>

      {dataOutputRows.length > 0 ? (
        <div style={{ border: '1px solid var(--ws-border, rgba(0,0,0,0.08))', borderRadius: 8, overflow: 'hidden' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 36px 1fr 28px', padding: '8px 6px 8px 14px',
            fontSize: 11, fontWeight: 600, color: 'var(--ws-text-tertiary, #8b949e)',
            letterSpacing: '0.05em', borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
            background: 'var(--ws-bg-subtle, #fafbfc)' }}>
            <span>EXTERNAL FIELD</span>
            <span />
            <span>ONTOLOGY TARGET</span>
            <span />
          </div>
          {dataOutputRows.map(row => (
            <MappingRowView
              key={row.id}
              row={row}
              isActive={activeRowId === row.id}
              hasOt={!!value.objectType}
              properties={properties}
              onOpenMenu={(rect) => openMenu(row.id, rect)}
              onRemove={() => removeRow(row.id)}
              onStaticChange={(v) => applyMapping(row.id, { strategy: 'static', value: v })}
            />
          ))}
        </div>
      ) : (
        <div style={{ padding: '16px', border: '1px dashed var(--ws-border, rgba(0,0,0,0.12))',
          borderRadius: 8, textAlign: 'center', fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)' }}>
          Add fields to capture data from the response
        </div>
      )}
      <FieldToolbar
        direction="output"
        canAdd={allowedDirs.output && remainingSlots > 0}
        allowedTypes={allowedTypes}
        addingField={addingField}
        setAddingField={setAddingField}
        newFieldName={newFieldName}
        setNewFieldName={setNewFieldName}
        newFieldType={newFieldType}
        setNewFieldType={setNewFieldType}
        onAdd={addCustomField}
        restoreFields={restoreRemovedFields.filter(f => f.direction === 'output' || f.direction === 'bidirectional')}
        onRestore={restoreField}
      />
      </>
      )}

      {/* ── Portal: mapping dropdown ── */}
      {activeRowId && menuStrategy && menuPos && typeof document !== 'undefined' && (() => {
        const activeRow = value.rows.find(r => r.id === activeRowId);
        if (!activeRow) return null;
        const { field: activeField, mapping: activeMapping } = activeRow;

        return createPortal(
          <>
            <div style={{ position: 'fixed', inset: 0, zIndex: 9999 }} onClick={closeMenu} />
            <div
              ref={menuRef}
              style={{ position: 'fixed', top: menuPos.top, left: menuPos.left, zIndex: 10000,
                display: 'flex', background: 'var(--ws-bg-elevated, #fff)',
                border: '1px solid var(--ws-border, rgba(0,0,0,0.12))', borderRadius: 8,
                boxShadow: '0 10px 32px rgba(0,0,0,0.15)', overflow: 'hidden', width: 440 }}
            >
              {/* Left: strategy options */}
              <div style={{ width: 180, flexShrink: 0, padding: '4px 0',
                borderRight: '1px solid var(--ws-border, rgba(0,0,0,0.06))' }}>
                <div style={{ padding: '8px 12px 6px', fontSize: 10, fontWeight: 700,
                  color: 'var(--ws-text-tertiary, #8b949e)', letterSpacing: '0.06em' }}>
                  MAPPING TYPE
                </div>
                {STRATEGY_OPTIONS.filter(opt => {
                  // Static value only makes sense for inputs — outputs would
                  // mean "ignore the service response and overwrite with a
                  // fixed string", which is semantically wrong.
                  const isOutputRow = activeField.direction === 'output' || activeField.direction === 'bidirectional';
                  if (opt.value === 'static' && isOutputRow) return false;
                  return true;
                }).map(opt => {
                  const active = menuStrategy === opt.value;
                  return (
                    <div key={opt.value}
                      onClick={() => setMenuStrategy(opt.value)}
                      style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px',
                        cursor: 'pointer', fontSize: 13, fontWeight: active ? 600 : 400,
                        color: active ? '#2d72d2' : 'var(--ws-text, #24292f)',
                        borderLeft: `2px solid ${active ? '#2d72d2' : 'transparent'}`,
                        background: active ? 'rgba(45,114,210,0.06)' : 'transparent',
                        transition: 'background 0.08s' }}
                    >
                      <span style={{ flex: 1 }}>{opt.label}</span>
                      {opt.hasSubmenu && (
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <polyline points="9 18 15 12 9 6" />
                        </svg>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Right: submenu */}
              <div style={{ flex: 1, maxHeight: 280, overflowY: 'auto', padding: '4px 0' }}>
                {menuStrategy === 'direct' && (
                  <>
                    <div style={{ padding: '8px 12px 6px', fontSize: 10, fontWeight: 700,
                      color: 'var(--ws-text-tertiary, #8b949e)', letterSpacing: '0.06em' }}>
                      OT PROPERTIES
                    </div>
                    {propsLoading ? (
                      <div style={{ padding: '16px 12px', fontSize: 12, color: 'var(--ws-text-tertiary)' }}>Loading…</div>
                    ) : properties.length === 0 ? (
                      <div style={{ padding: '16px 12px', fontSize: 12, color: 'var(--ws-text-tertiary)' }}>No properties found</div>
                    ) : properties.map(prop => {
                      // Type compatibility is the only hard gate per-row.
                      // Identity (exactly one output → PK) is enforced
                      // globally via the Next-button block + the IDENTITY
                      // badge on the PK property.
                      const compat = isTypeCompatible(activeField, prop.dataType);
                      const selected = activeMapping.strategy === 'direct' && activeMapping.propertyColumn === prop.columnName;

                      const disabledReason = !compat
                        ? `Type mismatch — this field is "${activeField.type}" but the property is "${prop.dataType}"`
                        : null;
                      return (
                        <div key={prop.columnName}
                          onClick={() => {
                            if (!compat) return;
                            applyMapping(activeRowId, { strategy: 'direct', propertyColumn: prop.columnName, propertyDisplayName: prop.displayName });
                            closeMenu();
                          }}
                          onMouseEnter={disabledReason ? (e) => {
                            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                            setDisabledTip({ top: r.top + r.height / 2, left: r.left - 10, message: disabledReason });
                          } : undefined}
                          onMouseLeave={disabledReason ? () => setDisabledTip(null) : undefined}
                          style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 12px',
                            cursor: compat ? 'pointer' : 'not-allowed', fontSize: 13,
                            color: selected ? '#2d72d2' : compat ? 'var(--ws-text, #24292f)' : 'var(--ws-text-quaternary, #b0b8c4)',
                            fontWeight: selected ? 600 : 400,
                            background: selected ? 'rgba(45,114,210,0.06)' : 'transparent',
                            opacity: compat ? 1 : 0.5,
                            transition: 'background 0.08s' }}
                        >
                          <span style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
                            {propIcon(prop.isPrimaryKey, prop.isTitle, prop.dataType, 14)}
                          </span>
                          <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {prop.displayName}
                          </span>
                          {/* IDENTITY badge: highlight the PK when this dropdown opens for an output row */}
                          {prop.isPrimaryKey && (activeField.direction === 'output' || activeField.direction === 'bidirectional') && (
                            <span title="Required somewhere for identity upsert"
                              style={{ fontSize: 9, fontWeight: 700, padding: '1px 5px', borderRadius: 3,
                                background: 'rgba(212,160,23,0.15)', color: '#8B6914', letterSpacing: '0.04em',
                                lineHeight: '14px', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                              <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                                <path d="M21 10H3M21 14H3M12 3v18" transform="rotate(45 12 12)" />
                              </svg>
                              IDENTITY
                            </span>
                          )}
                          {propRoleBadge(prop.isPrimaryKey, prop.isTitle)}
                          <span style={{ fontSize: 10, color: 'var(--ws-text-quaternary, #b0b8c4)', flexShrink: 0 }}>
                            {prop.dataType}
                          </span>
                          {selected && (
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="2.5" strokeLinecap="round">
                              <polyline points="20 6 9 17 4 12" />
                            </svg>
                          )}
                        </div>
                      );
                    })}
                  </>
                )}

                {menuStrategy === 'static' && activeField.direction !== 'output' && activeField.direction !== 'bidirectional' && (
                  <>
                    <div style={{ padding: '8px 12px 6px', fontSize: 10, fontWeight: 700,
                      color: 'var(--ws-text-tertiary, #8b949e)', letterSpacing: '0.06em' }}>
                      STATIC VALUE
                    </div>
                    <div style={{ padding: '4px 12px' }}>
                      <input
                        type="text"
                        autoFocus
                        className={s.formInput}
                        style={{ width: '100%' }}
                        placeholder={activeField.placeholder || `Enter a ${activeField.type} value…`}
                        defaultValue={activeMapping.strategy === 'static' ? activeMapping.value : ''}
                        onChange={e => applyMapping(activeRowId, { strategy: 'static', value: e.target.value })}
                      />
                    </div>
                  </>
                )}

                {menuStrategy === 'computed' && (
                  <>
                    <div style={{ padding: '8px 12px 6px', fontSize: 10, fontWeight: 700,
                      color: 'var(--ws-text-tertiary, #8b949e)', letterSpacing: '0.06em' }}>
                      COMPUTED EXPRESSION (JSONata)
                    </div>
                    <div style={{ padding: '4px 12px 10px', width: 460 }}>
                      <ExpressionEditor
                        value={activeMapping.strategy === 'computed' ? (activeMapping as any).expression ?? '' : ''}
                        onChange={(expr) => applyMapping(activeRowId, { strategy: 'computed', expression: expr } as any)}
                        scope={activeField.direction === 'output' ? 'output' : 'input'}
                        targetType={mapFieldTypeToInferred(activeField.type)}
                        mappingSource={behavior.mappingSource}
                        height={110}
                        placeholder={
                          activeField.direction === 'output'
                            ? 'e.g. $uppercase(item.name)'
                            : behavior.mappingSource === 'stepped'
                              ? 'e.g. $step.node1.output.packageName'
                              : 'e.g. $sum(upstream.items.price)'
                        }
                      />
                    </div>
                  </>
                )}
              </div>
            </div>
          </>,
          document.body,
        );
      })()}

      {/* ── Portal: disabled-property tooltip ── */}
      {disabledTip && typeof document !== 'undefined' && createPortal(
        <div style={{
          position: 'fixed',
          top: disabledTip.top,
          left: disabledTip.left,
          transform: 'translate(-100%, -50%)',
          maxWidth: 280,
          padding: '7px 12px',
          borderRadius: 6,
          background: '#1b1f23',
          color: '#e6edf3',
          fontSize: 11.5,
          fontWeight: 500,
          lineHeight: 1.5,
          pointerEvents: 'none',
          zIndex: 10002,
          boxShadow: '0 4px 16px rgba(0,0,0,0.3)',
          whiteSpace: 'normal',
        }}>
          {disabledTip.message}
          <span style={{
            position: 'absolute',
            top: '50%',
            right: -5,
            transform: 'translateY(-50%)',
            width: 0, height: 0,
            borderTop: '5px solid transparent',
            borderBottom: '5px solid transparent',
            borderLeft: '5px solid #1b1f23',
          }} />
        </div>,
        document.body,
      )}

      {/* ── Fase 8.5.c — Contract mode override drawer ── */}
      {drawerOpen && (
        <ContractModeDrawer
          current={contract}
          onApply={applyContract}
          onClose={() => setDrawerOpen(false)}
        />
      )}
    </div>
  );
}

// ============================================================================
// DATA MAPPING BUTTON — opens the two-panel dropdown
// ============================================================================

function DataMappingButton({ row, isActive, hasOt, properties, onOpenMenu }: {
  row: ConnectorMappingRow;
  isActive: boolean;
  hasOt: boolean;
  properties: ObjectTypeProperty[];
  onOpenMenu: (rect: DOMRect) => void;
}) {
  const { mapping } = row;
  const isMapped = mapping.strategy !== 'unmapped';
  const label = getMappingLabel(mapping);
  const btnRef = useRef<HTMLButtonElement>(null);

  const handleClick = () => {
    if (!hasOt || !btnRef.current) return;
    onOpenMenu(btnRef.current.getBoundingClientRect());
  };

  const icon = useMemo(() => {
    if (mapping.strategy === 'direct') {
      const prop = properties.find(p => p.columnName === mapping.propertyColumn);
      if (prop) return propIcon(prop.isPrimaryKey, prop.isTitle, prop.dataType, 14);
      return renderIconByName('link', 12, 'var(--ws-text-secondary)');
    }
    if (mapping.strategy === 'static') return renderIconByName('citation', 12, 'var(--ws-text-secondary)');
    return null;
  }, [mapping, properties]);

  return (
    <button
      ref={btnRef}
      type="button"
      onClick={handleClick}
      style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 6,
        padding: '7px 10px', border: `1px solid ${isActive ? '#2d72d2' : 'var(--ws-border, rgba(0,0,0,0.12))'}`,
        borderRadius: 6, background: isActive ? 'var(--ws-bg-elevated, #fff)' : 'var(--ws-bg-subtle, #fafbfc)',
        cursor: hasOt ? 'pointer' : 'default', fontFamily: 'inherit', fontSize: 13, textAlign: 'left',
        color: isMapped ? 'var(--ws-text, #24292f)' : 'var(--ws-text-tertiary, #8b949e)',
        transition: 'border-color 0.12s', opacity: hasOt ? 1 : 0.5 }}
    >
      {isMapped && icon && <span style={{ display: 'flex', flexShrink: 0 }}>{icon}</span>}
      <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        fontWeight: isMapped ? 500 : 400 }}>
        {hasOt ? label : 'Select an Object Type first'}
      </span>
      {hasOt && (
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <polyline points="6 9 12 15 18 9" />
        </svg>
      )}
    </button>
  );
}

// ============================================================================
// MAPPING ROW — data field with direction badge, arrow, mapping button
// ============================================================================

function MappingRowView({ row, isActive, hasOt, properties, onOpenMenu, onRemove }: {
  row: ConnectorMappingRow;
  isActive: boolean;
  hasOt: boolean;
  properties: ObjectTypeProperty[];
  onOpenMenu: (rect: DOMRect) => void;
  onRemove: () => void;
  onStaticChange?: (value: string) => void;
}) {
  const { field } = row;
  const [hovered, setHovered] = useState(false);

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{ display: 'grid', gridTemplateColumns: '1fr 36px 1fr 28px', alignItems: 'center',
        padding: '10px 6px 10px 14px', borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.04))' }}
    >
      {/* Left: field identity */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 5px', borderRadius: 3,
          color: fieldDirectionColor(field.direction),
          background: `${fieldDirectionColor(field.direction)}15`,
          lineHeight: '16px' }}>
          {fieldDirectionLabel(field.direction)}
        </span>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--ws-text, #24292f)',
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {field.displayName}
            {field.required && <span style={{ color: '#cd4246', marginLeft: 2 }}>*</span>}
          </div>
          <div style={{ fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)', marginTop: 1 }}>
            {field.type}
          </div>
        </div>
      </div>

      {/* Center: directional arrow */}
      <div style={{ display: 'flex', justifyContent: 'center', color: 'var(--ws-text-quaternary, #b0b8c4)' }}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          {field.direction === 'output'
            ? <><line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" /></>
            : <><line x1="19" y1="12" x2="5" y2="12" /><polyline points="12 5 5 12 12 19" /></>}
        </svg>
      </div>

      {/* Right: mapping button */}
      <DataMappingButton row={row} isActive={isActive} hasOt={hasOt} properties={properties} onOpenMenu={onOpenMenu} />

      {/* Remove */}
      <button
        type="button"
        onClick={onRemove}
        style={{ display: 'flex', alignItems: 'center', justifyContent: 'center',
          width: 24, height: 24, border: 'none', background: 'transparent',
          color: 'var(--ws-text-tertiary, #8b949e)', cursor: 'pointer', borderRadius: 4,
          opacity: hovered ? 1 : 0, transition: 'opacity 0.12s, color 0.12s, background 0.12s' }}
        onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = 'var(--ws-bg-hover, rgba(0,0,0,0.04))'; (e.currentTarget as HTMLElement).style.color = '#cd4246'; }}
        onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = 'transparent'; (e.currentTarget as HTMLElement).style.color = 'var(--ws-text-tertiary, #8b949e)'; }}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      </button>
    </div>
  );
}

// ============================================================================
// FIELD TOOLBAR — add custom field / restore removed template fields
// ============================================================================

const FIELD_TYPE_OPTIONS: { value: TemplateField['type']; label: string }[] = [
  { value: 'string', label: 'String' },
  { value: 'number', label: 'Number' },
  { value: 'boolean', label: 'Boolean' },
  { value: 'date', label: 'Date' },
  { value: 'datetime', label: 'Date & Time' },
  { value: 'email', label: 'Email' },
  { value: 'url', label: 'URL' },
  { value: 'json', label: 'JSON' },
];

function FieldToolbar({ direction, canAdd, allowedTypes, addingField, setAddingField, newFieldName, setNewFieldName,
  newFieldType, setNewFieldType, onAdd, restoreFields, onRestore,
}: {
  direction: 'input' | 'output';
  canAdd: boolean;
  allowedTypes: ExternalFieldType[];
  addingField: 'input' | 'output' | null;
  setAddingField: (v: 'input' | 'output' | null) => void;
  newFieldName: string;
  setNewFieldName: (v: string) => void;
  newFieldType: TemplateField['type'];
  setNewFieldType: (v: TemplateField['type']) => void;
  onAdd: (direction: 'input' | 'output') => void;
  restoreFields: TemplateField[];
  onRestore: (f: TemplateField) => void;
}) {
  const isAdding = addingField === direction;
  const [showRestore, setShowRestore] = useState(false);

  const filteredTypeOptions = FIELD_TYPE_OPTIONS.filter(
    o => allowedTypes.length === 0 || allowedTypes.includes(o.value as ExternalFieldType),
  );

  return (
    <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {canAdd ? (
          <button
            type="button"
            onClick={() => { setAddingField(isAdding ? null : direction); setShowRestore(false); }}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '5px 10px',
              border: '1px dashed var(--ws-border-strong, rgba(0,0,0,0.2))', borderRadius: 6,
              background: 'transparent', color: '#2d72d2', fontSize: 12, fontWeight: 500,
              fontFamily: 'inherit', cursor: 'pointer', transition: 'background 0.1s, border-color 0.1s' }}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            Add custom column
          </button>
        ) : (
          <span style={{ fontSize: 11, color: 'var(--ws-text-quaternary, #b0b8c4)', fontStyle: 'italic', padding: '5px 0' }}>
            This action has a fixed {direction} schema
          </span>
        )}

        {restoreFields.length > 0 && (
          <button
            type="button"
            onClick={() => { setShowRestore(!showRestore); setAddingField(null); }}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '5px 10px',
              border: '1px solid var(--ws-border, rgba(0,0,0,0.08))', borderRadius: 6,
              background: 'var(--ws-bg-subtle, #fafbfc)', color: 'var(--ws-text-secondary, #57606a)',
              fontSize: 12, fontWeight: 500, fontFamily: 'inherit', cursor: 'pointer',
              transition: 'background 0.1s' }}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <polyline points="1 4 1 10 7 10" /><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
            </svg>
            Restore ({restoreFields.length})
          </button>
        )}
      </div>

      {isAdding && (
        <div style={{
          display: 'flex', flexDirection: 'column', gap: 12,
          padding: 14,
          border: '1px solid var(--ws-border, rgba(0,0,0,0.08))', borderRadius: 10,
          background: 'var(--ws-bg-elevated, #fff)',
          boxShadow: '0 1px 2px rgba(16,24,40,0.04), 0 4px 14px rgba(16,24,40,0.05)',
        }}>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 10 }}>
            <label style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 5 }}>
              <span style={{ fontSize: 10, fontWeight: 600, letterSpacing: 0.5,
                textTransform: 'uppercase', color: 'var(--ws-text-tertiary, #8b949e)' }}>
                Name
              </span>
              <input
                type="text"
                autoFocus
                value={newFieldName}
                onChange={e => setNewFieldName(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') onAdd(direction); if (e.key === 'Escape') setAddingField(null); }}
                placeholder={direction === 'output' ? 'Target column name…' : 'Parameter name…'}
                onFocus={e => (e.currentTarget.style.borderColor = '#2d72d2')}
                onBlur={e => (e.currentTarget.style.borderColor = 'var(--ws-border, rgba(0,0,0,0.12))')}
                style={{ padding: '8px 10px',
                  border: '1px solid var(--ws-border, rgba(0,0,0,0.12))', borderRadius: 6,
                  fontSize: 13, fontFamily: 'inherit',
                  background: 'var(--ws-bg-elevated, #fff)', color: 'var(--ws-text, #24292f)',
                  outline: 'none', transition: 'border-color 0.12s' }}
              />
            </label>

            <label style={{ width: 160, display: 'flex', flexDirection: 'column', gap: 5 }}>
              <span style={{ fontSize: 10, fontWeight: 600, letterSpacing: 0.5,
                textTransform: 'uppercase', color: 'var(--ws-text-tertiary, #8b949e)' }}>
                Type
              </span>
              <select
                value={newFieldType}
                onChange={e => setNewFieldType(e.target.value as TemplateField['type'])}
                style={{ padding: '8px 10px',
                  border: '1px solid var(--ws-border, rgba(0,0,0,0.12))', borderRadius: 6,
                  fontSize: 13, fontFamily: 'inherit',
                  background: 'var(--ws-bg-elevated, #fff)', color: 'var(--ws-text, #24292f)',
                  cursor: 'pointer', outline: 'none' }}
              >
                {filteredTypeOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </label>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" onClick={() => setAddingField(null)}
              style={{ padding: '7px 14px',
                border: '1px solid var(--ws-border, rgba(0,0,0,0.12))', borderRadius: 6,
                background: 'transparent', color: 'var(--ws-text-secondary, #57606a)',
                fontSize: 12, fontWeight: 500, fontFamily: 'inherit', cursor: 'pointer',
                transition: 'background 0.1s' }}
              onMouseEnter={e => (e.currentTarget.style.background = 'var(--ws-bg-hover, rgba(0,0,0,0.04))')}
              onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}>
              Cancel
            </button>
            <button type="button" onClick={() => onAdd(direction)}
              disabled={!newFieldName.trim()}
              style={{ padding: '7px 16px', border: 'none', borderRadius: 6,
                background: newFieldName.trim() ? '#2d72d2' : 'var(--ws-bg-subtle, #f1f3f5)',
                color: newFieldName.trim() ? '#fff' : 'var(--ws-text-quaternary, #b0b8c4)',
                fontSize: 12, fontWeight: 600, fontFamily: 'inherit',
                cursor: newFieldName.trim() ? 'pointer' : 'not-allowed',
                transition: 'background 0.1s, box-shadow 0.1s',
                boxShadow: newFieldName.trim() ? '0 1px 2px rgba(45,114,210,0.25)' : 'none' }}>
              Add column
            </button>
          </div>
        </div>
      )}

      {showRestore && restoreFields.length > 0 && (
        <div style={{ border: '1px solid var(--ws-border, rgba(0,0,0,0.08))', borderRadius: 8,
          overflow: 'hidden', background: 'var(--ws-bg-elevated, #fff)' }}>
          {restoreFields.map(f => (
            <div key={f.key}
              onClick={() => { onRestore(f); setShowRestore(restoreFields.length > 1); }}
              style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px',
                cursor: 'pointer', fontSize: 13, color: 'var(--ws-text, #24292f)',
                borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.04))',
                transition: 'background 0.08s' }}
              onMouseEnter={e => (e.currentTarget.style.background = 'var(--ws-bg-hover, rgba(0,0,0,0.03))')}
              onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="2" strokeLinecap="round">
                <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
              </svg>
              <span style={{ flex: 1 }}>{f.displayName}</span>
              <span style={{ fontSize: 10, color: 'var(--ws-text-quaternary, #b0b8c4)' }}>
                {f.type}{f.required ? ' · required' : ''}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
