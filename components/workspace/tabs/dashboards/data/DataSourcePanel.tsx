// components/workspace/tabs/dashboards/data/DataSourcePanel.tsx — v2.0
/**
 * Data Source Panel — Palantir Foundry-style "Add data source" modal
 *
 * v2.0: Full modal redesign
 *   - Large spacious modal layout with category sidebar + items + staging area
 *   - "For you | All | Metric views" filter tabs like Databricks
 *   - Staging: selected items shown at bottom with count
 *   - Cancel / Confirm CTA buttons
 *   - Search with filter icon + refresh
 *   - Description text at top explaining data source options
 *
 * Data sources:
 *   1. Datasets        → GET /api/dashboards/data?userId=X&source=dataset
 *   2. Object Types    → GET /api/dashboards/data?userId=X&source=object_type
 *   3. Objects         → GET /api/dashboards/data?userId=X&source=objects&objectTypeId=Y
 *   4. Link Types      → GET /api/dashboards/data?userId=X&source=link_type
 *   5. Knowledge       → GET /api/dashboards/data?userId=X&source=knowledge
 *   6. Twin Graph      → GET /api/dashboards/data?userId=X&source=twin_graph
 */

'use client';

import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import styles from './dataSource.module.css';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';

// ============================================================================
// TYPES (exported for DashboardTab)
// ============================================================================

export type DataSourceType =
  | 'dataset' | 'object_type' | 'objects' | 'link_type'
  | 'object_links' | 'knowledge' | 'twin_graph';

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

interface DatasetRow { id: string; name: string; display_name?: string; service: string; row_count: number; column_count: number; schema: any[]; status: string; updated_at: string; }
interface ObjectTypeRow { id: string; name: string; plural_name?: string; description?: string; icon: string; color: string; record_count: number; property_count: number; dataset_name?: string; }
interface LinkTypeRow { id: string; name: string; display_name?: string; description?: string; source_type_id: string; target_type_id: string; cardinality: string; source_type_name?: string; target_type_name?: string; }
interface ObjectRow { id: string; name: string; primary_key: string; properties: Record<string, any>; }
interface KnowledgeFolder { id: string; name: string; type: string; parent_id?: string; children_count?: number; }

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
  { id: 'dataset',      label: 'Datasets',       desc: 'Ingested tables & files',      icon: 'dataset' },
  { id: 'object_type',  label: 'Object Types',   desc: 'Semantic model entities',       icon: 'object_type' },
  { id: 'objects',      label: 'Objects',         desc: 'Individual entity records',     icon: 'object' },
  { id: 'link_type',    label: 'Relationships',   desc: 'Link types between entities',   icon: 'link' },
  { id: 'knowledge',    label: 'Knowledge',       desc: 'Twin folders & documents',      icon: 'folder' },
  { id: 'twin_graph',   label: 'Twin Graph',      desc: 'Neo4j graph statistics',        icon: 'graph' },
];

// ============================================================================
// SVG ICONS
// ============================================================================

