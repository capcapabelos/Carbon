// components/workspace/tabs/studio/outputfolder/DataSourceSelector.tsx
/**
 * Data Source Selector — 3-tab picker for training data.
 *
 * Tab 1: Datasets      — user's real datasets from /api/datasets
 * Tab 2: Knowledge     — Twin knowledge folders/snippets from /api/projects
 * Tab 3: Twin Graph    — ObjectTypes + stats from /api/model/twin (graph summary)
 *
 * Each source is selectable independently. Returns a unified list of
 * selected data sources with { id, name, type, sourceType, rows/items }.
 *
 * Props:
 *   userId         — Clerk user id
 *   selected       — currently selected sources
 *   onSelectionChange(sources) — callback when selection changes
 */

'use client';

import React, { useState, useCallback, useEffect } from 'react';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import styles from './outputfolder.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface SelectedDataSource {
  id: string;
  name: string;
  /** What it is: dataset, knowledge-folder, knowledge-snippet, twin-type */
  type: string;
  /** Which tab it came from */
  sourceType: 'dataset' | 'knowledge' | 'twin';
  /** Row/item count */
  count: number;
  /** Extra metadata for training prep */
  meta?: Record<string, any>;
}

type SourceTab = 'datasets' | 'knowledge' | 'twin';

interface DataSourceSelectorProps {
  userId: string;
  selected: SelectedDataSource[];
  onSelectionChange: (sources: SelectedDataSource[]) => void;
}

// ── Internal types for API responses ──

interface DatasetInfo {
  id: string;
  name: string;
  display_name: string;
  service: string;
  row_count: number;
  column_count: number;
  status: string;
  updated_at: string;
}

interface KnowledgeFolder {
  id: string;
  name: string;
  type: string;
  parent_id: string | null;
  metadata: any;
  childCount?: number;
}

interface TwinType {
  id: string;
  name: string;
  objects: number;
  instanceCount: number;
  realLinkCount: number;
  healthScore: number;
  community: number;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function DataSourceSelector({ userId, selected, onSelectionChange }: DataSourceSelectorProps) {
  const [tab, setTab] = useState<SourceTab>('datasets');

  // ── Datasets state ──
  const [datasets, setDatasets] = useState<DatasetInfo[]>([]);
  const [datasetsLoading, setDatasetsLoading] = useState(false);
  const [datasetsLoaded, setDatasetsLoaded] = useState(false);
  const [datasetSearch, setDatasetSearch] = useState('');

  // ── Knowledge state ──
  const [knowledgeStatus, setKnowledgeStatus] = useState<{ exists: boolean; active: number; folders: number; snippets: number } | null>(null);
  const [knowledgeFolders, setKnowledgeFolders] = useState<KnowledgeFolder[]>([]);
  const [knowledgeLoading, setKnowledgeLoading] = useState(false);
  const [knowledgeLoaded, setKnowledgeLoaded] = useState(false);
  const [knowledgeStack, setKnowledgeStack] = useState<Array<{ id: string; name: string }>>([]);
  const [twinProjectId, setTwinProjectId] = useState<string | null>(null);

  // ── Twin graph state ──
  const [twinTypes, setTwinTypes] = useState<TwinType[]>([]);
  const [twinLoading, setTwinLoading] = useState(false);
  const [twinLoaded, setTwinLoaded] = useState(false);
  const [twinAlive, setTwinAlive] = useState(false);

  // ══════════════════════════════════════════════════════════════
  // FETCH: Datasets
  // ══════════════════════════════════════════════════════════════

  const fetchDatasets = useCallback(async () => {
    if (datasetsLoaded || datasetsLoading) return;
    setDatasetsLoading(true);
    try {
      const r = await fetch(`/api/datasets?userId=${userId}&limit=200`);
      if (r.ok) {
        const d = await r.json();
        setDatasets((d.datasets || []).filter((ds: any) => ds.status !== 'trashed'));
      }
    } catch { /* silent */ }
    finally { setDatasetsLoading(false); setDatasetsLoaded(true); }
  }, [userId, datasetsLoaded, datasetsLoading]);

  // ══════════════════════════════════════════════════════════════
  // FETCH: Knowledge folders
  // ══════════════════════════════════════════════════════════════

  const fetchKnowledgeStatus = useCallback(async () => {
    try {
      const r = await fetch('/api/model/twin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'knowledge-status' }),
      });
      if (r.ok) {
        const d = await r.json();
        setKnowledgeStatus(d);
      }
    } catch { /* silent */ }
  }, []);

