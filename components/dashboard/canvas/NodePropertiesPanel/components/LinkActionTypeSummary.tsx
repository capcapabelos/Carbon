// ═══════════════════════════════════════════════════════════════════
// LinkActionTypeSummary.tsx
//
// Dedicated read-only summary for action types of kind='link' rendered
// inside NodePropertiesPanel (and reused later by the detail view).
//
// Reads everything it needs from `metadata.link` — the wizard persists
// the full visual context at save time, so this component never has
// to round-trip to link_types / objects / object_types.
//
// Visual mirrors BackingObjectSection from the wizard so users see the
// same layout when designing the action type and when inspecting it on
// the canvas — the action type is the source of truth, the panel just
// surfaces it.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React from 'react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';

// ============================================================================
// TYPES — narrow shape of the metadata.link blob persisted by the wizard
// ============================================================================

type JoinMethod = 'fk' | 'join_table' | 'backing_object';

interface ObjectSide {
  typeId: string;
  typeName: string;
  typeIcon: string;
  typeColor: string;
  objectId: string;
  objectName: string;
  primaryKey?: string | null;
}

interface BackingMeta {
  objectTypeId: string;
  objectTypeName: string;
  objectTypeIcon: string;
  objectTypeColor: string;
  fkToSourceColumn: string | null;
  fkToTargetColumn: string | null;
  mappedRowCount: number;
}

export interface LinkMetadata {
  linkTypeId: string;
  linkTypeName: string;
  linkTypeRawName?: string;
  joinMethod: JoinMethod;
  cardinality?: string;
  source: ObjectSide;
  target: ObjectSide;
  backing?: BackingMeta;
}

interface BackingRow {
  id: string;
  propertyColumn: string;
  propertyDisplayName: string;
  propertyDataType: string;
  isPrimaryKey?: boolean;
  isTitle?: boolean;
  mapping: any;
}

interface Props {
  link: LinkMetadata;
  operation: string;
  /** Optional — when present, render the backing rows below the card. */
  backingRows?: BackingRow[];
}

// ============================================================================
// VISUAL TOKENS
// ============================================================================

const JOIN_METHOD_LABEL: Record<JoinMethod, string> = {
  fk: 'FK',
  join_table: 'Join',
  backing_object: 'Backed',
};

const JOIN_METHOD_TONE: Record<JoinMethod, { bg: string; fg: string }> = {
  fk:             { bg: 'rgba(45,114,210,0.10)', fg: '#1f6fbf' },
  join_table:     { bg: 'rgba(13,153,108,0.10)', fg: '#0d996c' },
  backing_object: { bg: 'rgba(184,110,0,0.10)',  fg: '#B86E00' },
};

function operationVerb(operation: string): { verb: string; color: string } {
  if (operation === 'add_link' || operation === 'add_interface_link')      return { verb: 'Creates',  color: '#1A7F37' };
  if (operation === 'delete_link' || operation === 'delete_interface_link') return { verb: 'Deletes',  color: '#CF222E' };
  return { verb: 'Operates on', color: '#5c7080' };
}

