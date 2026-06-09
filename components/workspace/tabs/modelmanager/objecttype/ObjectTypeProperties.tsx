// components/workspace/tabs/modelmanager/objecttype/ObjectTypeProperties.tsx
'use client';

import React, { useEffect, useRef, useState, useMemo } from 'react';
import styles from './objecttype.module.css';
import type { ObjectTypeData, PropertyData } from './ObjectTypeView';
import { renderDataTypeIcon, renderIconByName } from './IconColorPicker';
import ColumnMapping from './ColumnMapping';
import PropertySidebar from './PropertySidebar';
import { PkBadge, TitleBadge, RoleTooltip, formatTypeLabel } from './PropertyRoleBadges';
import { ObjectTypeStatusIcon } from './objectTypeStatus';
import DeprecationBadge from './schema-resolution/DeprecationBadge';
import BulkResolutionPanel from './schema-resolution/BulkResolutionPanel';
import type { RebindDatasetMeta } from './schema-resolution/useRebindCandidates';

type SubTab = 'properties' | 'column_mapping';

interface Props {
  properties: PropertyData[];
  objectType?: ObjectTypeData;
  userId?: string;
  onPropertiesChanged?: () => void;
  onSidebarToggle?: (open: boolean) => void;
  /**
   * Summary mode for the Overview panel — hides the Column-mapping sub-tab
   * and the search button. The dedicated Properties tab leaves this off
   * to keep full configuration affordances.
   */
  compact?: boolean;
  /**
   * Click handler for list rows. In compact mode this drives navigation
   * from the Overview to the dedicated Properties tab, carrying the
   * property id so the target view can scroll to / highlight the row.
   */
  onSelectProperty?: (propertyId: string) => void;
  /**
   * When set (non-compact mode), the matching row scrolls into view and
   * flashes once — used after deep-link navigation from the Overview.
   */
  focusedPropertyId?: string | null;
  /**
   * When true, focusing a property also opens its configuration sidebar
   * (used by the deep-link from the global Properties section, which lands
   * the user straight on the property's config panel). The Overview→tab
   * handoff leaves this off so it only scrolls/flashes.
   */
  openSidebarOnFocus?: boolean;
  /**
   * Phase D — datasets backing the OT, threaded down so the bulk
   * resolution panel can compute candidates without an extra fetch.
   * Empty when the parent hasn't loaded the OT yet.
   */
  backingDatasets?: RebindDatasetMeta[];
}

