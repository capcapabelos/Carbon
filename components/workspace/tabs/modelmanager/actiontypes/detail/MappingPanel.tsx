// ═══════════════════════════════════════════════════════════════════
// MappingPanel.tsx
// Read-only rendering of an action type's mapping, for the detail view.
// Dispatches by kind/operation:
//   • object/create                 → property list with identifier labels
//   • object/modify|modify_or_create→ property list with ModifyMapping labels
//   • object/delete                 → notice (no mapping step)
//   • connector                     → service header + backing OT + input/output rows
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useMemo, useState } from 'react';
import s from '../../linktypes/linktypes.module.css';
import { renderIconByName, renderDataTypeIcon } from '../../objecttype/IconColorPicker';
import { getServiceIconUrl } from '@/lib/nodes/service-utils';
import { getActionTemplate, getTemplate, getMappingLabel } from '../templates';
import type { ActionTypeRecord } from '../types';
import type {
  ConnectorMappingRow,
  ActionTemplate,
  FieldDirection,
} from '../templates/types';

interface Props {
  actionType: ActionTypeRecord;
}

// ============================================================================
// ROOT DISPATCHER
// ============================================================================

export default function MappingPanel({ actionType: a }: Props) {
  if (a.kind === 'object' && a.operation === 'delete') return <DeleteNotice name={a.target_object_type?.name ?? null} />;
  if (a.kind === 'object' && a.operation === 'create') return <CreateObjectView actionType={a} />;
  if (a.kind === 'object' && (a.operation === 'modify' || a.operation === 'modify_or_create')) {
    return <ModifyObjectView actionType={a} upsert={a.operation === 'modify_or_create'} />;
  }
  if (a.kind === 'connector') return <ConnectorView actionType={a} />;

  return (
    <div className={s.detailOverview}>
      <div className={s.card}>
        <div className={s.cardBody} style={{ textAlign: 'center', padding: 32 }}>
          <div style={{ color: 'var(--ws-text-tertiary)', fontSize: 13 }}>
            No mapping rendering available for this action variant.
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// DELETE NOTICE
// ============================================================================

function DeleteNotice({ name }: { name: string | null }) {
  return (
    <div className={s.detailOverview}>
      <div className={s.card}>
        <div className={s.cardBody} style={{ textAlign: 'center', padding: 28 }}>
          <div style={{ opacity: 0.3, marginBottom: 10 }}>
            {renderIconByName('trash', 32, 'var(--ws-text-quaternary)')}
          </div>
          <div style={{ fontSize: 14, fontWeight: 500, color: 'var(--ws-text)' }}>
            Delete actions have no mapping step
          </div>
          <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary)', marginTop: 6, lineHeight: 1.5 }}>
            {name
              ? <>Objects of <strong>{name}</strong> are removed by id when this action runs — no field mapping required.</>
              : <>Objects are removed by id when this action runs — no field mapping required.</>}
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// CREATE OBJECT
// ============================================================================

function CreateObjectView({ actionType: a }: { actionType: ActionTypeRecord }) {
  const rows: any[] = Array.isArray(a.config?.rows) ? a.config.rows : [];
  const ot = a.target_object_type ?? null;

  return (
    <div className={s.detailOverview}>
      {ot && (
        <div className={s.card} style={{ marginBottom: 16 }}>
          <div className={s.cardBody}>
            <div className={s.infoRow}>
              <span className={s.infoLabel}>Target</span>
              <span className={s.infoValue} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                {renderIconByName(ot.icon || 'cube', 14, ot.color || '#2d72d2')}
                {ot.name}
              </span>
            </div>
          </div>
        </div>
      )}

      <div className={s.card}>
        <div className={s.cardHeader}>
          Parameters
          <span className={s.cardHeaderCount}>· {rows.length}</span>
        </div>
        {rows.length === 0 ? (
          <EmptyRows label="No parameters were mapped for this action." />
        ) : (
          <PropertyRowTable
            headerLeft="PROPERTY"
            headerRight="MAP TO"
            rows={rows.map(r => ({
              id: r.id,
              left: {
                icon: propertyIcon(r.isPrimaryKey, r.isTitle, r.propertyDataType),
                name: r.propertyDisplayName || r.propertyColumn,
                sub: r.propertyDataType,
                roleBadge: propertyRoleBadge(r.isPrimaryKey, r.isTitle),
              },
              right: r.identifierLabel || '—',
            }))}
          />
        )}
      </div>
    </div>
  );
}

// ============================================================================
// MODIFY / MODIFY-OR-CREATE
// ============================================================================

function ModifyObjectView({ actionType: a, upsert }: { actionType: ActionTypeRecord; upsert: boolean }) {
  const rows: any[] = Array.isArray(a.config?.rows) ? a.config.rows : [];
  const pkMode: string | undefined = a.config?.pkMode;
  const ot = a.target_object_type ?? null;

  return (
    <div className={s.detailOverview}>
      {ot && (
        <div className={s.card} style={{ marginBottom: 16 }}>
          <div className={s.cardBody}>
            <div className={s.infoRow}>
              <span className={s.infoLabel}>Target</span>
              <span className={s.infoValue} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                {renderIconByName(ot.icon || 'cube', 14, ot.color || '#2d72d2')}
                {ot.name}
              </span>
            </div>
            {upsert && (
              <div className={s.infoRow}>
                <span className={s.infoLabel}>Identity mode</span>
                <span className={s.infoValue} style={{ textTransform: 'capitalize' }}>
                  {pkMode === 'user' ? 'User-provided PK' : 'Auto-generated PK'}
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      <div className={s.card}>
        <div className={s.cardHeader}>
          Parameters
          <span className={s.cardHeaderCount}>· {rows.length}</span>
        </div>
        {rows.length === 0 ? (
          <EmptyRows label="No parameters were mapped for this action." />
        ) : (
          <PropertyRowTable
            headerLeft="PROPERTY"
            headerRight="MAP TO"
            rows={rows.map(r => ({
              id: r.id,
              left: {
                icon: propertyIcon(r.isPrimaryKey, r.isTitle, r.propertyDataType),
                name: r.propertyDisplayName || r.propertyColumn,
                sub: r.propertyDataType,
                roleBadge: propertyRoleBadge(r.isPrimaryKey, r.isTitle),
              },
              right: labelForModifyMapping(r.mapping),
            }))}
          />
        )}
      </div>
    </div>
  );
}

// ============================================================================
// CONNECTOR
// ============================================================================

function ConnectorView({ actionType: a }: { actionType: ActionTypeRecord }) {
  const cfg = a.config || {};
  const service: string = cfg.service || '';
  const resource: string = cfg.resource || '';
  const operation: string = cfg.operation || '';
  const rows: ConnectorMappingRow[] = Array.isArray(cfg.mapping?.rows) ? cfg.mapping.rows : [];
  const connectorMeta: any = a.metadata?.connector || {};

  const template = useMemo(() => getTemplate(service), [service]);
  const actionTemplate: ActionTemplate | null = useMemo(
    () => getActionTemplate(service, resource, operation),
    [service, resource, operation],
  );

  const inputRows  = rows.filter(r => r.field?.direction === 'input'  || r.field?.direction === 'bidirectional');
  const outputRows = rows.filter(r => r.field?.direction === 'output' || r.field?.direction === 'bidirectional');

  const ot = a.target_object_type ?? null;

  return (
    <div className={s.detailOverview}>
      {/* Service header */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px',
        background: 'var(--ws-bg-subtle, #fafbfc)', borderRadius: 8,
        border: '1px solid var(--ws-border, rgba(0,0,0,0.08))', marginBottom: 18,
      }}>
        <ServiceIcon serviceName={service} size={24} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text, #24292f)' }}>
            {template?.displayName || connectorMeta.appDisplayName || service || 'Service'}
            {' — '}
            {actionTemplate?.displayName || connectorMeta.actionDisplayName || `${resource}:${operation}`}
          </div>
          <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)', marginTop: 2, lineHeight: 1.4 }}>
            {actionTemplate?.description || `${resource} · ${operation}`}
          </div>
        </div>
        {actionTemplate && (
          <DirectionPill direction={actionTemplate.direction} />
        )}
      </div>

      {/* Backing OT */}
      {ot && (
        <div className={s.card} style={{ marginBottom: 16 }}>
          <div className={s.cardBody}>
            <div className={s.infoRow}>
              <span className={s.infoLabel}>Backing OT</span>
              <span className={s.infoValue} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                {renderIconByName(ot.icon || 'cube', 14, ot.color || '#2d72d2')}
                {ot.name}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Input mapping */}
      {inputRows.length > 0 && (
        <ConnectorRowGroup
          title="Input mapping"
          sub={`Ontology properties → ${template?.displayName || service || 'external'} fields`}
          leftHeader="EXTERNAL FIELD"
          rightHeader="ONTOLOGY SOURCE"
          rows={inputRows}
        />
      )}

      {/* Output mapping */}
      {outputRows.length > 0 && (
        <ConnectorRowGroup
          title="Output mapping"
          sub={`${template?.displayName || service || 'External'} response → ontology properties`}
          leftHeader="EXTERNAL FIELD"
          rightHeader="ONTOLOGY TARGET"
          rows={outputRows}
        />
      )}

      {inputRows.length === 0 && outputRows.length === 0 && (
        <div className={s.card}>
          <EmptyRows label="No fields have been mapped for this connector action." />
        </div>
      )}
    </div>
  );
}

// ============================================================================
// CONNECTOR ROW GROUP
// ============================================================================

function ConnectorRowGroup({
  title, sub, leftHeader, rightHeader, rows,
}: {
  title: string;
  sub: string;
  leftHeader: string;
  rightHeader: string;
  rows: ConnectorMappingRow[];
}) {
  return (
    <div className={s.card} style={{ marginBottom: 16 }}>
      <div className={s.cardHeader}>
        {title}
        <span className={s.cardHeaderCount}>· {rows.length}</span>
        <span style={{
          display: 'block', fontSize: 11, fontWeight: 400,
          color: 'var(--ws-text-tertiary, #8b949e)', marginTop: 2,
        }}>
          {sub}
        </span>
      </div>
      <div style={{ borderTop: '1px solid var(--ws-border, rgba(0,0,0,0.06))' }}>
        <div style={{
          display: 'grid', gridTemplateColumns: '1fr 28px 1fr', padding: '8px 14px',
          fontSize: 10, fontWeight: 700, color: 'var(--ws-text-tertiary, #8b949e)',
          letterSpacing: '0.06em',
          borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
          background: 'var(--ws-bg-subtle, #fafbfc)',
        }}>
          <span>{leftHeader}</span>
          <span />
          <span>{rightHeader}</span>
        </div>
        {rows.map(r => <ConnectorRowView key={r.id} row={r} />)}
      </div>
    </div>
  );
}

function ConnectorRowView({ row }: { row: ConnectorMappingRow }) {
  const field = row.field;
  return (
    <div style={{
      display: 'grid', gridTemplateColumns: '1fr 28px 1fr', alignItems: 'center',
      padding: '10px 14px',
      borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.04))',
    }}>
      {/* Left — external field identity */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
        <DirectionBadge direction={field.direction} />
        <div style={{ minWidth: 0 }}>
          <div style={{
            fontSize: 13, fontWeight: 500, color: 'var(--ws-text, #24292f)',
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          }}>
            {field.displayName}
            {field.required && <span style={{ color: '#cd4246', marginLeft: 2 }}>*</span>}
          </div>
          <div style={{ fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)', marginTop: 1 }}>
            {field.type}
          </div>
        </div>
      </div>

      {/* Arrow */}
      <div style={{ display: 'flex', justifyContent: 'center', color: 'var(--ws-text-quaternary, #b0b8c4)' }}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          {field.direction === 'output'
            ? <><line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" /></>
            : <><line x1="19" y1="12" x2="5" y2="12" /><polyline points="12 5 5 12 12 19" /></>}
        </svg>
      </div>

      {/* Right — mapping label */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 6, minWidth: 0,
        fontSize: 13, fontWeight: 500,
        color: row.mapping.strategy === 'unmapped'
          ? 'var(--ws-text-tertiary, #8b949e)'
          : 'var(--ws-text, #24292f)',
        fontStyle: row.mapping.strategy === 'unmapped' ? 'italic' : 'normal',
      }}>
        <span style={{ display: 'inline-flex', flexShrink: 0 }}>
          {mappingIcon(row.mapping)}
        </span>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {row.mapping.strategy === 'unmapped' ? 'Not mapped' : getMappingLabel(row.mapping)}
        </span>
      </div>
    </div>
  );
}

// ============================================================================
// SHARED PIECES
// ============================================================================

function PropertyRowTable({
  headerLeft, headerRight, rows,
}: {
  headerLeft: string;
  headerRight: string;
  rows: {
    id: string;
    left: { icon: React.ReactNode; name: string; sub: string; roleBadge: React.ReactNode };
    right: string;
  }[];
}) {
  return (
    <div style={{ borderTop: '1px solid var(--ws-border, rgba(0,0,0,0.06))' }}>
      <div style={{
        display: 'grid', gridTemplateColumns: '1fr 28px 1fr', padding: '8px 14px',
        fontSize: 10, fontWeight: 700, color: 'var(--ws-text-tertiary, #8b949e)',
        letterSpacing: '0.06em',
        borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
        background: 'var(--ws-bg-subtle, #fafbfc)',
      }}>
        <span>{headerLeft}</span>
        <span />
        <span>{headerRight}</span>
      </div>
      {rows.map(r => (
        <div key={r.id} style={{
          display: 'grid', gridTemplateColumns: '1fr 28px 1fr', alignItems: 'center',
          padding: '10px 14px',
          borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.04))',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <span style={{ display: 'inline-flex', flexShrink: 0 }}>{r.left.icon}</span>
            <div style={{ minWidth: 0 }}>
              <div style={{
                fontSize: 13, fontWeight: 500, color: 'var(--ws-text, #24292f)',
                display: 'flex', alignItems: 'center', gap: 6,
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              }}>
                {r.left.name}
                {r.left.roleBadge}
              </div>
              <div style={{ fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)', marginTop: 1 }}>
                {r.left.sub}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'center', color: 'var(--ws-text-quaternary, #b0b8c4)' }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="19" y1="12" x2="5" y2="12" /><polyline points="12 5 5 12 12 19" />
            </svg>
          </div>

          <div style={{
            fontSize: 13, fontWeight: 500, color: 'var(--ws-text, #24292f)',
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          }}>
            {r.right}
          </div>
        </div>
      ))}
    </div>
  );
}

function EmptyRows({ label }: { label: string }) {
  return (
    <div style={{
      padding: 20, margin: 16,
      border: '1px dashed var(--ws-border, rgba(0,0,0,0.12))', borderRadius: 8,
      textAlign: 'center', fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)',
    }}>
      {label}
    </div>
  );
}

function DirectionBadge({ direction }: { direction: FieldDirection }) {
  const color =
    direction === 'input' ? '#2d72d2' :
    direction === 'output' ? '#238551' : '#b86e00';
  const label =
    direction === 'input' ? 'INPUT' :
    direction === 'output' ? 'OUTPUT' : 'IN/OUT';
  return (
    <span style={{
      fontSize: 10, fontWeight: 700, padding: '1px 5px', borderRadius: 3,
      color, background: `${color}15`, lineHeight: '16px',
    }}>
      {label}
    </span>
  );
}

function DirectionPill({ direction }: { direction: 'read' | 'write' | 'readwrite' }) {
  const color =
    direction === 'read' ? '#238551' :
    direction === 'write' ? '#2d72d2' : '#b86e00';
  const label =
    direction === 'read' ? 'READ' :
    direction === 'write' ? 'WRITE' : 'READ/WRITE';
  return (
    <span style={{
      fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 4,
      color, background: `${color}15`,
    }}>
      {label}
    </span>
  );
}

function ServiceIcon({ serviceName, size = 18 }: { serviceName: string; size?: number }) {
  const [err, setErr] = useState(false);
  const url = useMemo(() => getServiceIconUrl(serviceName), [serviceName]);
  if (url && !err) {
    return <img src={url} alt={serviceName} width={size} height={size}
      onError={() => setErr(true)} style={{ objectFit: 'contain' }} />;
  }
  return <span style={{
    width: size, height: size, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
    borderRadius: 4, background: 'var(--ws-bg-subtle, #f6f8fa)', fontSize: size * 0.45, fontWeight: 600,
    color: 'var(--ws-text-secondary, #57606a)',
  }}>{serviceName.charAt(0).toUpperCase() || '?'}</span>;
}

// ============================================================================
// ICON + LABEL HELPERS
// ============================================================================

function propertyIcon(isPk: boolean, isTitle: boolean, dataType: string): React.ReactNode {
  if (isPk) {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#b86e00" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4" />
      </svg>
    );
  }
  if (isTitle) {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 7V4h16v3M9 20h6M12 4v16" />
      </svg>
    );
  }
  return renderDataTypeIcon(dataType, 14) || renderIconByName('citation', 14, 'var(--ws-text-tertiary, #8b949e)');
}

function propertyRoleBadge(isPk: boolean, isTitle: boolean): React.ReactNode {
  if (isPk) {
    return <span style={{
      fontSize: 9, fontWeight: 700, padding: '1px 4px', borderRadius: 3,
      background: 'rgba(184,110,0,0.12)', color: '#b86e00', lineHeight: '14px',
    }}>PK</span>;
  }
  if (isTitle) {
    return <span style={{
      fontSize: 9, fontWeight: 700, padding: '1px 4px', borderRadius: 3,
      background: 'rgba(45,114,210,0.1)', color: '#2d72d2', lineHeight: '14px',
    }}>TITLE</span>;
  }
  return null;
}

function labelForModifyMapping(m: any): string {
  if (!m) return '—';
  switch (m.kind) {
    case 'parameter':    return m.parameterName || 'Parameter';
    case 'static':       return m.staticValue ? `"${m.staticValue}"` : 'Static value';
    case 'unique_id':    return `Unique Identifier ${m.uniqueIdNumber ?? ''}`.trim();
    case 'current_user': return 'Current user';
    case 'property_ref': return m.refPropertyColumn || 'Object property';
    default:             return '—';
  }
}

function mappingIcon(m: ConnectorMappingRow['mapping']): React.ReactNode {
  switch (m.strategy) {
    case 'direct':      return renderIconByName('link', 12, 'var(--ws-text-secondary, #57606a)');
    case 'static':      return renderIconByName('citation', 12, 'var(--ws-text-secondary, #57606a)');
    case 'contextual':  return renderIconByName('user', 12, 'var(--ws-text-secondary, #57606a)');
    case 'transformed': return renderIconByName('function', 12, 'var(--ws-text-secondary, #57606a)');
    case 'computed':    return renderIconByName('function', 12, 'var(--ws-text-secondary, #57606a)');
    default:            return null;
  }
}