function cardinalityLabel(c?: string): string {
  switch (c) {
    case 'one_to_one':   return '1 : 1';
    case 'one_to_many':  return '1 : N';
    case 'many_to_one':  return 'N : 1';
    case 'many_to_many': return 'N : N';
    default: return c ?? '';
  }
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function LinkActionTypeSummary({ link, operation, backingRows }: Props) {
  const { source, target, backing } = link;
  const joinTone = JOIN_METHOD_TONE[link.joinMethod];
  const op = operationVerb(operation);
  const isDelete = operation === 'delete_link' || operation === 'delete_interface_link';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 10 }}>
      {/* ─── 1. Identity row: source → target ─── */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          padding: '10px 12px',
          background: 'var(--ws-bg-elevated, #fff)',
          border: '1px solid var(--ws-border, rgba(0,0,0,0.08))',
          borderRadius: 8,
        }}
      >
        <ObjectChip side={source} />

        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, padding: '0 6px', flexShrink: 0 }}>
          <span style={{ fontSize: 11, fontWeight: 600, color: op.color, letterSpacing: 0.4, textTransform: 'uppercase' }}>
            {op.verb}
          </span>
          <svg width="38" height="10" viewBox="0 0 38 10" fill="none" stroke={op.color} strokeWidth="1.5" strokeLinecap="round">
            <path d="M2 5 H32 M27 1 L32 5 L27 9" />
          </svg>
          {link.cardinality && (
            <span style={{ fontSize: 9.5, color: 'var(--ws-text-tertiary, #8b949e)', fontFamily: 'var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)' }}>
              {cardinalityLabel(link.cardinality)}
            </span>
          )}
        </div>

        <ObjectChip side={target} />
      </div>

      {/* ─── 2. Link type meta row ─── */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '8px 12px',
          background: 'var(--ws-bg-subtle, rgba(0,0,0,0.02))',
          border: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
          borderRadius: 6,
          fontSize: 11.5,
        }}
      >
        <span style={{ color: 'var(--ws-text-tertiary, #8b949e)', textTransform: 'uppercase', letterSpacing: 0.3, fontWeight: 600, fontSize: 10 }}>
          via
        </span>
        <span style={{ fontWeight: 600, color: 'var(--ws-text, #24292f)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {link.linkTypeName}
        </span>
        <span
          style={{
            padding: '1px 7px',
            borderRadius: 4,
            background: joinTone.bg,
            color: joinTone.fg,
            fontSize: 10,
            fontWeight: 600,
            letterSpacing: 0.3,
            textTransform: 'uppercase',
            lineHeight: 1.5,
            flexShrink: 0,
          }}
        >
          {JOIN_METHOD_LABEL[link.joinMethod]}
        </span>
      </div>

      {/* ─── 3. Backing card (only when join_method = backing_object) ─── */}
      {backing && (
        <div
          style={{
            padding: '12px 14px',
            border: '1px solid var(--ws-border, rgba(0,0,0,0.08))',
            borderLeft: `3px solid ${backing.objectTypeColor}`,
            borderRadius: 8,
            background: 'var(--ws-bg-elevated, #fff)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <span style={{ display: 'inline-flex' }}>
              {renderIconByName(backing.objectTypeIcon, 16, backing.objectTypeColor)}
            </span>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 1, flex: 1, minWidth: 0 }}>
              <span style={{ fontSize: 10, fontWeight: 600, letterSpacing: 0.4, textTransform: 'uppercase', color: 'var(--ws-text-tertiary, #8b949e)' }}>
                Backing object
              </span>
              <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ws-text, #24292f)' }}>
                {backing.objectTypeName || 'Unnamed'}
              </span>
            </div>
            <span style={{
              padding: '1px 7px',
              borderRadius: 4,
              background: 'var(--ws-bg-subtle, rgba(0,0,0,0.04))',
              color: 'var(--ws-text-secondary, #57606a)',
              fontSize: 10,
              fontWeight: 600,
              letterSpacing: 0.3,
              flexShrink: 0,
            }}>
              {isDelete
                ? 'auto-resolved'
                : `${backing.mappedRowCount} mapped`}
            </span>
          </div>

          {(backing.fkToSourceColumn || backing.fkToTargetColumn) && (
            <div style={{
              display: 'flex',
              gap: 14,
              fontSize: 10.5,
              color: 'var(--ws-text-tertiary, #8b949e)',
              fontFamily: 'var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)',
            }}>
              {backing.fkToSourceColumn && (
                <span><span style={{ opacity: 0.65 }}>fk → source:</span> {backing.fkToSourceColumn}</span>
              )}
              {backing.fkToTargetColumn && (
                <span><span style={{ opacity: 0.65 }}>fk → target:</span> {backing.fkToTargetColumn}</span>
              )}
            </div>
          )}

          {/* Mapped property rows pretty-printed (add_link only). */}
          {!isDelete && backingRows && backingRows.length > 0 && (
            <div style={{
              marginTop: 4,
              paddingTop: 8,
              borderTop: '1px dashed var(--ws-border, rgba(0,0,0,0.08))',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}>
              {backingRows.map(row => (
                <BackingRowLine key={row.id} row={row} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// SUB-COMPONENTS
// ============================================================================

function ObjectChip({ side }: { side: ObjectSide }) {
  return (
    <div style={{
      flex: 1,
      minWidth: 0,
      display: 'flex',
      flexDirection: 'column',
      gap: 4,
      padding: '6px 8px',
      borderRadius: 6,
      background: 'var(--ws-bg-subtle, rgba(0,0,0,0.025))',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
        <span style={{ display: 'inline-flex', flexShrink: 0 }}>
          {renderIconByName(side.typeIcon, 14, side.typeColor)}
        </span>
        <span style={{
          fontSize: 11,
          fontWeight: 600,
          letterSpacing: 0.3,
          textTransform: 'uppercase',
          color: side.typeColor,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}>
          {side.typeName}
        </span>
      </div>
      <div style={{
        fontSize: 12.5,
        fontWeight: 500,
        color: 'var(--ws-text, #24292f)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      }}>
        {side.objectName}
      </div>
      {side.primaryKey && side.primaryKey !== side.objectName && (
        <div style={{
          fontSize: 10,
          color: 'var(--ws-text-tertiary, #8b949e)',
          fontFamily: 'var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}>
          {side.primaryKey}
        </div>
      )}
    </div>
  );
}

function BackingRowLine({ row }: { row: BackingRow }) {
  const m = row.mapping;
  let valueLabel = '—';
  let valueColor = 'var(--ws-text-secondary, #57606a)';
  let valueStyle: React.CSSProperties = {};

  switch (m?.kind) {
    case 'parameter':
      valueLabel = m.parameterName || row.propertyDisplayName;
      valueColor = '#1f6fbf';
      break;
    case 'static':
      valueLabel = `"${m.staticValue ?? ''}"`;
      valueStyle = { fontFamily: 'var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)' };
      break;
    case 'unique_id':
      valueLabel = `Unique Identifier ${m.uniqueIdNumber ?? ''}`.trim();
      valueColor = '#9A6700';
      break;
    case 'current_user':
      valueLabel = 'Current User';
      valueColor = '#0550AE';
      break;
    case 'property_ref':
      valueLabel = m.refPropertyColumn || 'Property';
      break;
    default:
      valueLabel = '—';
  }

  return (
    <div style={{
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      fontSize: 11.5,
    }}>
      <span style={{
        flex: '0 0 35%',
        minWidth: 0,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        color: 'var(--ws-text, #24292f)',
        fontWeight: 500,
      }}>
        {row.propertyDisplayName}
      </span>
      <span style={{ color: 'var(--ws-text-tertiary, #8b949e)', fontSize: 11, flexShrink: 0 }}>→</span>
      <span style={{
        flex: 1,
        minWidth: 0,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        color: valueColor,
        ...valueStyle,
      }}>
        {valueLabel}
      </span>
    </div>
  );
}