export default function ObjectTypeProperties({
  properties, objectType, userId, onPropertiesChanged, onSidebarToggle,
  compact, onSelectProperty, focusedPropertyId, openSidebarOnFocus, backingDatasets,
}: Props) {
  const [subTab, setSubTab] = useState<SubTab>('properties');
  const rowRefs = useRef<Record<string, HTMLElement | null>>({});
  const [flashId, setFlashId] = useState<string | null>(null);
  // Rich-table → sidebar link. Lives here (not at the parent) so the
  // tab-internal click flow doesn't have to round-trip through
  // ObjectTypeView. The DeprecationPopover routes its "Resolve in
  // sidebar" action through onSelectProperty too — in the
  // properties-tab context we point that prop at this state.
  const [richTableSelectedId, setRichTableSelectedId] = useState<string | null>(null);
  // Notify the parent so its content area can give the sidebar room
  // (otContentSidebarOpen pushes the main column).
  useEffect(() => {
    if (compact) return;
    onSidebarToggle?.(!!richTableSelectedId);
  }, [richTableSelectedId, onSidebarToggle, compact]);

  // Only show column mapping sub-tab if we have objectType + userId (full context)
  // and we're NOT in compact mode (Overview summary).
  const showColumnMapping = !!objectType && !!userId && !compact;

  // When a focus id arrives (deep-link from the Overview summary), scroll
  // the row into view and run a short flash highlight so the user can see
  // which property they landed on. Clearing the local flashId after the
  // animation window lets repeated clicks re-trigger it.
  useEffect(() => {
    if (!focusedPropertyId || compact) return;
    // Deep-link from the global Properties section: open the property's
    // configuration sidebar straight away (and select/highlight its row).
    if (openSidebarOnFocus) setRichTableSelectedId(focusedPropertyId);
    const el = rowRefs.current[focusedPropertyId];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setFlashId(focusedPropertyId);
      const t = setTimeout(() => setFlashId(null), 1500);
      return () => clearTimeout(t);
    }
  }, [focusedPropertyId, compact, openSidebarOnFocus]);

  // Phase D — bulk resolution surface. Only when on the dedicated
  // Properties tab (not the Overview compact summary), and only when
  // at least one property is currently deprecated. The panel itself
  // returns null when rows.length === 0, so this guard is a render
  // optimization, not a correctness gate.
  const showBulkPanel =
    !compact &&
    !!objectType &&
    !!backingDatasets &&
    properties.some((p) => !!p.deprecated_at);

  // Primary key always first, title always second; everything else keeps its
  // original (sort_order) position. Array.sort is stable so ties are preserved.
  const orderedProps = useMemo(() => {
    const rank = (p: PropertyData) => {
      if (objectType?.primary_key_column === p.column_name) return 0;
      if (objectType?.title_column === p.column_name) return 1;
      return 2;
    };
    return [...properties].sort((a, b) => rank(a) - rank(b));
  }, [properties, objectType?.primary_key_column, objectType?.title_column]);

  return (
    <div className={styles.section}>
      {showBulkPanel && objectType && backingDatasets && (
        <BulkResolutionPanel
          objectTypeId={objectType.id}
          properties={properties}
          backingDatasets={backingDatasets}
          onResolved={() => onPropertiesChanged?.()}
        />
      )}
      {/* Header with sub-tabs */}
      <div className={styles.sectionHeader}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 0 }}>
          <button
            onClick={() => setSubTab('properties')}
            style={{
              padding: '6px 14px', fontSize: 13, fontWeight: subTab === 'properties' ? 600 : 400,
              color: subTab === 'properties' ? 'var(--ws-text, #24292f)' : 'var(--ws-text-tertiary, #8b949e)',
              background: 'transparent', border: 'none', cursor: 'pointer', fontFamily: 'inherit',
              borderBottom: subTab === 'properties' ? '2px solid #2d72d2' : '2px solid transparent',
              marginBottom: -1,
            }}
          >
            Properties
            <span className={styles.sectionCount}>{properties.length}</span>
          </button>
          {showColumnMapping && (
            <button
              onClick={() => setSubTab('column_mapping')}
              style={{
                padding: '6px 14px', fontSize: 13, fontWeight: subTab === 'column_mapping' ? 600 : 400,
                color: subTab === 'column_mapping' ? 'var(--ws-text, #24292f)' : 'var(--ws-text-tertiary, #8b949e)',
                background: 'transparent', border: 'none', cursor: 'pointer', fontFamily: 'inherit',
                borderBottom: subTab === 'column_mapping' ? '2px solid #2d72d2' : '2px solid transparent',
                marginBottom: -1,
              }}
            >
              Column mapping
            </button>
          )}
        </div>
        {subTab === 'properties' && !compact && (
          <div className={styles.sectionActions}>
            <button className={styles.sectionBtn}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
            </button>
          </div>
        )}
      </div>

      {/* Properties table */}
      {subTab === 'properties' && (
        <div className={styles.sectionBody}>
          {properties.length === 0 ? (
            <div className={styles.sectionEmpty} style={{ minHeight: 320, gap: 14 }}>
              <div className={styles.sectionEmptyIconOutlined}>
                {renderIconByName('properties', 84, '#8b8b96')}
              </div>
              <div style={{ whiteSpace: 'nowrap' }}>
                No properties defined yet.
              </div>
            </div>
          ) : compact ? (
            /* ── Compact list — Overview summary ── */
            <ul className={styles.scrollList} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {orderedProps.map(p => {
                const isPk    = objectType?.primary_key_column === p.column_name;
                const isTitle = objectType?.title_column === p.column_name;
                const clickable = !!onSelectProperty;
                const isFlashing = flashId === p.id;
                return (
                  <li
                    key={p.id}
                    ref={el => { rowRefs.current[p.id] = el; }}
                    onClick={clickable ? () => onSelectProperty!(p.id) : undefined}
                    onMouseEnter={clickable ? (e) => { e.currentTarget.style.background = 'var(--ws-bg-hover, rgba(0,0,0,0.03))'; } : undefined}
                    onMouseLeave={clickable ? (e) => { e.currentTarget.style.background = ''; } : undefined}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10,
                      padding: '8px 14px',
                      borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.04))',
                      fontSize: 13, color: 'var(--ws-text, #24292f)',
                      cursor: clickable ? 'pointer' : 'default',
                      transition: 'background 0.18s ease',
                      background: isFlashing ? 'rgba(45,114,210,0.12)' : undefined,
                    }}
                  >
                    <RoleTooltip label={formatTypeLabel(p.data_type)}>
                      <span style={{
                        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                        flexShrink: 0, width: 22, height: 22, borderRadius: 4,
                        border: '1px solid var(--ws-border, rgba(0,0,0,0.08))',
                        background: 'var(--ws-bg-subtle, #fafbfc)',
                      }}>
                        {renderDataTypeIcon(p.data_type, 13)}
                      </span>
                    </RoleTooltip>
                    {p.shared_property_id && (
                      <RoleTooltip label="Shared property">
                        <span style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>{renderIconByName('globe-network', 12, '#9179f2')}</span>
                      </RoleTooltip>
                    )}
                    <span style={{
                      flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                      display: 'inline-flex', alignItems: 'center', gap: 6,
                    }}>
                      {p.display_name}
                      <ObjectTypeStatusIcon status={objectType?.status} size={13} />
                    </span>
                    {isPk    && <PkBadge />}
                    {isTitle && <TitleBadge />}
                    {p.deprecated_at && (
                      <DeprecationBadge
                        property={p}
                        variant="compact"
                        onOpenProperty={onSelectProperty}
                      />
                    )}
                    {clickable && (
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-quaternary, #b1bac4)" strokeWidth="2" strokeLinecap="round" style={{ flexShrink: 0 }}>
                        <polyline points="9 18 15 12 9 6" />
                      </svg>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            /* ── Rich table — dedicated Properties tab ── */
            <table className={styles.propTable}>
              <thead>
                <tr>
                  <th>Column</th>
                  <th>Display name</th>
                  <th>Type</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Searchable</th>
                </tr>
              </thead>
              <tbody>
                {orderedProps.map(p => {
                  const isDeprecated = !!p.deprecated_at;
                  const status = p.enabled
                    ? { label: 'Active',   color: '#1a7f37', bg: 'rgba(26,127,55,0.1)' }
                    : { label: 'Disabled', color: '#8a9ba8', bg: 'rgba(139,148,158,0.12)' };
                  const isPk    = objectType?.primary_key_column === p.column_name;
                  const isTitle = objectType?.title_column === p.column_name;
                  const isFlashing = flashId === p.id;
                  const isSelected = richTableSelectedId === p.id;
                  return (
                    <tr
                      key={p.id}
                      ref={el => { rowRefs.current[p.id] = el; }}
                      onClick={() => setRichTableSelectedId(p.id)}
                      onMouseEnter={(e) => {
                        if (!isFlashing && !isSelected) e.currentTarget.style.background = 'var(--ws-bg-hover, rgba(0,0,0,0.025))';
                      }}
                      onMouseLeave={(e) => {
                        if (!isFlashing && !isSelected) e.currentTarget.style.background = '';
                      }}
                      style={{
                        transition: 'background 0.18s ease',
                        cursor: 'pointer',
                        background: isSelected
                          ? 'rgba(45,114,210,0.08)'
                          : isFlashing
                            ? 'rgba(45,114,210,0.12)'
                            : undefined,
                      }}
                    >
                      <td>
                        <span className={styles.propName}>{p.column_name}</span>
                      </td>
                      <td>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          {p.shared_property_id && (
                            <RoleTooltip label="Shared property">
                              <span style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>{renderIconByName('globe-network', 13, '#9179f2')}</span>
                            </RoleTooltip>
                          )}
                          {p.display_name}
                          <ObjectTypeStatusIcon status={objectType?.status} size={13} />
                        </span>
                      </td>
                      <td>
                        <span className={styles.propType}>
                          <RoleTooltip label={formatTypeLabel(p.data_type)}>
                            <span className={styles.propTypeIcon}>
                              {renderDataTypeIcon(p.data_type, 14)}
                            </span>
                          </RoleTooltip>
                          {p.data_type}
                        </span>
                      </td>
                      <td>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          {isPk    && <PkBadge />}
                          {isTitle && <TitleBadge />}
                        </span>
                      </td>
                      <td>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          {isDeprecated ? (
                            <DeprecationBadge
                              property={p}
                              variant="full"
                              onOpenProperty={(propId) => setRichTableSelectedId(propId)}
                            />
                          ) : (
                            <span style={{
                              fontSize: 10, fontWeight: 600, padding: '1px 6px', borderRadius: 3,
                              background: status.bg, color: status.color,
                              textTransform: 'uppercase', letterSpacing: '0.03em',
                            }}>
                              {status.label}
                            </span>
                          )}
                        </span>
                      </td>
                      <td>
                        <span className={styles.propSearchable}>
                          {p.searchable ? (
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#1a7f37" strokeWidth="2" strokeLinecap="round">
                              <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
                            </svg>
                          ) : '—'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Column mapping */}
      {subTab === 'column_mapping' && objectType && userId && (
        <ColumnMapping
          objectType={objectType}
          properties={properties}
          userId={userId}
          onPropertiesChanged={onPropertiesChanged}
          onSidebarToggle={onSidebarToggle}
        />
      )}

      {/* Rich-table → sidebar. ColumnMapping owns its own sidebar
          state for the column_mapping subtab; this one opens from
          rich-table row clicks (or DeprecationPopover "Resolve in
          sidebar" actions) so the resolution flow works without
          forcing the user into the column-mapping subtab. */}
      {subTab === 'properties' && !compact && richTableSelectedId && objectType && userId && (() => {
        const selected = properties.find(p => p.id === richTableSelectedId);
        if (!selected) return null;
        return (
          <PropertySidebar
            property={selected}
            properties={properties}
            objectTypeId={objectType.id}
            userId={userId}
            primaryKeyColumn={objectType.primary_key_column}
            titleColumn={objectType.title_column}
            onClose={() => setRichTableSelectedId(null)}
            onUpdated={() => onPropertiesChanged?.()}
            onDeleted={() => { setRichTableSelectedId(null); onPropertiesChanged?.(); }}
          />
        );
      })()}
    </div>
  );
}

