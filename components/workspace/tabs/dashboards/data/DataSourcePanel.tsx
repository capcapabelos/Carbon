// components/workspace/tabs/dashboards/data/DataSourcePanel.tsx
/**
 * Data Source Panel — dashboards (SQL only)
 *
 * Dashboards only consume two source types:
 *   1. Datasets     → GET /api/datasets
 *   2. Object Types → GET /api/dashboards/data?source=object_type
 *      (object_types are backed by datasets; schema comes from the backing dataset)
 *
 * Everything else (objects, link_type, knowledge, twin_graph) belongs to other
 * tabs (Graphs, Knowledge) — not here.
 */

'use client';

import React, { useState, useCallback, useEffect, useMemo } from 'react';
import styles from './dataSource.module.css';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';

// ============================================================================
// TYPES (exported for DashboardTab)
// ============================================================================

export type DataSourceType = 'dataset' | 'object_type';

export interface AttachedSource {
  id: string;
  type: DataSourceType;
  name: string;
  displayName: string;
  meta: Record<string, any>;
  fields: SourceField[];
}

export interface SourceField {
  key: string;
  name: string;
  displayName: string;
  dataType: string;
  role?: 'dimension' | 'measure' | 'temporal';
}

interface DatasetRow {
  id: string;
  name: string;
  display_name?: string;
  service: string;
  row_count: number;
  column_count: number;
  schema: any[];
  status: string;
  updated_at: string;
  /** Warehouse coordinate `catalog.schema.table` (from /api/datasets). */
  qualifiedName?: string | null;
}

interface ObjectTypeRow {
  id: string;
  name: string;
  plural_name?: string;
  description?: string;
  icon: string;
  color: string;
  record_count: number;
  property_count: number;
  dataset_id?: string | null;
  dataset_name?: string | null;
  // Schema from the backing dataset — widgets bind fields from the real
  // dataset, not the twin.
  dataset_schema?: Array<{ name?: string; column_name?: string; display_name?: string; data_type?: string; type?: string }>;
  dataset_status?: string | null;
  // Ontology identity (5.A) — semantic schema from object_type +
  // object_type_properties, surfaced to widgets via dataset.ontology.
  primary_key_column?: string | null;
  title_column?: string | null;
  properties?: Array<{
    column_name: string;
    display_name?: string | null;
    data_type?: string | null;
    role?: 'dimension' | 'measure' | 'temporal' | null;
  }>;
}

type FilterTab = 'for_you' | 'all' | 'semantic';

interface Props {
  userId: string;
  attachedSources: AttachedSource[];
  onConfirm: (sources: AttachedSource[]) => void;
  onCancel: () => void;
}

// ============================================================================
// CATEGORY CONFIG
// ============================================================================

const SOURCE_CATEGORIES: { id: DataSourceType; label: string; desc: string; icon: string }[] = [
  { id: 'dataset',     label: 'Datasets',     desc: 'Ingested tables & files',                                                                              icon: 'dataset' },
  { id: 'object_type', label: 'Object Types', desc: 'Semantic model entities — each type is queried through its backing dataset',                          icon: 'object_type' },
];

// ============================================================================
// SVG ICONS
// ============================================================================

const DS_ICONS: Record<string, { bp: string; color: string }> = {
  dataset:     { bp: 'th',   color: '#2D8659' },
  object_type: { bp: 'page-layout', color: '#E07B39' },
};

function SourceIcon({ type, size = 16, color }: { type: string; size?: number; color?: string }) {
  const cfg = DS_ICONS[type];
  if (cfg) return <>{renderIconByName(cfg.bp, size, color || cfg.color)}</>;
  return <>{renderIconByName('document', size, color || '#78909C')}</>;
}