  const fetchTwinProjectId = useCallback(async () => {
    if (twinProjectId) return twinProjectId;
    try {
      const r = await fetch(`/api/projects?userId=${userId}`);
      if (r.ok) {
        const d = await r.json();
        const tp = (d.projects || []).find((p: any) =>
          p.name.toLowerCase().includes('digital twin') || p.name.toLowerCase().includes('twin')
        );
        if (tp) { setTwinProjectId(tp.id); return tp.id; }
      }
    } catch { /* silent */ }
    return null;
  }, [userId, twinProjectId]);

  const fetchKnowledgeFolders = useCallback(async (parentId?: string | null) => {
    setKnowledgeLoading(true);
    try {
      const pid = await fetchTwinProjectId();
      if (!pid) { setKnowledgeFolders([]); return; }

      let url = `/api/projects?userId=${userId}&projectId=${pid}`;
      if (parentId) url += `&parentId=${parentId}`;

      const r = await fetch(url);
      if (r.ok) {
        const d = await r.json();
        const items = (d.files || []).filter((f: any) =>
          (f.type === 'folder' || f.type === 'knowledge') && f.auto_managed === true
        );
        setKnowledgeFolders(items);
      }
    } catch { setKnowledgeFolders([]); }
    finally { setKnowledgeLoading(false); setKnowledgeLoaded(true); }
  }, [userId, fetchTwinProjectId]);

  // ══════════════════════════════════════════════════════════════
  // FETCH: Twin graph types
  // ══════════════════════════════════════════════════════════════

  const fetchTwinTypes = useCallback(async () => {
    if (twinLoaded || twinLoading) return;
    setTwinLoading(true);
    try {
      const r = await fetch('/api/model/twin');
      if (r.ok) {
        const d = await r.json();
        setTwinAlive(d.alive || false);
        setTwinTypes((d.types || []).map((t: any) => ({
          id: t.id,
          name: t.name,
          objects: t.objects || 0,
          instanceCount: t.instanceCount || 0,
          realLinkCount: t.realLinkCount || 0,
          healthScore: t.healthScore || 0,
          community: t.community || 0,
        })));
      }
    } catch { /* silent */ }
    finally { setTwinLoading(false); setTwinLoaded(true); }
  }, [twinLoaded, twinLoading]);

  // ── Lazy load on tab switch ──
  useEffect(() => {
    if (tab === 'datasets' && !datasetsLoaded) fetchDatasets();
    if (tab === 'knowledge' && !knowledgeLoaded) {
      fetchKnowledgeStatus();
      fetchKnowledgeFolders(null);
    }
    if (tab === 'twin' && !twinLoaded) fetchTwinTypes();
  }, [tab, datasetsLoaded, knowledgeLoaded, twinLoaded, fetchDatasets, fetchKnowledgeStatus, fetchKnowledgeFolders, fetchTwinTypes]);

  // ── Toggle selection ──
  const toggle = useCallback((item: SelectedDataSource) => {
    const exists = selected.find(s => s.id === item.id && s.sourceType === item.sourceType);
    if (exists) {
      onSelectionChange(selected.filter(s => !(s.id === item.id && s.sourceType === item.sourceType)));
    } else {
      onSelectionChange([...selected, item]);
    }
  }, [selected, onSelectionChange]);

  const isSelected = (id: string, sourceType: string) =>
    selected.some(s => s.id === id && s.sourceType === sourceType);

  // ── Knowledge navigation ──
  const openKnowledgeFolder = (folder: KnowledgeFolder) => {
    setKnowledgeStack(prev => [...prev, { id: folder.id, name: folder.name }]);
    fetchKnowledgeFolders(folder.id);
  };

  const goKnowledgeBack = () => {
    const newStack = knowledgeStack.slice(0, -1);
    setKnowledgeStack(newStack);
    fetchKnowledgeFolders(newStack.length > 0 ? newStack[newStack.length - 1].id : null);
  };

  const goKnowledgeRoot = () => {
    setKnowledgeStack([]);
    fetchKnowledgeFolders(null);
  };

  // ── Filtered datasets ──
  const filteredDatasets = datasetSearch
    ? datasets.filter(d => d.name.toLowerCase().includes(datasetSearch.toLowerCase()) || d.display_name?.toLowerCase().includes(datasetSearch.toLowerCase()))
    : datasets;

