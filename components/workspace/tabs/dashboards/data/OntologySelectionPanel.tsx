// components/workspace/tabs/dashboards/data/OntologySelectionPanel.tsx
/**
 * Ontology Selection Panel — Subtask 2
 *
 * A dedicated, search-first UI for browsing and selecting semantic entities
 * (object types) from the ontology model. Completely independent of the raw
 * SQL dataset flow — no database query triggers, no side-effects on concurrent
 * query fields.
 *
 * Design:
 *   - Palantir-style "semantic web search" UX: type, filter by category, browse,
 *     preview fields, then push to workspace.
 *   - Queries directly via `/api/ontology/object-types`
 *   - All selections emit clean structural `AttachedSource` objects through `onConfirm`.
 *   - Reuses the same `dataSource.module.css` tokens for consistent look & feel.
 *
 * Integration:
 *   - Used inside `DashboardBuilder.tsx` (or `DashboardTab.tsx`) to let users
 *     "Add Semantic Entity" independently of "Add SQL Dataset".
 *   - Selected items go through `ontology-adapter.ts` before entering the
 *     unified `datasets[]` state.
 */

'use client';

import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import styles from './dataSource.module.css';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import { adaptObjectTypeToDataset, type OntologyPropertyDescriptor } from '@/lib/dashboards/ontology-adapter';
import type { ObjectTypeDTO } from '@/lib/ontology/types';
import type { AttachedSource } from './DataSourcePanel';

// ============================================================================
// CATEGORY TAXONOMY
// ============================================================================

/**
 * Soft categories for browsing semantic entities. These are inferred from
 * the object type's icon or name — there's no dedicated `category` column
 * in the ontology model. Categories let users filter without knowing the
 * exact type name.
 */
const CATEGORY_RULES: Array<{ id: string; label: string; match: (ot: ObjectTypeDTO) => boolean }> = [
  {
    id: 'people',
    label: 'People & Roles',
    match: (ot) => {
      const n = ot.name.toLowerCase();
      const i = (ot.icon || '').toLowerCase();
      return /(person|people|user|member|employee|customer|contact|agent|staff|patient|student)/.test(n) ||
             /(person|face|user)/.test(i);
    },
  },
  {
    id: 'organization',
    label: 'Organizations',
    match: (ot) => {
      const n = ot.name.toLowerCase();
      const i = (ot.icon || '').toLowerCase();
      return /(company|org|team|department|group|partner|vendor|supplier|client|account)/.test(n) ||
             /(building|office|group)/.test(i);
    },
  },
  {
    id: 'product',
    label: 'Products & Inventory',
    match: (ot) => {
      const n = ot.name.toLowerCase();
      return /(product|item|sku|inventory|stock|asset|device|hardware|equipment|material|part)/.test(n) ||
             /(product|box|package|tool)/.test((ot.icon || '').toLowerCase());
    },
  },
  {
    id: 'finance',
    label: 'Finance & Metrics',
    match: (ot) => {
      const n = ot.name.toLowerCase();
      return /(order|invoice|payment|transaction|budget|cost|revenue|pricing|expense|ledger|claim)/.test(n) ||
             /(dollar|chart|calculator|cash)/.test((ot.icon || '').toLowerCase());
    },
  },
  {
    id: 'location',
    label: 'Locations & Geography',
    match: (ot) => {
      const n = ot.name.toLowerCase();
      const i = (ot.icon || '').toLowerCase();
      return /(location|place|site|address|region|city|country|zone|area|store|branch|warehouse|facility)/.test(n) ||
             /(map|pin|location|globe)/.test(i);
    },
  },
  {
    id: 'event',
    label: 'Events & Activities',
    match: (ot) => {
      const n = ot.name.toLowerCase();
      return /(event|incident|ticket|case|order|campaign|session|visit|log|record)/.test(n) ||
             /(calendar|clock|activity)/.test((ot.icon || '').toLowerCase());
    },
  },
  {
    id: 'other',
    label: 'Other',
    match: () => true, // catch-all at the end
  },
];