function SourceIcon({ type, size = 16, color }: { type: string; size?: number; color?: string }) {
  const c = color || 'currentColor';
  const s = { width: size, height: size, flexShrink: 0 as const };
  switch (type) {
    case 'dataset': return <svg style={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="1.4"><rect x="2" y="3" width="14" height="12" rx="2" /><path d="M2 7h14M2 11h14M7 3v12" /></svg>;
    case 'object_type': return <svg style={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="1.4"><path d="M9 2l6.5 3.75v6.5L9 16l-6.5-3.75v-6.5L9 2z" /><path d="M2.5 5.75L9 9.5l6.5-3.75" /><path d="M9 16V9.5" /></svg>;
    case 'object': return <svg style={s} viewBox="0 0 18 18" fill="none"><circle cx="9" cy="9" r="5" fill={c} fillOpacity="0.15" stroke={c} strokeWidth="1.4" /><circle cx="9" cy="9" r="2" fill={c} /></svg>;
    case 'link': return <svg style={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="1.4"><path d="M7.5 10.5a3 3 0 004.24 0l2.12-2.12a3 3 0 00-4.24-4.24l-1.06 1.06" /><path d="M10.5 7.5a3 3 0 00-4.24 0L4.14 9.62a3 3 0 004.24 4.24l1.06-1.06" /></svg>;
    case 'folder': return <svg style={{ ...s, color: color || '#d4a82a' }} viewBox="0 0 18 18" fill="currentColor"><path d="M2 4a1 1 0 011-1h4.5l1.5 1.5H15a1 1 0 011 1V14a1 1 0 01-1 1H3a1 1 0 01-1-1V4z" /></svg>;
    case 'graph': return <img src="/icons/twin.png" alt="Twin" width={size} height={size} style={{ objectFit: 'contain' }} draggable={false} />;
    default: return <svg style={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="1.4"><rect x="3" y="3" width="12" height="12" rx="2" /></svg>;
  }
}

// ============================================================================
// CHECKBOX SVG (module-level — shared by DataSourcePanel + KnowledgeFolderRow)
// ============================================================================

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

  // Staged selections (local — committed on Confirm)
  const [staged, setStaged] = useState<AttachedSource[]>([]);

  // Fetched data
  const [datasets, setDatasets] = useState<DatasetRow[]>([]);
  const [objectTypes, setObjectTypes] = useState<ObjectTypeRow[]>([]);
  const [linkTypes, setLinkTypes] = useState<LinkTypeRow[]>([]);
  const [objects, setObjects] = useState<ObjectRow[]>([]);
  const [selectedObjectTypeId, setSelectedObjectTypeId] = useState<string | null>(null);
  const [knowledgeFolders, setKnowledgeFolders] = useState<KnowledgeFolder[]>([]);
  const [twinStats, setTwinStats] = useState<Record<string, any> | null>(null);

  // Already attached IDs (cannot re-add)
  const alreadyAttachedIds = useMemo(() => new Set(attachedSources.map(s => s.id)), [attachedSources]);
  const isStagedOrAttached = useCallback((id: string) => alreadyAttachedIds.has(id) || staged.some(s => s.id === id), [alreadyAttachedIds, staged]);

  // Fetch on category change
  const fetchCategory = useCallback(async (cat: DataSourceType) => {
    if (!userId) return;
    setIsLoading(true);
    try {
      let url = `/api/dashboards/data?userId=${userId}&source=${cat}`;
      if (cat === 'objects' && selectedObjectTypeId) url += `&objectTypeId=${selectedObjectTypeId}`;
      const resp = await fetch(url);
      if (!resp.ok) throw new Error('Failed');
      const data = await resp.json();
      switch (cat) {
        case 'dataset': setDatasets(data.items || []); break;
        case 'object_type': setObjectTypes(data.items || []); break;
        case 'link_type': setLinkTypes(data.items || []); break;
        case 'objects': setObjects(data.items || []); break;
        case 'knowledge': {
          // Fetch tree view: folders + nested snippets
          const treeResp = await fetch(`/api/dashboards/data?userId=${userId}&source=knowledge_tree`);
          if (treeResp.ok) {
            const treeData = await treeResp.json();
            setKnowledgeFolders(treeData.folders || []);
          }
          break;
        }
        case 'twin_graph': setTwinStats(data.stats || null); break;
      }
    } catch { /* silent */ }
    finally { setIsLoading(false); }
  }, [userId, selectedObjectTypeId]);

  useEffect(() => { fetchCategory(activeCategory); }, [activeCategory, fetchCategory]);

  // ── Build AttachedSource from raw item ──
  const buildSource = useCallback((type: DataSourceType, item: any): AttachedSource => {
    switch (type) {
      case 'dataset': {
        const d = item as DatasetRow;
        const fields: SourceField[] = (d.schema || []).map((col: any) => ({
          key: col.name || col.column_name, name: col.name || col.column_name,
          displayName: col.display_name || col.name || col.column_name,
          dataType: col.data_type || col.type || 'text', role: inferRole(col.data_type || col.type || 'text'),
        }));
        return { id: d.id, type: 'dataset', name: d.name, displayName: d.display_name || d.name, meta: { service: d.service, row_count: d.row_count, column_count: d.column_count }, fields };
      }
      case 'object_type': {
        const ot = item as ObjectTypeRow;
        return { id: ot.id, type: 'object_type', name: ot.name, displayName: ot.plural_name || ot.name, meta: { icon: ot.icon, color: ot.color, record_count: ot.record_count, property_count: ot.property_count }, fields: [] };
      }
      case 'link_type': {
        const lt = item as LinkTypeRow;
        return { id: lt.id, type: 'link_type', name: lt.name, displayName: lt.display_name || lt.name, meta: { source_type_name: lt.source_type_name, target_type_name: lt.target_type_name, cardinality: lt.cardinality }, fields: [] };
      }
      case 'objects': {
        const o = item as ObjectRow;
        const fields: SourceField[] = Object.entries(o.properties || {}).map(([k, v]) => ({
          key: k, name: k, displayName: k.replace(/_/g, ' '), dataType: typeof v === 'number' ? 'number' : 'text', role: typeof v === 'number' ? 'measure' : 'dimension',
        }));
        return { id: o.id, type: 'objects', name: o.name, displayName: o.name, meta: { primary_key: o.primary_key }, fields };
      }
      case 'knowledge': {
        const kf = item as KnowledgeFolder;
        return { id: kf.id, type: 'knowledge', name: kf.name, displayName: kf.name, meta: { folderType: kf.type, children_count: kf.children_count }, fields: [] };
      }
      case 'twin_graph':
        return { id: 'twin-graph', type: 'twin_graph', name: 'Twin Graph', displayName: 'Twin Graph', meta: item, fields: [] };
      default:
        return { id: item.id, type, name: item.name, displayName: item.name, meta: {}, fields: [] };
    }
  }, []);

  const toggleStaged = useCallback((type: DataSourceType, item: any) => {
    const src = buildSource(type, item);
    if (alreadyAttachedIds.has(src.id)) return; // already committed
    setStaged(prev => prev.some(s => s.id === src.id) ? prev.filter(s => s.id !== src.id) : [...prev, src]);
  }, [buildSource, alreadyAttachedIds]);

  const handleConfirm = useCallback(() => { onConfirm(staged); }, [staged, onConfirm]);

  // Filtered items
  const filteredDatasets = useMemo(() => datasets.filter(d => !searchQuery || d.name.toLowerCase().includes(searchQuery.toLowerCase())), [datasets, searchQuery]);
  const filteredObjectTypes = useMemo(() => objectTypes.filter(ot => !searchQuery || ot.name.toLowerCase().includes(searchQuery.toLowerCase())), [objectTypes, searchQuery]);
  const filteredLinkTypes = useMemo(() => linkTypes.filter(lt => !searchQuery || lt.name.toLowerCase().includes(searchQuery.toLowerCase())), [linkTypes, searchQuery]);

  // ── Checkbox uses module-level Check component ──

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // RENDER
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  return (
    <div className={styles.modal}>
      {/* ── Header ── */}
      <div className={styles.modalHeader}>
        <h2 className={styles.modalTitle}>Add data source</h2>
        <p className={styles.modalDesc}>
          Search your platform data to attach to this dashboard. You can add datasets, semantic model entities, relationships, knowledge folders, or twin graph data.
        </p>

        {/* Search bar */}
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

        {/* Filter tabs */}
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

      {/* ── Body: category sidebar + items ── */}
      <div className={styles.modalBody}>
        {/* Left: categories */}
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

        {/* Right: items list */}
        <div className={styles.itemsList}>
          {/* Sub-filter for objects */}
          {activeCategory === 'objects' && (
            <div className={styles.subFilter}>
              <span className={styles.subFilterLabel}>Object type:</span>
              <select className={styles.subFilterSelect} value={selectedObjectTypeId || ''} onChange={e => setSelectedObjectTypeId(e.target.value || null)}>
                <option value="">Select type…</option>
                {objectTypes.map(ot => <option key={ot.id} value={ot.id}>{ot.name}</option>)}
              </select>
            </div>
          )}

          {/* Section label */}
          <div className={styles.itemsSectionLabel}>
            {activeCategory === 'dataset' ? `Recent (${filteredDatasets.length})` : activeCategory === 'object_type' ? `Types (${filteredObjectTypes.length})` : activeCategory === 'link_type' ? `Relations (${filteredLinkTypes.length})` : activeCategory === 'objects' && !selectedObjectTypeId ? 'Select a type first' : activeCategory === 'knowledge' ? `Folders (${knowledgeFolders.length})` : activeCategory === 'twin_graph' ? 'Graph' : `Items`}
          </div>

          {isLoading ? (
            <div className={styles.itemsLoading}><div className={styles.spinner} /><span>Loading…</span></div>
          ) : (
            <div className={styles.itemsScroll}>
              {/* DATASETS */}
              {activeCategory === 'dataset' && filteredDatasets.map(d => {
                const sel = isStagedOrAttached(d.id);
                const committed = alreadyAttachedIds.has(d.id);
                return (
                  <div key={d.id} className={`${styles.item} ${sel ? styles.itemSelected : ''}`} onClick={() => toggleStaged('dataset', d)}>
                    <Check checked={sel} disabled={committed} />
                    <SourceIcon type="dataset" size={18} color="#2d72d2" />
                    <div className={styles.itemInfo}>
                      <span className={styles.itemName}>{d.display_name || d.name}</span>
                      <span className={styles.itemMeta}>{d.service} · {d.row_count?.toLocaleString() || 0} rows · {d.column_count || 0} cols</span>
                    </div>
                    {committed && <span className={styles.itemBadge}>Added</span>}
                  </div>
                );
              })}

              {/* OBJECT TYPES */}
              {activeCategory === 'object_type' && filteredObjectTypes.map(ot => {
                const sel = isStagedOrAttached(ot.id);
                const committed = alreadyAttachedIds.has(ot.id);
                return (
                  <div key={ot.id} className={`${styles.item} ${sel ? styles.itemSelected : ''}`} onClick={() => toggleStaged('object_type', ot)}>
                    <Check checked={sel} disabled={committed} />
                    <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 24, height: 24 }}>{renderIconByName(ot.icon || 'cube', 18, ot.color || '#2d72d2')}</span>
                    <div className={styles.itemInfo}>
                      <span className={styles.itemName}>{ot.plural_name || ot.name}</span>
                      <span className={styles.itemMeta}>{ot.record_count?.toLocaleString() || 0} records · {ot.property_count || 0} properties{ot.dataset_name ? ` · ${ot.dataset_name}` : ''}</span>
                    </div>
                    {committed && <span className={styles.itemBadge}>Added</span>}
                  </div>
                );
              })}

              {/* OBJECTS */}
              {activeCategory === 'objects' && (!selectedObjectTypeId ? (
                <div className={styles.itemsEmpty}>Select an object type above to browse records</div>
              ) : objects.length === 0 ? (
                <div className={styles.itemsEmpty}>No objects found</div>
              ) : objects.map(o => {
                const sel = isStagedOrAttached(o.id);
                const committed = alreadyAttachedIds.has(o.id);
                return (
                  <div key={o.id} className={`${styles.item} ${sel ? styles.itemSelected : ''}`} onClick={() => toggleStaged('objects', o)}>
                    <Check checked={sel} disabled={committed} />
                    <SourceIcon type="object" size={18} color="#06B6D4" />
                    <div className={styles.itemInfo}>
                      <span className={styles.itemName}>{o.name}</span>
                      <span className={styles.itemMeta}>PK: {o.primary_key} · {Object.keys(o.properties || {}).length} properties</span>
                    </div>
                    {committed && <span className={styles.itemBadge}>Added</span>}
                  </div>
                );
              }))}

              {/* LINK TYPES */}
              {activeCategory === 'link_type' && (filteredLinkTypes.length === 0 ? (
                <div className={styles.itemsEmpty}>No relationship types found</div>
              ) : filteredLinkTypes.map(lt => {
                const sel = isStagedOrAttached(lt.id);
                const committed = alreadyAttachedIds.has(lt.id);
                return (
                  <div key={lt.id} className={`${styles.item} ${sel ? styles.itemSelected : ''}`} onClick={() => toggleStaged('link_type', lt)}>
                    <Check checked={sel} disabled={committed} />
                    <SourceIcon type="link" size={18} color="#7c3aed" />
                    <div className={styles.itemInfo}>
                      <span className={styles.itemName}>{lt.display_name || lt.name}</span>
                      <span className={styles.itemMeta}>{lt.source_type_name || '?'} → {lt.target_type_name || '?'} · {lt.cardinality}</span>
                    </div>
                    {committed && <span className={styles.itemBadge}>Added</span>}
                  </div>
                );
              }))}

              {/* KNOWLEDGE — tree: folders with expandable snippets */}
              {activeCategory === 'knowledge' && (knowledgeFolders.length === 0 ? (
                <div className={styles.itemsEmpty}>No knowledge folders found</div>
              ) : knowledgeFolders.map((folder: any) => (
                <KnowledgeFolderRow
                  key={folder.id}
                  folder={folder}
                  isStagedOrAttached={isStagedOrAttached}
                  alreadyAttachedIds={alreadyAttachedIds}
                  toggleStaged={toggleStaged}
                  buildSource={buildSource}
                  onExclusionChange={(folderId, excludedIds) => {
                    setStaged(prev => prev.map(s => s.id === folderId ? { ...s, meta: { ...s.meta, excludedSnippetIds: excludedIds } } : s));
                  }}
                />
              )))}

              {/* TWIN GRAPH */}
              {activeCategory === 'twin_graph' && (twinStats ? (
                <div className={`${styles.item} ${isStagedOrAttached('twin-graph') ? styles.itemSelected : ''}`} onClick={() => toggleStaged('twin_graph', twinStats)}>
                  <Check checked={isStagedOrAttached('twin-graph')} disabled={alreadyAttachedIds.has('twin-graph')} />
                  <SourceIcon type="graph" size={18} color="#c82d2d" />
                  <div className={styles.itemInfo}>
                    <span className={styles.itemName}>Twin Graph</span>
                    <span className={styles.itemMeta}>{twinStats.nodeCount ?? '?'} nodes · {twinStats.edgeCount ?? '?'} edges · {twinStats.labelCount ?? '?'} labels</span>
                  </div>
                  {alreadyAttachedIds.has('twin-graph') && <span className={styles.itemBadge}>Added</span>}
                </div>
              ) : (
                <div className={styles.itemsEmpty}>No twin graph available</div>
              ))}

              {/* Empty fallback */}
              {activeCategory === 'dataset' && filteredDatasets.length === 0 && !isLoading && <div className={styles.itemsEmpty}>No datasets found</div>}
              {activeCategory === 'object_type' && filteredObjectTypes.length === 0 && !isLoading && <div className={styles.itemsEmpty}>No object types found</div>}
            </div>
          )}
        </div>
      </div>

      {/* ── Footer: staging count + Cancel / Confirm ── */}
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
// KNOWLEDGE FOLDER ROW — expandable with snippets inside
// ============================================================================

function KnowledgeFolderRow({ folder, isStagedOrAttached, alreadyAttachedIds, toggleStaged, buildSource, onExclusionChange }: {
  folder: any;
  isStagedOrAttached: (id: string) => boolean;
  alreadyAttachedIds: Set<string>;
  toggleStaged: (type: DataSourceType, item: any) => void;
  buildSource: (type: DataSourceType, item: any) => AttachedSource;
  onExclusionChange: (folderId: string, excludedIds: string[]) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [excludedSnippets, setExcludedSnippets] = useState<Set<string>>(new Set());
  const snippets: any[] = folder.snippets || [];
  const folderSel = isStagedOrAttached(folder.id);
  const folderCommitted = alreadyAttachedIds.has(folder.id);

  // Reset exclusions when folder is deselected
  useEffect(() => {
    if (!folderSel) setExcludedSnippets(new Set());
  }, [folderSel]);

  return (
    <div>
      {/* Folder row — only stages the folder itself, NOT its snippets */}
      <div className={`${styles.item} ${folderSel ? styles.itemSelected : ''}`} style={{ gap: 8 }}>
        <button
          onClick={(e) => { e.stopPropagation(); setExpanded(p => !p); }}
          style={{ width: 18, height: 18, border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ws-text-quaternary)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, transform: expanded ? 'rotate(90deg)' : 'none', transition: 'transform .15s' }}
        >
          <svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor"><path d="M3 1l5 4-5 4z" /></svg>
        </button>
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }} onClick={() => {
          toggleStaged('knowledge', { id: folder.id, name: folder.name, type: 'folder', children_count: folder.snippetCount, excludedSnippetIds: [] });
          setExcludedSnippets(new Set());
        }}>
          <Check checked={folderSel} disabled={folderCommitted} />
          <SourceIcon type="folder" size={18} />
          <div className={styles.itemInfo}>
            <span className={styles.itemName}>{folder.name}</span>
            <span className={styles.itemMeta}>{folder.snippetCount} snippets{folder.purpose ? ` · ${folder.purpose}` : ''}</span>
          </div>
          {folderCommitted && <span className={styles.itemBadge}>Added</span>}
        </div>
      </div>

      {/* Expanded snippets — inherit folder check, individually toggleable */}
      {expanded && snippets.length > 0 && (
        <div style={{ paddingLeft: 28, borderLeft: '1px solid var(--ws-border-subtle)', marginLeft: 20 }}>
          {snippets.map((s: any) => {
            // Snippet is "effectively selected" if: folder is selected AND snippet hasn't been individually excluded
            // OR: snippet has been individually selected regardless of folder
            const snippetExplicitlyStaged = isStagedOrAttached(s.id);
            const snippetExcluded = excludedSnippets.has(s.id);
            const effectivelySelected = snippetExplicitlyStaged || (folderSel && !snippetExcluded);
            return (
              <div key={s.id} className={`${styles.item} ${effectivelySelected ? styles.itemSelected : ''}`}
                onClick={() => {
                  if (folderSel) {
                    // Toggle exclusion within a selected folder
                    setExcludedSnippets(prev => {
                      const next = new Set(prev);
                      if (next.has(s.id)) next.delete(s.id); else next.add(s.id);
                      onExclusionChange(folder.id, [...next]);
                      return next;
                    });
                  } else {
                    // Folder not selected — toggle snippet individually
                    toggleStaged('knowledge', { id: s.id, name: s.name, type: 'knowledge', children_count: 0, metadata: { category: s.category, description: s.description } });
                  }
                }}
                style={{ paddingLeft: 8, cursor: 'pointer' }}
              >
                <Check checked={effectivelySelected} />
                <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="#7c3aed" strokeWidth="1.3">
                  <path d="M5 2h6l4 4v10a1 1 0 01-1 1H5a1 1 0 01-1-1V3a1 1 0 011-1z" /><path d="M11 2v4h4" /><path d="M7 9h4M7 12h2" />
                </svg>
                <div className={styles.itemInfo}>
                  <span className={styles.itemName}>{s.name}</span>
                  <span className={styles.itemMeta}>{s.category || 'snippet'}{s.description ? ` · ${s.description.slice(0, 50)}` : ''}</span>
                </div>
                {s.pinned && <span style={{ fontSize: 9, color: '#f59e0b' }}>★</span>}
              </div>
            );
          })}
        </div>
      )}
      {expanded && snippets.length === 0 && (
        <div style={{ paddingLeft: 46, fontSize: 11, color: 'var(--ws-text-quaternary)', padding: '6px 0 6px 46px' }}>No snippets</div>
      )}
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