  // ── Selection counts per tab ──
  const countByTab = (st: SourceTab) => selected.filter(s => s.sourceType === st).length;

  return (
    <div className={styles.container}>
      {/* ── Tabs ── */}
      <div className={styles.tabs}>
        {([
          { id: 'datasets' as SourceTab, label: 'Datasets', icon: renderDatasetIcon(14) as React.ReactNode },
          { id: 'knowledge' as SourceTab, label: 'Knowledge', icon: '◈' as React.ReactNode },
          { id: 'twin' as SourceTab, label: 'Twin Graph', icon: '◇' as React.ReactNode },
        ]).map(t => (
          <button key={t.id} className={`${styles.tab} ${tab === t.id ? styles.tabActive : ''}`} onClick={() => setTab(t.id)}>
            <span className={styles.tabIcon}>{t.icon}</span>
            {t.label}
            {countByTab(t.id) > 0 && <span className={styles.tabBadge}>{countByTab(t.id)}</span>}
          </button>
        ))}
      </div>

      {/* ══════════ DATASETS TAB ══════════ */}
      {tab === 'datasets' && (
        <div className={styles.content}>
          <div className={styles.searchBar}>
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ opacity: 0.3 }}><circle cx="7" cy="7" r="5" /><path d="M11 11l3 3" /></svg>
            <input className={styles.searchInput} placeholder="Search datasets…" value={datasetSearch} onChange={e => setDatasetSearch(e.target.value)} />
          </div>
          <div className={styles.list}>
            {datasetsLoading ? (
              <div className={styles.loading}><div className={styles.spinner} /> Loading datasets…</div>
            ) : filteredDatasets.length === 0 ? (
              <div className={styles.empty}>
                {datasetSearch ? `No datasets matching "${datasetSearch}"` : 'No datasets found. Upload data from the Files tab.'}
              </div>
            ) : filteredDatasets.map(ds => {
              const sel = isSelected(ds.id, 'dataset');
              return (
                <div key={ds.id} className={`${styles.item} ${sel ? styles.itemActive : ''}`} onClick={() => toggle({ id: ds.id, name: ds.display_name || ds.name, type: 'dataset', sourceType: 'dataset', count: ds.row_count || 0, meta: { columns: ds.column_count, service: ds.service } })}>
                  <div className={`${styles.check} ${sel ? styles.checkActive : ''}`}>
                    {sel && <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="#fff" strokeWidth="2.5"><path d="M4 8l3 3 5-6" /></svg>}
                  </div>
                  <div className={styles.itemIcon} style={{ color: '#5C7CFA' }}>▤</div>
                  <div className={styles.itemInfo}>
                    <span className={styles.itemName}>{ds.display_name || ds.name}</span>
                    <span className={styles.itemMeta}>{(ds.row_count || 0).toLocaleString()} rows · {ds.column_count || 0} columns · {ds.service}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ══════════ KNOWLEDGE TAB ══════════ */}
      {tab === 'knowledge' && (
        <div className={styles.content}>
          {/* Status bar */}
          {knowledgeStatus && (
            <div className={styles.statusBar}>
              <span>{knowledgeStatus.exists ? `${knowledgeStatus.folders} folders · ${knowledgeStatus.snippets} snippets` : 'No knowledge generated yet'}</span>
              {!knowledgeStatus.exists && <span className={styles.statusHint}>Run the Digital Twin to generate knowledge</span>}
            </div>
          )}

          {/* Breadcrumb */}
          {knowledgeStack.length > 0 && (
            <div className={styles.breadcrumb}>
              <span className={styles.breadcrumbLink} onClick={goKnowledgeRoot}>Root</span>
              {knowledgeStack.map((f, i) => (
                <React.Fragment key={f.id}>
                  <span className={styles.breadcrumbSep}>›</span>
                  <span className={i < knowledgeStack.length - 1 ? styles.breadcrumbLink : styles.breadcrumbCurrent} onClick={i < knowledgeStack.length - 1 ? () => { setKnowledgeStack(prev => prev.slice(0, i + 1)); fetchKnowledgeFolders(f.id); } : undefined}>
                    {f.name}
                  </span>
                </React.Fragment>
              ))}
              <button className={styles.breadcrumbBack} onClick={goKnowledgeBack}>← Back</button>
            </div>
          )}

          <div className={styles.list}>
            {knowledgeLoading ? (
              <div className={styles.loading}><div className={styles.spinner} /> Loading…</div>
            ) : knowledgeFolders.length === 0 ? (
              <div className={styles.empty}>
                {knowledgeStack.length > 0 ? 'This folder is empty.' : 'No knowledge folders found.'}
              </div>
            ) : knowledgeFolders.map(f => {
              const isFolder = f.type === 'folder';
              const sel = isSelected(f.id, 'knowledge');
              return (
                <div key={f.id} className={`${styles.item} ${sel ? styles.itemActive : ''}`}>
                  <div className={`${styles.check} ${sel ? styles.checkActive : ''}`} onClick={(e) => {
                    e.stopPropagation();
                    toggle({ id: f.id, name: f.name, type: f.type, sourceType: 'knowledge', count: f.metadata?.snippet_count || f.metadata?.item_count || 1, meta: { parentId: f.parent_id } });
                  }}>
                    {sel && <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="#fff" strokeWidth="2.5"><path d="M4 8l3 3 5-6" /></svg>}
                  </div>
                  <div className={styles.itemIcon} style={{ color: isFolder ? '#D4A82A' : '#845EF7' }}>
                    {isFolder ? '📁' : '◈'}
                  </div>
                  <div className={styles.itemInfo} onClick={() => isFolder ? openKnowledgeFolder(f) : toggle({ id: f.id, name: f.name, type: f.type, sourceType: 'knowledge', count: 1, meta: { parentId: f.parent_id } })} style={{ cursor: 'pointer' }}>
                    <span className={styles.itemName}>{f.name}</span>
                    <span className={styles.itemMeta}>
                      {isFolder ? 'Folder — click to browse' : 'Knowledge snippet'}
                    </span>
                  </div>
                  {isFolder && (
                    <button className={styles.browseBtn} onClick={() => openKnowledgeFolder(f)}>
                      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M4.5 2.5l4 3.5-4 3.5" /></svg>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ══════════ TWIN GRAPH TAB ══════════ */}
      {tab === 'twin' && (
        <div className={styles.content}>
          {!twinAlive && twinLoaded && (
            <div className={styles.statusBar}>
              <span>Digital Twin is not active. Run the Twin first to populate graph data.</span>
            </div>
          )}
          <div className={styles.list}>
            {twinLoading ? (
              <div className={styles.loading}><div className={styles.spinner} /> Loading twin graph…</div>
            ) : twinTypes.length === 0 ? (
              <div className={styles.empty}>No object types in the Twin graph.</div>
            ) : twinTypes.map(t => {
              const sel = isSelected(t.id, 'twin');
              return (
                <div key={t.id} className={`${styles.item} ${sel ? styles.itemActive : ''}`} onClick={() => toggle({ id: t.id, name: t.name, type: 'twin-type', sourceType: 'twin', count: t.instanceCount || t.objects, meta: { objects: t.objects, instanceCount: t.instanceCount, realLinkCount: t.realLinkCount, healthScore: t.healthScore, community: t.community } })}>
                  <div className={`${styles.check} ${sel ? styles.checkActive : ''}`}>
                    {sel && <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="#fff" strokeWidth="2.5"><path d="M4 8l3 3 5-6" /></svg>}
                  </div>
                  <div className={styles.itemIcon} style={{ color: '#06B6D4' }}>◇</div>
                  <div className={styles.itemInfo}>
                    <span className={styles.itemName}>{t.name}</span>
                    <span className={styles.itemMeta}>
                      {t.instanceCount.toLocaleString()} instances · {t.realLinkCount.toLocaleString()} links · health {Math.round(t.healthScore * 100)}%
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Selection summary ── */}
      {selected.length > 0 && (
        <div className={styles.summary}>
          <span className={styles.summaryCount}>{selected.length} source{selected.length > 1 ? 's' : ''} selected</span>
          <span className={styles.summaryDetail}>
            {countByTab('datasets') > 0 && `${countByTab('datasets')} datasets`}
            {countByTab('datasets') > 0 && (countByTab('knowledge') > 0 || countByTab('twin') > 0) && ' · '}
            {countByTab('knowledge') > 0 && `${countByTab('knowledge')} knowledge`}
            {countByTab('knowledge') > 0 && countByTab('twin') > 0 && ' · '}
            {countByTab('twin') > 0 && `${countByTab('twin')} types`}
          </span>
          <button className={styles.summaryClear} onClick={() => onSelectionChange([])}>Clear all</button>
        </div>
      )}
    </div>
  );
}