// ============================================================================
// PROPS
// ============================================================================

interface Props {
  workspaceId: string;
  /** Already-attached source IDs — greyed out and non-togglable. */
  attachedSourceIds: string[];
  /** Callback when user confirms selection. Emits array of parsed AttachedSource. */
  onConfirm: (sources: AttachedSource[]) => void;
  /** Navigate back or close without changes. */
  onCancel: () => void;
}

// ============================================================================
// SHARED COMPONENTS
// ============================================================================

function CheckIcon({ checked, disabled }: { checked: boolean; disabled?: boolean }) {
  return checked ? (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
      <rect x="1" y="1" width="14" height="14" rx="3" fill="#2d72d2" />
      <path d="M4.5 8l2.5 2.5L11.5 5.5" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ) : (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke={disabled ? 'var(--ws-text-quaternary)' : 'var(--ws-border)'} strokeWidth="1.3">
      <rect x="1" y="1" width="14" height="14" rx="3" />
    </svg>
  );
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function OntologySelectionPanel({
  workspaceId,
  attachedSourceIds,
  onConfirm,
  onCancel,
}: Props) {
  const abortRef = useRef<AbortController | null>(null);
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── State ──
  const [objectTypes, setObjectTypes] = useState<ObjectTypeDTO[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const [stagedIds, setStagedIds] = useState<Set<string>>(new Set());
  const [previewOt, setPreviewOt] = useState<ObjectTypeDTO | null>(null);
  const [previewFields, setPreviewFields] = useState<Array<{ column_name: string; display_name: string | null; data_type: string; role: string | null }>>([]);
  const [previewLoading, setPreviewLoading] = useState(false);

  // ── Fetch all object types from the clean semantic API endpoint ──
  const fetchObjectTypes = useCallback(async () => {
    try {
      // Abort any in-flight request
      if (abortRef.current) abortRef.current.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      
      setIsLoading(true);
      setError(null);

      const res = await fetch(`/api/ontology/object-types?workspaceId=${encodeURIComponent(workspaceId)}`, {
        signal: controller.signal,
      });
      
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`);
      
      const body: { objectTypes: ObjectTypeDTO[]; hasMore: boolean } = await res.json();
      setObjectTypes(body.objectTypes);
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      console.error('[OntologySelectionPanel] fetch failed:', err);
      setError(err?.message || 'Failed to load semantic entities');
    } finally {
      setIsLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    void fetchObjectTypes();
    return () => {
      if (abortRef.current) abortRef.current.abort();
      if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    };
  }, [fetchObjectTypes]);

  // ── Filter by search + category ──
  const filteredTypes = useMemo(() => {
    let list = objectTypes;

    // Search filter
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      list = list.filter(
        (ot) =>
          ot.name.toLowerCase().includes(q) ||
          (ot.plural && ot.plural.toLowerCase().includes(q)) ||
          (ot.description && ot.description.toLowerCase().includes(q)),
      );
    }

    // Category filter
    if (activeCategory) {
      const rule = CATEGORY_RULES.find((r) => r.id === activeCategory);
      if (rule) {
        list = list.filter((ot) => rule.match(ot));
      }
    }

    return list;
  }, [objectTypes, searchQuery, activeCategory]);

  // ── Compute category counts for the filter bar ──
  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const rule of CATEGORY_RULES) {
      counts.set(rule.id, objectTypes.filter((ot) => rule.match(ot)).length);
    }
    return counts;
  }, [objectTypes]);

  // ── Preview handler — show properties from the already-fetched item ──
  const handlePreview = useCallback(async (ot: ObjectTypeDTO) => {
    setPreviewOt(ot);
    setPreviewLoading(true);
    try {
      // Properties are already embedded in the item from the enriched API fetch.
      const props = (ot as any).properties || [];
      setPreviewFields(
        props.map((p: any) => ({
          column_name: p.columnName || p.column_name,
          display_name: p.displayName || p.display_name || null,
          data_type: p.dataType || p.data_type || 'text',
          role: p.role || null,
        })),
      );
    } catch {
      setPreviewFields([]);
    } finally {
      setPreviewLoading(false);
    }
  }, []);

  // ── Toggle selection ──
  const toggleStaged = useCallback(
    (id: string) => {
      if (attachedSourceIds.includes(id)) return;
      setStagedIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) {
          next.delete(id);
        } else {
          next.add(id);
        }
        return next;
      });
    },
    [attachedSourceIds],
  );

  // ── Confirm — transform selected ObjectTypeDTOs → AttachedSources via Adapter ──
  const handleConfirm = useCallback(() => {
    const selected = objectTypes.filter((ot) => stagedIds.has(ot.id));
    const sources: AttachedSource[] = selected.map((ot) => {
      // Assuming enriched API returns properties embedded
      const properties: OntologyPropertyDescriptor[] = (ot as any).properties ?? [];
      
      // Delegate full transformation to the Subtask 1 adapter
      const dataset = adaptObjectTypeToDataset(ot, properties);

      return {
        id: ot.id,
        type: 'object_type' as const,
        name: ot.name,
        displayName: ot.plural ?? ot.name,
        meta: {
          icon: ot.icon,
          color: ot.color,
          record_count: ot.recordCount,
          ontology: dataset.ontology, // adapter-produced, fully populated snapshot
        },
        fields: dataset.resultSchema.map((col) => ({
          key: col.name,
          name: col.name,
          displayName: col.displayName ?? col.name,
          dataType: col.type,
          role: col.role,
        })),
      };
    });
    onConfirm(sources);
  }, [objectTypes, stagedIds, onConfirm]);

  // ── Derive the already-attached set from props ──
  const alreadyAttachedSet = useMemo(() => new Set(attachedSourceIds), [attachedSourceIds]);

  // ============================================================================
  // RENDER
  // ============================================================================

  return (
    <div className={styles.modal}>
      {/* ── Header ── */}
      <div className={styles.modalHeader}>
        <h2 className={styles.modalTitle}>Add semantic entity</h2>
        <p className={styles.modalDesc}>
          Browse and select semantic model entities (object types) to attach to your dashboard.
          Each entity maps through its backing dataset for widget field binding.
        </p>

        {/* Search */}
        <div className={styles.searchRow}>
          <div className={styles.searchBox}>
            <svg className={styles.searchIcon} width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              <circle cx="7" cy="7" r="5" />
              <path d="M11 11l3 3" />
            </svg>
            <input
              className={styles.searchInput}
              placeholder="Search semantic entities…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              autoFocus
            />
            <button className={styles.searchFilterBtn} title="Filters" aria-label="Filters">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M2 4h12M4 8h8M6 12h4" />
              </svg>
            </button>
          </div>
          <button className={styles.searchRefreshBtn} onClick={() => void fetchObjectTypes()} title="Refresh" aria-label="Refresh">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M2 8a6 6 0 0111.3-2.8M14 8a6 6 0 01-11.3 2.8" />
              <path d="M14 2v4h-4M2 14v-4h4" />
            </svg>
          </button>
        </div>

        {/* Category filter chips */}
        <div className={styles.filterTabs}>
          <button
            className={`${styles.filterTab} ${activeCategory === null ? styles.filterTabActive : ''}`}
            onClick={() => setActiveCategory(null)}
          >
            All
          </button>
          {CATEGORY_RULES.filter((r) => r.id !== 'other').map((rule) => {
            const count = categoryCounts.get(rule.id) ?? 0;
            if (count === 0) return null;
            return (
              <button
                key={rule.id}
                className={`${styles.filterTab} ${activeCategory === rule.id ? styles.filterTabActive : ''}`}
                onClick={() => setActiveCategory(activeCategory === rule.id ? null : rule.id)}
              >
                {rule.label} <span style={{ opacity: 0.6, marginLeft: 4 }}>({count})</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ── Body ── */}
      <div className={styles.modalBody}>
        {/* ── Category sidebar ── */}
        <div className={styles.catSidebar}>
          {CATEGORY_RULES.filter((r) => r.id !== 'other').map((rule) => {
            const count = categoryCounts.get(rule.id) ?? 0;
            return (
              <button
                key={rule.id}
                className={`${styles.catBtn} ${activeCategory === rule.id ? styles.catBtnActive : ''}`}
                onClick={() => setActiveCategory(activeCategory === rule.id ? null : rule.id)}
              >
                <div className={styles.catBtnInfo}>
                  <span className={styles.catBtnLabel}>{rule.label}</span>
                  <span className={styles.catBtnDesc}>{count} entities</span>
                </div>
              </button>
            );
          })}
        </div>

        {/* ── Item list ── */}
        <div className={styles.itemsList}>
          <div className={styles.itemsSectionLabel}>
            {searchQuery.trim()
              ? `Results (${filteredTypes.length})`
              : `Semantic entities (${filteredTypes.length})`}
          </div>

          {isLoading ? (
            <div className={styles.itemsLoading}>
              <div className={styles.spinner} />
              <span>Loading semantic entities…</span>
            </div>
          ) : error ? (
            <div className={styles.itemsLoading} style={{ color: 'var(--ws-accent-error)' }}>
              <span>{error}</span>
              <button
                onClick={() => void fetchObjectTypes()}
                style={{
                  marginLeft: 12,
                  padding: '4px 12px',
                  border: '1px solid var(--ws-border)',
                  borderRadius: 3,
                  background: 'var(--ws-bg-elevated)',
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                  fontSize: 12,
                }}
              >
                Retry
              </button>
            </div>
          ) : (
            <div className={styles.itemsScroll}>
              {filteredTypes.map((ot) => {
                const alreadyAttached = alreadyAttachedSet.has(ot.id);
                const selected = stagedIds.has(ot.id) || alreadyAttached;
                return (
                  <div
                    key={ot.id}
                    className={`${styles.item} ${selected && !alreadyAttached ? styles.itemSelected : ''}`}
                    onClick={() => {
                      toggleStaged(ot.id);
                      void handlePreview(ot);
                    }}
                    onMouseEnter={() => {
                      if (previewOt?.id === ot.id) return;
                      if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
                      hoverTimerRef.current = setTimeout(() => void handlePreview(ot), 120);
                    }}
                    onMouseLeave={() => {
                      if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
                    }}
                    style={alreadyAttached ? { opacity: 0.6 } : undefined}
                  >
                    <CheckIcon checked={selected} disabled={alreadyAttached} />

                    {/* Icon */}
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        width: 24,
                        height: 24,
                        flexShrink: 0,
                      }}
                    >
                      {renderIconByName(ot.icon || 'page-layout', 18, ot.color || '#E07B39')}
                    </span>

                    {/* Info */}
                    <div className={styles.itemInfo}>
                      <span className={styles.itemName}>
                        {ot.plural || ot.name}
                      </span>
                      <span className={styles.itemMeta}>
                        {ot.recordCount?.toLocaleString() || 0} records
                        {ot.description ? ` · ${ot.description.slice(0, 60)}${ot.description.length > 60 ? '…' : ''}` : ''}
                      </span>
                    </div>

                    {alreadyAttached && <span className={styles.itemBadge}>Added</span>}
                  </div>
                );
              })}

              {filteredTypes.length === 0 && !isLoading && (
                <div className={styles.itemsEmpty}>
                  {searchQuery.trim()
                    ? 'No semantic entities match your search'
                    : 'No semantic entities found in this workspace'}
                </div>
              )}
            </div>
          )}
        </div>

        {/* ── Preview panel — shows fields for the hovered/selected type ── */}
        {previewOt && (
          <div
            style={{
              width: 260,
              borderLeft: '1px solid var(--ws-border-subtle)',
              background: 'var(--ws-bg-subtle)',
              overflowY: 'auto',
              flexShrink: 0,
              padding: 16,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            {/* Type identity */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 32,
                  height: 32,
                  borderRadius: 6,
                  background: 'var(--ws-bg-elevated)',
                  border: '1px solid var(--ws-border-subtle)',
                  flexShrink: 0,
                }}
              >
                {renderIconByName(previewOt.icon || 'page-layout', 20, previewOt.color || '#E07B39')}
              </span>
              <div style={{ minWidth: 0 }}>
                <div
                  style={{
                    fontSize: 14,
                    fontWeight: 600,
                    color: 'var(--ws-text)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {previewOt.plural || previewOt.name}
                </div>
                <div style={{ fontSize: 11, color: 'var(--ws-text-quaternary)' }}>
                  {previewOt.recordCount?.toLocaleString() || 0} records
                </div>
              </div>
            </div>

            {/* Description */}
            {previewOt.description && (
              <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary)', lineHeight: 1.5 }}>
                {previewOt.description}
              </div>
            )}

            {/* Properties list */}
            <div>
              <div
                style={{
                  fontSize: 10,
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.4px',
                  color: 'var(--ws-text-tertiary)',
                  marginBottom: 8,
                }}
              >
                Properties ({previewFields.length})
              </div>
              {previewLoading ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 0' }}>
                  <div className={styles.spinner} />
                  <span style={{ fontSize: 12, color: 'var(--ws-text-tertiary)' }}>Loading…</span>
                </div>
              ) : previewFields.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--ws-text-quaternary)', padding: '8px 0' }}>
                  No properties defined yet
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  {previewFields.slice(0, 20).map((p) => (
                    <div
                      key={p.column_name}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        padding: '5px 8px',
                        borderRadius: 3,
                        fontSize: 12,
                        color: 'var(--ws-text-secondary)',
                        background: 'var(--ws-bg-elevated)',
                      }}
                    >
                      <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 500 }}>
                        {p.display_name || p.column_name}
                      </span>
                      <span
                        style={{
                          fontSize: 10,
                          padding: '1px 6px',
                          borderRadius: 3,
                          background:
                            p.role === 'measure'
                              ? 'var(--ws-accent-success-soft)'
                              : p.role === 'temporal'
                                ? 'var(--ws-accent-info-soft)'
                                : 'var(--ws-bg-subtle)',
                          color:
                            p.role === 'measure'
                              ? 'var(--ws-accent-success)'
                              : p.role === 'temporal'
                                ? 'var(--ws-accent-info)'
                                : 'var(--ws-text-tertiary)',
                          flexShrink: 0,
                        }}
                      >
                        {p.role || 'dimension'}
                      </span>
                    </div>
                  ))}
                  {previewFields.length > 20 && (
                    <div style={{ fontSize: 11, color: 'var(--ws-text-quaternary)', padding: '6px 8px' }}>
                      +{previewFields.length - 20} more properties…
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ── Footer ── */}
      <div className={styles.modalFooter}>
        <span className={styles.footerStatus}>
          {stagedIds.size === 0
            ? 'No entities selected'
            : `${stagedIds.size} entit${stagedIds.size !== 1 ? 'ies' : 'y'} selected`}
        </span>
        <div className={styles.footerActions}>
          <button className={styles.cancelBtn} onClick={onCancel}>
            Cancel
          </button>
          <button
            className={styles.confirmBtn}
            onClick={handleConfirm}
            disabled={stagedIds.size === 0}
          >
            Confirm
          </button>
        </div>
      </div>
    </div>
  );
}