function Check({ checked, disabled }: { checked: boolean; disabled?: boolean }) {
  return checked ? (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none"><rect x="1" y="1" width="14" height="14" rx="3" fill="#2d72d2" /><path d="M4.5 8l2.5 2.5L11.5 5.5" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
  ) : (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke={disabled ? 'var(--ws-text-quaternary)' : 'var(--ws-border)'} strokeWidth="1.3"><rect x="1" y="1" width="14" height="14" rx="3" /></svg>
  );
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function DataSourcePanel({ userId, attachedSources, onConfirm, onCancel }: Props) {
  const [activeCategory, setActiveCategory] = useState<DataSourceType>('dataset');
  const [filterTab, setFilterTab] = useState<FilterTab>('for_you');
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const [staged, setStaged] = useState<AttachedSource[]>([]);
  const [datasets, setDatasets] = useState<DatasetRow[]>([]);
  const [objectTypes, setObjectTypes] = useState<ObjectTypeRow[]>([]);

  const alreadyAttachedIds = useMemo(() => new Set(attachedSources.map(s => s.id)), [attachedSources]);
  const isStagedOrAttached = useCallback((id: string) => alreadyAttachedIds.has(id) || staged.some(s => s.id === id), [alreadyAttachedIds, staged]);

  // Fetch on category change. `dataset` uses /api/datasets (same endpoint the
  // Training Wizard uses — proven path for "every dataset this user sees").
  // `object_type` goes through /api/dashboards/data which joins in the
  // backing dataset schema.
  const fetchCategory = useCallback(async (cat: DataSourceType) => {
    if (!userId) return;
    setIsLoading(true);
    try {
      if (cat === 'dataset') {
        const resp = await fetch(`/api/datasets?limit=200`);
        if (!resp.ok) throw new Error('Failed');
        const data = await resp.json();
        const list = (data.datasets || []).filter((ds: any) => ds.status !== 'trashed');
        setDatasets(list);
        return;
      }

      const resp = await fetch(`/api/dashboards/data?source=${cat}`);
      if (!resp.ok) throw new Error('Failed');
      const data = await resp.json();
      if (cat === 'object_type') setObjectTypes(data.items || []);
    } catch { /* silent */ }
    finally { setIsLoading(false); }
  }, [userId]);

  useEffect(() => { fetchCategory(activeCategory); }, [activeCategory, fetchCategory]);

  const buildSource = useCallback((type: DataSourceType, item: any): AttachedSource => {
    if (type === 'dataset') {
      const d = item as DatasetRow;
      const fields: SourceField[] = (d.schema || []).map((col: any) => ({
        key: col.name || col.column_name,
        name: col.name || col.column_name,
        displayName: col.display_name || col.name || col.column_name,
        dataType: col.data_type || col.type || 'text',
        role: inferRole(col.data_type || col.type || 'text'),
      }));
      return {
        id: d.id, type: 'dataset',
        name: d.name, displayName: d.display_name || d.name,
        meta: { service: d.service, row_count: d.row_count, column_count: d.column_count, status: d.status, qualifiedName: d.qualifiedName ?? null },
        fields,
      };
    }
    // object_type
    const ot = item as ObjectTypeRow;
    // Build the ontology-aware role map FIRST so dataset_schema → SourceField
    // mapping can prefer the semantic role (assigned in Model Manager) over
    // the SQL-type-inferred fallback.
    const rolesByCol = new Map<string, 'dimension' | 'measure' | 'temporal'>();
    const displayByCol = new Map<string, string>();
    for (const p of (ot.properties || [])) {
      if (p.role) rolesByCol.set(p.column_name, p.role);
      if (p.display_name) displayByCol.set(p.column_name, p.display_name);
    }

    const fields: SourceField[] = (ot.dataset_schema || []).map((col: any) => {
      const key = col.name || col.column_name;
      const dataType = col.data_type || col.type || 'text';
      return {
        key, name: key,
        displayName: displayByCol.get(key) || col.display_name || key,
        dataType,
        role: rolesByCol.get(key) || inferRole(dataType),
      };
    });

    // Camel-case + null-coalesce the ontology snapshot at the AttachedSource
    // boundary so consumers downstream get a stable shape regardless of how
    // the API evolves its column conventions.
    const ontology = {
      primaryKeyColumn: ot.primary_key_column ?? null,
      titleColumn: ot.title_column ?? null,
      icon: ot.icon ?? null,
      color: ot.color ?? null,
      pluralName: ot.plural_name ?? null,
      description: ot.description ?? null,
      properties: (ot.properties || []).map(p => ({
        columnName: p.column_name,
        displayName: p.display_name ?? null,
        dataType: p.data_type ?? null,
        role: p.role ?? null,
      })),
    };

    return {
      id: ot.id, type: 'object_type',
      name: ot.name, displayName: ot.plural_name || ot.name,
      meta: {
        icon: ot.icon, color: ot.color,
        record_count: ot.record_count, property_count: ot.property_count,
        dataset_id: ot.dataset_id || null,
        dataset_name: ot.dataset_name || null,
        dataset_status: ot.dataset_status || null,
        ontology,
      },
      fields,
    };
  }, []);

  const toggleStaged = useCallback((type: DataSourceType, item: any) => {
    const src = buildSource(type, item);
    if (alreadyAttachedIds.has(src.id)) return;
    setStaged(prev => prev.some(s => s.id === src.id) ? prev.filter(s => s.id !== src.id) : [...prev, src]);
  }, [buildSource, alreadyAttachedIds]);

  const handleConfirm = useCallback(() => { onConfirm(staged); }, [staged, onConfirm]);

  const filteredDatasets = useMemo(() => datasets.filter(d => !searchQuery || d.name.toLowerCase().includes(searchQuery.toLowerCase())), [datasets, searchQuery]);
  const filteredObjectTypes = useMemo(() => objectTypes.filter(ot => !searchQuery || ot.name.toLowerCase().includes(searchQuery.toLowerCase())), [objectTypes, searchQuery]);

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // RENDER
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  return (
    <div className={styles.modal}>
      <div className={styles.modalHeader}>
        <h2 className={styles.modalTitle}>Add data source</h2>
        <p className={styles.modalDesc}>
          Attach datasets or object types to this dashboard. Object types query their backing dataset.
        </p>

        <div className={styles.searchRow}>
          <div className={styles.searchBox}>
            <svg className={styles.searchIcon} width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="7" cy="7" r="5" /><path d="M11 11l3 3" /></svg>
            <input className={styles.searchInput} placeholder="Search" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} autoFocus />
            <button className={styles.searchFilterBtn} title="Filters">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 4h12M4 8h8M6 12h4" /></svg>
            </button>
          </div>
          <button className={styles.searchRefreshBtn} onClick={() => fetchCategory(activeCategory)} title="Refresh">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 8a6 6 0 0111.3-2.8M14 8a6 6 0 01-11.3 2.8" /><path d="M14 2v4h-4M2 14v-4h4" /></svg>
          </button>
        </div>

        <div className={styles.filterTabs}>
          {([
            { id: 'for_you' as FilterTab, label: 'For you' },
            { id: 'all' as FilterTab, label: 'All' },
            { id: 'semantic' as FilterTab, label: 'Semantic model' },
          ]).map(t => (
            <button key={t.id} className={`${styles.filterTab} ${filterTab === t.id ? styles.filterTabActive : ''}`} onClick={() => setFilterTab(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className={styles.modalBody}>
        <div className={styles.catSidebar}>
          {SOURCE_CATEGORIES.map(cat => (
            <button key={cat.id} className={`${styles.catBtn} ${activeCategory === cat.id ? styles.catBtnActive : ''}`}
              onClick={() => { setActiveCategory(cat.id); setSearchQuery(''); }}>
              <SourceIcon type={cat.icon} size={16} />
              <div className={styles.catBtnInfo}>
                <span className={styles.catBtnLabel}>{cat.label}</span>
                <span className={styles.catBtnDesc}>{cat.desc}</span>
              </div>
            </button>
          ))}
        </div>

        <div className={styles.itemsList}>
          <div className={styles.itemsSectionLabel}>
            {activeCategory === 'dataset' ? `Recent (${filteredDatasets.length})` : `Types (${filteredObjectTypes.length})`}
          </div>

          {isLoading ? (
            <div className={styles.itemsLoading}><div className={styles.spinner} /><span>Loading…</span></div>
          ) : (
            <div className={styles.itemsScroll}>
              {activeCategory === 'dataset' && filteredDatasets.map(d => {
                const sel = isStagedOrAttached(d.id);
                const committed = alreadyAttachedIds.has(d.id);
                return (
                  <div key={d.id} className={`${styles.item} ${sel ? styles.itemSelected : ''}`} onClick={() => toggleStaged('dataset', d)}>
                    <Check checked={sel} disabled={committed} />
                    <SourceIcon type="dataset" size={18} color="#2d72d2" />
                    <div className={styles.itemInfo}>
                      <span className={styles.itemName}>
                        {d.display_name || d.name}
                      </span>
                      {d.qualifiedName && (
                        <span
                          className={styles.itemMeta}
                          style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', opacity: 0.75, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                          title={d.qualifiedName}
                        >
                          {d.qualifiedName}
                        </span>
                      )}
                      <span className={styles.itemMeta}>{d.service} · {d.row_count?.toLocaleString() || 0} rows · {d.column_count || 0} cols</span>
                    </div>
                    {committed && <span className={styles.itemBadge}>Added</span>}
                  </div>
                );
              })}

              {activeCategory === 'object_type' && filteredObjectTypes.map(ot => {
                const sel = isStagedOrAttached(ot.id);
                const committed = alreadyAttachedIds.has(ot.id);
                const noBackingDataset = !ot.dataset_id;
                return (
                  <div
                    key={ot.id}
                    className={`${styles.item} ${sel ? styles.itemSelected : ''}`}
                    onClick={() => { if (!noBackingDataset) toggleStaged('object_type', ot); }}
                    style={noBackingDataset ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}
                    title={noBackingDataset ? 'This object type has no backing dataset and cannot be used in dashboards' : undefined}
                  >
                    <Check checked={sel} disabled={committed || noBackingDataset} />
                    <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 24, height: 24 }}>{renderIconByName(ot.icon || 'page-layout', 18, ot.color || '#2d72d2')}</span>
                    <div className={styles.itemInfo}>
                      <span className={styles.itemName}>{ot.plural_name || ot.name}</span>
                      <span className={styles.itemMeta}>
                        {ot.record_count?.toLocaleString() || 0} records · {ot.property_count || 0} properties
                        {ot.dataset_name ? ` · ${ot.dataset_name}` : ' · no dataset'}
                      </span>
                    </div>
                    {committed && <span className={styles.itemBadge}>Added</span>}
                  </div>
                );
              })}

              {activeCategory === 'dataset' && filteredDatasets.length === 0 && !isLoading && <div className={styles.itemsEmpty}>No datasets found</div>}
              {activeCategory === 'object_type' && filteredObjectTypes.length === 0 && !isLoading && <div className={styles.itemsEmpty}>No object types found</div>}
            </div>
          )}
        </div>
      </div>

      <div className={styles.modalFooter}>
        <span className={styles.footerStatus}>
          {staged.length === 0 ? 'No assets selected' : `${staged.length} asset${staged.length !== 1 ? 's' : ''} selected`}
        </span>
        <div className={styles.footerActions}>
          <button className={styles.cancelBtn} onClick={onCancel}>Cancel</button>
          <button className={styles.confirmBtn} onClick={handleConfirm} disabled={staged.length === 0}>Confirm</button>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// HELPERS
// ============================================================================

function inferRole(dataType: string): 'dimension' | 'measure' | 'temporal' {
  const t = dataType.toLowerCase();
  if (t.includes('timestamp') || t.includes('date') || t.includes('time')) return 'temporal';
  if (t.includes('int') || t.includes('float') || t.includes('real') || t.includes('numeric') || t.includes('bigint') || t.includes('double') || t === 'number') return 'measure';
  return 'dimension';
}
