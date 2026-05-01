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
import { ChevronUp } from 'lucide-react';
import { renderIconByName, renderDataTypeIcon } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { PkBadge, TitleBadge, RoleTooltip, formatTypeLabel } from '@/components/workspace/tabs/modelmanager/objecttype/PropertyRoleBadges';
import LinkActionTypeSummary, { type LinkMetadata } from './LinkActionTypeSummary';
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
  /** Fase 8.5/8.7 — declarative contract. Optional for back-compat
   *  with banners hydrated before the contract column existed. */
  contract?: 'reciprocal' | 'inbound' | 'outbound' | 'stepped' | 'governed';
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
// COMPONENT
// ============================================================================

export default function ActionTypePanel({ record, darkMode }: Props) {
  const cfg = record.config ?? {};
  const isConnector = record.kind === 'connector';
  const isLink      = record.kind === 'link';
  const connectorMeta = record.metadata?.connector;
  // Hydrated by configToBody at save time; carries the full link
  // visual context (link type, source/target sides, backing).
  const linkMeta: LinkMetadata | null = isLink ? (record.metadata?.link ?? null) : null;
  // Backing rows live inside `config.backing.rows` — only for add_link
  // (delete_link persists an empty array).
  const linkBackingRows: any[] = isLink && Array.isArray(cfg.backing?.rows) ? cfg.backing.rows : [];
  // Fase 8.7 — governed connectors no tienen mapping ontológico ni
  // OT target. El banner colapsa Target OT + mapping rows y muestra
  // un chip de gobernabilidad en su lugar.
  const isGoverned = record.contract === 'governed';
  const [collapsed, setCollapsed] = useState(false);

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

  // ── Partition mapping rows by direction ──
  const rows: any[] = cfg.mapping?.rows ?? cfg.rows ?? [];
  const inputRows = rows.filter(r => r?.field?.direction === 'input' || r?.field?.direction === 'bidirectional');
  const outputRows = rows.filter(r => r?.field?.direction === 'output' || r?.field?.direction === 'bidirectional');

  return (
    <div className={`${styles.root} ${darkMode ? styles.dark : ''}`}>
      <div className={`${styles.collapsible} ${collapsed ? styles.collapsed : ''}`}>
        <div className={styles.collapsibleInner}>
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
            {!isGoverned && !isLink && record.target_object_type && (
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

            {isLink && linkMeta ? (
              <LinkActionTypeSummary
                link={linkMeta}
                operation={record.operation}
                backingRows={linkBackingRows}
              />
            ) : isLink ? (
              // Defensive fallback for action types saved BEFORE metadata.link
              // enrichment landed — surfaces a quiet hint instead of going blank.
              <div
                style={{
                  marginTop: 8,
                  padding: '8px 10px',
                  borderRadius: 6,
                  background: 'rgba(184,110,0,0.06)',
                  border: '1px solid rgba(184,110,0,0.18)',
                  fontSize: 11,
                  color: '#8a5800',
                  lineHeight: 1.4,
                }}
              >
                Link metadata missing on this action type — re-save it from the
                wizard to populate the canvas summary.
              </div>
            ) : isGoverned ? (
              <div
                style={{
                  marginTop:    8,
                  padding:      '8px 10px',
                  borderRadius: 6,
                  background:   'rgba(71,85,105,0.06)',
                  border:       '1px solid rgba(71,85,105,0.18)',
                  display:      'flex',
                  alignItems:   'center',
                  gap:          8,
                  fontSize:     11.5,
                  color:        '#334155',
                  lineHeight:   1.4,
                }}
                title="Governance-only envelope — versioning, audit, RLS, submission gating and chain lineage are applied to every invocation."
              >
                <span style={{
                  display:      'inline-block',
                  width:        6,
                  height:       6,
                  borderRadius: '50%',
                  background:   '#475569',
                  flexShrink:   0,
                }} />
                <span><strong>Governed only</strong> — params come from this node; the wrapper adds audit, versioning &amp; policy.</span>
              </div>
            ) : (
              <>
                {inputRows.length > 0 && (
                  <>
                    <div className={styles.subLabel}>Input mapping</div>
                    {inputRows.map((r, i) => (
                      <MappingRow key={r.id ?? `in-${i}`} row={r} propByColumn={propByColumn} />
                    ))}
                  </>
                )}

                {outputRows.length > 0 && (
                  <>
                    <div className={styles.subLabel}>Output mapping</div>
                    {outputRows.map((r, i) => (
                      <MappingRow key={r.id ?? `out-${i}`} row={r} propByColumn={propByColumn} />
                    ))}
                  </>
                )}
              </>
            )}
          </Section>
        </div>
      </div>

      <button
        type="button"
        className={styles.collapseToggle}
        onClick={() => setCollapsed(c => !c)}
        aria-expanded={!collapsed}
        aria-label={collapsed ? 'Expand action details' : 'Collapse action details'}
        title={collapsed ? 'Expand action details' : 'Collapse action details'}
      >
        <ChevronUp size={14} className={collapsed ? styles.chevronRotated : ''} />
      </button>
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

function MappingRow({ row, propByColumn }: {
  row: any;
  propByColumn: Map<string, OtProperty>;
}) {
  const field = row?.field;
  const mapping = row?.mapping;
  if (!field || !mapping) return null;

  const dir = field.direction === 'output' ? 'OUT' : 'IN';
  const dirColor = field.direction === 'output' ? '#238551' : '#2d72d2';

  // ── Resolve the value cell based on mapping strategy ──
  let valueNode: React.ReactNode = null;
  let valueLabel: string;
  let unmapped = false;

  switch (mapping.strategy) {
    case 'unmapped':
      valueLabel = 'Not mapped';
      unmapped = true;
      break;
    case 'direct': {
      const prop = propByColumn.get(mapping.propertyColumn);
      if (prop) {
        if (prop.isPrimaryKey) {
          valueNode = <span className={styles.mapIcon}><PkBadge /></span>;
        } else if (prop.isTitle) {
          valueNode = <span className={styles.mapIcon}><TitleBadge /></span>;
        } else {
          // Base-type icon with tooltip naming the type.
          valueNode = (
            <RoleTooltip label={formatTypeLabel(prop.dataType)}>
              <span className={styles.mapIcon}>
                {renderDataTypeIcon(prop.dataType, 14) || renderIconByName('citation', 14, 'var(--ws-text-tertiary, #8b949e)')}
              </span>
            </RoleTooltip>
          );
        }
      } else {
        // Property not found in current OT schema — fall back to the field's
        // base-type icon so we still show a meaningful, non-hardcoded symbol.
        valueNode = (
          <RoleTooltip label={formatTypeLabel(field.type || 'text')}>
            <span className={styles.mapIcon}>
              {renderDataTypeIcon(field.type || 'text', 14) || renderIconByName('citation', 14, 'var(--ws-text-tertiary, #8b949e)')}
            </span>
          </RoleTooltip>
        );
      }
      valueLabel = mapping.propertyDisplayName || mapping.propertyColumn || '—';
      break;
    }
    case 'static':
      valueNode = <span className={styles.mapIcon}>{renderIconByName('citation', 12, 'var(--ws-text-secondary, #57606a)')}</span>;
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

  // Base-type tooltip on the field's external type — lets the user verify
  // the expected shape of each config key at a glance.
  const fieldTypeNode = (
    <RoleTooltip label={formatTypeLabel(field.type || 'string')}>
      <span className={styles.mapIcon}>
        {renderDataTypeIcon(field.type || 'string', 12) || renderIconByName('citation', 12, 'var(--ws-text-tertiary, #8b949e)')}
      </span>
    </RoleTooltip>
  );

  return (
    <div className={styles.kvRow}>
      <span className={styles.kvKey}>
        <span className={styles.dirBadge} style={{ color: dirColor, background: `${dirColor}15` }}>
          {dir}
        </span>
        {fieldTypeNode}
        <span className={styles.fieldName} title={field.description}>
          {field.displayName}
          {field.required && <span className={styles.required}>*</span>}
        </span>
      </span>
      <span className={styles.kvValue}>
        {valueNode}
        <span className={unmapped ? styles.mapUnmapped : ''}>{valueLabel}</span>
      </span>
    </div>
  );
}
