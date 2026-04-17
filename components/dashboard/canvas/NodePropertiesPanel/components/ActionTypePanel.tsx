// ═══════════════════════════════════════════════════════════════════
// ActionTypePanel.tsx — Summary banner for action type nodes
//
// Renders the two top blocks (identity + action metadata) that sit
// above the raw NodeSettings form.  The raw config form is rendered
// separately by the parent once the underlying service nodeDefinition
// has been resolved (via `sourceNodeName` in the action_type record).
//
// Input / Output mapping rows live inside the Action block — each
// row shows the real OT property icon (PK / Title / data-type) so
// the ontological target is fully traceable at a glance.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useEffect, useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { renderIconByName, renderDataTypeIcon } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import styles from './ActionTypePanel.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface ActionTypeBannerData {
  id: string;
  kind: string;
  operation: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  target_object_type_id: string | null;
  target_object_type?: { id: string; name: string; icon: string; color: string } | null;
  config: Record<string, any>;
  metadata: Record<string, any>;
}

interface Props {
  record: ActionTypeBannerData;
  darkMode?: boolean;
}

interface OtProperty {
  columnName: string;
  displayName: string;
  dataType: string;
  isPrimaryKey: boolean;
  isTitle: boolean;
}

// ============================================================================
// ICON HELPERS (PK / Title / dataType) — reused from mapping UI
// ============================================================================

function propIcon(isPk: boolean, isTitle: boolean, dataType: string, size = 14): React.ReactNode {
  if (isPk) return renderIconByName('key', size, '#d4a017');
  if (isTitle) return renderIconByName('tag', size, '#2d72d2');
  return renderDataTypeIcon(dataType, size) || renderIconByName('citation', size, 'var(--ws-text-tertiary, #8b949e)');
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function ActionTypePanel({ record, darkMode }: Props) {
  const cfg = record.config ?? {};
  const isConnector = record.kind === 'connector';
  const connectorMeta = record.metadata?.connector;

  // ── OT properties (for real property icons on mapping rows) ──
  const [properties, setProperties] = useState<OtProperty[]>([]);
  useEffect(() => {
    if (!record.target_object_type_id) { setProperties([]); return; }
    let cancelled = false;
    fetch(`/api/model?objectTypeId=${record.target_object_type_id}`)
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        if (cancelled || !data) return;
        const pkCol: string | null = data.objectType?.primary_key_column || null;
        const titleCol: string | null = data.objectType?.title_column || null;
        const props: OtProperty[] = (data.properties ?? []).map((p: any) => ({
          columnName: p.column_name,
          displayName: p.display_name || p.column_name,
          dataType: p.data_type ?? 'text',
          isPrimaryKey: pkCol ? p.column_name === pkCol : false,
          isTitle: titleCol ? p.column_name === titleCol : false,
        }));
        setProperties(props);
      })
      .catch(() => { /* silent */ });
    return () => { cancelled = true; };
  }, [record.target_object_type_id]);

  const propByColumn = useMemo(() => {
    const m = new Map<string, OtProperty>();
    for (const p of properties) m.set(p.columnName, p);
    return m;
  }, [properties]);

  // ── Role tooltip (hover on the PK key / Title tag icon) ──
  const [roleTip, setRoleTip] = useState<{ top: number; left: number; label: string } | null>(null);

  // ── Partition mapping rows by direction ──
  const rows: any[] = cfg.mapping?.rows ?? cfg.rows ?? [];
  const inputRows = rows.filter(r => r?.field?.direction === 'input' || r?.field?.direction === 'bidirectional');
  const outputRows = rows.filter(r => r?.field?.direction === 'output' || r?.field?.direction === 'bidirectional');

  return (
    <div className={`${styles.root} ${darkMode ? styles.dark : ''}`}>
      {/* ── Summary banner ── */}
      <div className={styles.summary}>
        <span className={styles.summaryIcon} style={{ color: record.color }}>
          {renderIconByName(record.icon || 'take-action', 20, record.color || 'currentColor')}
        </span>
        <div className={styles.summaryText}>
          <div className={styles.summaryTitle}>{record.name}</div>
          {record.description && <div className={styles.summaryDesc}>{record.description}</div>}
        </div>
        <span className={styles.kindBadge} data-kind={record.kind}>{record.kind.toUpperCase()}</span>
      </div>

      {/* ── Action metadata (Operation / Service / Resource / Target OT / Mapping rows) ── */}
      <Section label="Action">
        <KvRow k="Operation" v={record.operation} />
        {isConnector && connectorMeta && (
          <>
            <KvRow k="Service" v={connectorMeta.appDisplayName || connectorMeta.appName} />
            <KvRow k="Resource" v={cfg.resource} />
          </>
        )}
        {record.target_object_type && (
          <KvRow
            k="Target Object Type"
            v={
              <span className={styles.otChip}>
                {renderIconByName(record.target_object_type.icon, 14, record.target_object_type.color)}
                <span>{record.target_object_type.name}</span>
              </span>
            }
          />
        )}

        {inputRows.length > 0 && (
          <>
            <div className={styles.subLabel}>Input mapping</div>
            {inputRows.map((r, i) => (
              <MappingRow key={r.id ?? `in-${i}`} row={r} propByColumn={propByColumn} setRoleTip={setRoleTip} />
            ))}
          </>
        )}

        {outputRows.length > 0 && (
          <>
            <div className={styles.subLabel}>Output mapping</div>
            {outputRows.map((r, i) => (
              <MappingRow key={r.id ?? `out-${i}`} row={r} propByColumn={propByColumn} setRoleTip={setRoleTip} />
            ))}
          </>
        )}
      </Section>

      {/* ── Portal: role tooltip (PK key / Title tag) ── */}
      {roleTip && typeof document !== 'undefined' && createPortal(
        <div style={{
          position: 'fixed',
          top: roleTip.top,
          left: roleTip.left,
          transform: 'translateY(-50%)',
          padding: '5px 10px',
          borderRadius: 6,
          background: '#1b1f23',
          color: '#e6edf3',
          fontSize: 11.5,
          fontWeight: 500,
          lineHeight: 1.4,
          pointerEvents: 'none',
          zIndex: 10002,
          boxShadow: '0 4px 16px rgba(0,0,0,0.3)',
          whiteSpace: 'nowrap',
        }}>
          {roleTip.label}
          <span style={{
            position: 'absolute',
            top: '50%',
            left: -5,
            transform: 'translateY(-50%)',
            width: 0, height: 0,
            borderTop: '5px solid transparent',
            borderBottom: '5px solid transparent',
            borderRight: '5px solid #1b1f23',
          }} />
        </div>,
        document.body,
      )}
    </div>
  );
}

// ============================================================================
// SUBCOMPONENTS
// ============================================================================

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className={styles.section}>
      <div className={styles.sectionLabel}>{label}</div>
      <div className={styles.sectionBody}>{children}</div>
    </div>
  );
}

function KvRow({ k, v }: { k: string; v: React.ReactNode }) {
  if (v === undefined || v === null || v === '') return null;
  return (
    <div className={styles.kvRow}>
      <span className={styles.kvKey}>{k}</span>
      <span className={styles.kvValue}>{v}</span>
    </div>
  );
}

function MappingRow({ row, propByColumn, setRoleTip }: {
  row: any;
  propByColumn: Map<string, OtProperty>;
  setRoleTip: (v: { top: number; left: number; label: string } | null) => void;
}) {
  const field = row?.field;
  const mapping = row?.mapping;
  if (!field || !mapping) return null;

  const dir = field.direction === 'output' ? 'OUT' : 'IN';
  const dirColor = field.direction === 'output' ? '#238551' : '#2d72d2';

  // ── Resolve the value cell based on mapping strategy ──
  let valueIcon: React.ReactNode = null;
  let valueLabel: string;
  let unmapped = false;
  let roleLabel: string | null = null;

  switch (mapping.strategy) {
    case 'unmapped':
      valueLabel = 'Not mapped';
      unmapped = true;
      break;
    case 'direct': {
      const prop = propByColumn.get(mapping.propertyColumn);
      if (prop) {
        valueIcon = propIcon(prop.isPrimaryKey, prop.isTitle, prop.dataType, 14);
        roleLabel = prop.isPrimaryKey ? 'Primary key' : prop.isTitle ? 'Title' : null;
      } else {
        // Property not found in current OT schema — fall back to the field's
        // base-type icon so we still show a meaningful, non-hardcoded symbol.
        valueIcon = renderDataTypeIcon(field.type || 'text', 14)
          || renderIconByName('citation', 14, 'var(--ws-text-tertiary, #8b949e)');
      }
      valueLabel = mapping.propertyDisplayName || mapping.propertyColumn || '—';
      break;
    }
    case 'static':
      valueIcon = renderIconByName('citation', 12, 'var(--ws-text-secondary, #57606a)');
      valueLabel = `"${mapping.value ?? ''}"`;
      break;
    case 'contextual':
      valueLabel = mapping.source === 'current_user' ? 'Current user'
        : mapping.source === 'current_date' ? 'Current date' : 'Current workspace';
      break;
    case 'transformed':
      valueLabel = `${mapping.propertyDisplayName} → ${mapping.transform}`;
      break;
    case 'computed':
      valueLabel = `ƒ(${mapping.expression})`;
      break;
    default:
      valueLabel = '—';
  }

  return (
    <div className={styles.kvRow}>
      <span className={styles.kvKey}>
        <span className={styles.dirBadge} style={{ color: dirColor, background: `${dirColor}15` }}>
          {dir}
        </span>
        <span className={styles.fieldName} title={field.description}>
          {field.displayName}
          {field.required && <span className={styles.required}>*</span>}
        </span>
      </span>
      <span className={styles.kvValue}>
        {valueIcon && (
          roleLabel ? (
            <span
              className={styles.mapIcon}
              style={{ cursor: 'help' }}
              onMouseEnter={(e) => {
                const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                setRoleTip({ top: r.top + r.height / 2, left: r.right + 8, label: roleLabel! });
              }}
              onMouseLeave={() => setRoleTip(null)}
            >
              {valueIcon}
            </span>
          ) : (
            <span className={styles.mapIcon}>{valueIcon}</span>
          )
        )}
        <span className={unmapped ? styles.mapUnmapped : ''}>{valueLabel}</span>
      </span>
    </div>
  );
}
