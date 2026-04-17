// components/workspace/tabs/dashboards/builder/DashboardBuilder.tsx — v3.0
/**
 * Dashboard Builder — Full dashboard authoring tool
 *
 * v3.0: Production pipeline — real charts with live data
 *   - WidgetChart replaces all Mock charts (Recharts + useWidgetData)
 *   - WidgetConfigPanel: dataset picker + Dimensions/Measures fields + slot binding
 *   - Widgets bind to DashboardDataset via datasetId → query engine → Recharts
 *   - datasets[] persisted in dashboard metadata alongside widgets[]
 *
 * v2.0: Hybrid data model + embedded SQL/Cypher editor
 *   - DashboardDataset: query-based (SQL/Cypher) + reference-based (attached sources)
 *   - DatasetEditorPanel replaces the old preview panel: Monaco editor on top,
 *     results table below (Databricks-style layout)
 *   - "+ Create from SQL" button in sidebar opens the embedded editor
 *   - Auto-creates reference datasets when attaching sources via DataSourcePanel
 *   - Graph/Knowledge types still use their specialized renderers
 *
 * v1.0: Clean separation from DashboardTab (home/listing)
 *   - Full builder with Data tab + Page tab (Databricks-style)
 *   - Data sidebar with grouped attached sources, graph preview, knowledge preview
 *   - Page canvas with widget grid, floating toolbar, config panel
 *   - AI-assisted widget generation
 *   - Widget picker modal + Data browser (DataSourcePanel) modal
 *   - Save/publish toolbar with Ctrl+S support
 *   - All builder state is self-contained; parent only provides dashboard + callbacks
 *
 * Props:
 *   dashboard       — the Dashboard object to edit
 *   userId          — Clerk user ID
 *   onBack          — navigate back to listing
 *   onUpdate        — propagate dashboard mutations to parent
 *   onSave          — persist dashboard to DB
 */

'use client';

import React, {
  useState, useCallback, useEffect, useRef, useMemo,
} from 'react';
import styles from '../dashboards.module.css';
import { DataSourcePanel, type AttachedSource, type SourceField } from '../data';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import OrphanIndicator from '@/components/sources/OrphanIndicator';
// GraphPreview removed — graph sources now project to tabular via Cypher in the editor
import DatasetEditorPanel from './DatasetEditorPanel';
import WidgetConfigPanel from './WidgetConfigPanel';
import WidgetChart from './charts/WidgetChart';
import type { DashboardDataset } from './types';
import { uid as genId, inferRole } from './types';
import { generateCypherForSource } from './cypherTemplates';
import { clearWidgetDataCache } from './hooks/useWidgetData';
import RGL from 'react-grid-layout';
const ReactGridLayout = RGL as any;
import 'react-grid-layout/css/styles.css';
import 'react-resizable/css/styles.css';

type RGLLayout = { i: string; x: number; y: number; w: number; h: number; minW?: number; minH?: number };

// ============================================================================
// GRAPH SOURCE COMPOSITION — multi-select → single Cypher query
// ============================================================================

// ============================================================================
// TYPES (shared with DashboardTab — consider a shared types file)
// ============================================================================

export type WidgetType =
  | 'kpi' | 'bar' | 'line' | 'area' | 'pie' | 'scatter'
  | 'table' | 'heatmap' | 'funnel' | 'text' | 'donut'
  | 'point_map' | 'choropleth';

export interface DashboardWidget {
  id: string;
  type: WidgetType;
  title: string;
  config: Record<string, any>;
  x?: number;
  y?: number;
  w: number;
  h: number;
  datasetId?: string;
  sourceId?: string;       // deprecated — kept for backward compat
  fieldX?: string;
  fieldY?: string;
  fieldColor?: string;
  fieldSize?: string;
  fieldTooltip?: string;
  fieldLat?: string;
  fieldLng?: string;
  aggregation?: string;
}

export interface Dashboard {
  id: string;
  fileId?: string;
  projectId?: string;
  name: string;
  description: string;
  status: 'draft' | 'published' | 'archived';
  widgets: DashboardWidget[];
  datasets: DashboardDataset[];
  attachedSources: AttachedSource[];
  dismissedNodeIds: string[];
  layout: string;
  createdAt: string;
  updatedAt: string;
  starred: boolean;
  tags: string[];
}

// ============================================================================
// CONSTANTS
// ============================================================================

const WIDGET_CATALOG: { type: WidgetType; label: string; desc: string; icon: string }[] = [
  { type: 'kpi',     label: 'KPI Counter',    desc: 'Key metric with delta',    icon: 'counter' },
  { type: 'bar',     label: 'Bar Chart',      desc: 'Compare categories',       icon: 'bar' },
  { type: 'line',    label: 'Line Chart',     desc: 'Trends over time',         icon: 'line' },
  { type: 'area',    label: 'Area Chart',     desc: 'Volume trends',            icon: 'area' },
  { type: 'pie',     label: 'Pie Chart',      desc: 'Proportions',              icon: 'pie' },
  { type: 'donut',   label: 'Donut Chart',    desc: 'Proportional ring',        icon: 'donut' },
  { type: 'scatter', label: 'Scatter Plot',   desc: 'Correlation analysis',     icon: 'scatter' },
  { type: 'table',   label: 'Data Table',     desc: 'Tabular data view',        icon: 'table' },
  { type: 'heatmap', label: 'Heatmap',        desc: 'Matrix intensity',         icon: 'heatmap' },
  { type: 'funnel',     label: 'Funnel',          desc: 'Stage progression',        icon: 'funnel' },
  { type: 'point_map',  label: 'Point Map',       desc: 'Points on a globe',        icon: 'point_map' },
  { type: 'choropleth', label: 'Choropleth Map',  desc: 'Regions by value',         icon: 'choropleth' },
  { type: 'text',       label: 'Rich Text',       desc: 'Markdown / annotation',    icon: 'text' },
];

// ============================================================================
// SVG ICONS
// ============================================================================

function WidgetIcon({ type, size = 18, color }: { type: string; size?: number; color?: string }) {
  const c = color || 'currentColor';
  const s = { width: size, height: size, flexShrink: 0 as const };
  switch (type) {
    case 'counter':
    case 'kpi': return <svg style={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="1.4"><rect x="2" y="4" width="14" height="10" rx="2" /><path d="M6 10V8M9 10V7M12 10V9" /></svg>;
    case 'bar': return <svg style={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="1.4"><rect x="3" y="10" width="3" height="5" rx="0.5" /><rect x="7.5" y="6" width="3" height="9" rx="0.5" /><rect x="12" y="3" width="3" height="12" rx="0.5" /></svg>;
    case 'line': return <svg style={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="1.5"><path d="M2 14l4-5 3 2 4-6 3 3" strokeLinecap="round" strokeLinejoin="round" /></svg>;
    case 'area': return <svg style={s} viewBox="0 0 18 18" fill="none"><path d="M2 14l4-5 3 2 4-6 3 3V15H2z" fill={c} opacity=".15" /><path d="M2 14l4-5 3 2 4-6 3 3" stroke={c} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>;
    case 'pie': return <svg style={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="1.4"><circle cx="9" cy="9" r="6" /><path d="M9 3v6h6" /><path d="M9 9l-4.24 4.24" /></svg>;
    case 'donut': return <svg style={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="2.5"><circle cx="9" cy="9" r="5" /><path d="M9 4a5 5 0 013.54 8.54" stroke="#238551" strokeWidth="2.5" strokeLinecap="round" /></svg>;
    case 'scatter': return <svg style={s} viewBox="0 0 18 18" fill={c}><circle cx="5" cy="12" r="1.5" /><circle cx="8" cy="7" r="1.5" /><circle cx="12" cy="10" r="1.5" /><circle cx="14" cy="5" r="1.5" /><circle cx="6" cy="5" r="1.5" opacity=".5" /></svg>;
    case 'table': return <svg style={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="1.4"><rect x="2" y="2" width="14" height="14" rx="2" /><path d="M2 6h14M2 10h14M7 2v14" /></svg>;
    case 'heatmap': return <svg style={s} viewBox="0 0 18 18" fill="none"><rect x="2" y="2" width="4" height="4" rx="1" fill={c} opacity=".2" /><rect x="7" y="2" width="4" height="4" rx="1" fill={c} opacity=".6" /><rect x="12" y="2" width="4" height="4" rx="1" fill={c} opacity=".9" /><rect x="2" y="7" width="4" height="4" rx="1" fill={c} opacity=".5" /><rect x="7" y="7" width="4" height="4" rx="1" fill={c} opacity=".3" /><rect x="12" y="7" width="4" height="4" rx="1" fill={c} opacity=".7" /><rect x="2" y="12" width="4" height="4" rx="1" fill={c} opacity=".8" /><rect x="7" y="12" width="4" height="4" rx="1" fill={c} opacity=".4" /><rect x="12" y="12" width="4" height="4" rx="1" fill={c} opacity=".1" /></svg>;
    case 'funnel': return <svg style={s} viewBox="0 0 18 18" fill={c} opacity=".6"><path d="M1 3h16l-3 4h-10zM4 8h10l-2 4H6zM6 13h6l-1.5 3h-3z" /></svg>;
    case 'point_map': return <svg style={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="1.4"><circle cx="9" cy="7" r="3.5" /><path d="M9 10.5L5.5 16h7z" fill={c} opacity=".3" /><circle cx="4.5" cy="13" r="1" fill={c} opacity=".5" /><circle cx="14" cy="12" r="1" fill={c} opacity=".5" /></svg>;
    case 'choropleth': return <svg style={s} viewBox="0 0 18 18" fill="none"><path d="M2 4l4-1 4 1 6-1v12l-6 1-4-1-4 1z" stroke={c} strokeWidth="1.3" fill={c} opacity=".1" /><path d="M6 3v12M10 4v12" stroke={c} strokeWidth="1" opacity=".35" /></svg>;
    case 'text': return <svg style={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="1.4"><path d="M4 4h10M9 4v10M6 14h6" strokeLinecap="round" /></svg>;
    default: return <svg style={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="1.4"><rect x="2" y="2" width="14" height="14" rx="2" /></svg>;
  }
}

function SourceCategoryIcon({ type, size = 16, meta }: { type: string; size?: number; meta?: Record<string, any> }) {
  const s = { width: size, height: size, flexShrink: 0 as const };

  // Object types (and datasets promoted from object_type) show their real Blueprint icon + color
  if (meta?.icon && (type === 'object_type' || meta?.promotedFrom === 'object_type')) {
    const color = meta.color || '#2d72d2';
    return (
      <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
        {renderIconByName(meta.icon, size, color)}
      </span>
    );
  }

  const iconMap: Record<string, { bp: string; color: string }> = {
    dataset: { bp: 'th', color: '#2D8659' },
    object_type: { bp: 'cube', color: '#E07B39' },
  };
  const cfg = iconMap[type] || { bp: 'document', color: '#78909C' };
  return <>{renderIconByName(cfg.bp, size, cfg.color)}</>;
}

// ============================================================================
// SIDEBAR GROUP — collapsible section
// ============================================================================

function SidebarGroup({ groupKey, label, sources, previewSourceId, userId, onSelect, onSelectSnippet, onDetach, collapsedSections, toggleSection }: {
  groupKey: string; label: string; sources: AttachedSource[];
  previewSourceId: string | null; userId: string;
  onSelect: (id: string) => void; onSelectSnippet: (snippet: any) => void;
  onDetach: (id: string) => void;
  collapsedSections: Set<string>; toggleSection: (key: string) => void;
}) {
  const collapsed = collapsedSections.has(groupKey);

  return (
    <div>
      <div
        onClick={() => toggleSection(groupKey)}
        style={{
          display: 'flex', alignItems: 'center', gap: 6,
          padding: '7px 12px 5px', cursor: 'pointer', userSelect: 'none',
        }}
      >
        <svg width="8" height="8" viewBox="0 0 10 10" fill="var(--ws-text-quaternary)"
          style={{ flexShrink: 0, transform: collapsed ? 'rotate(0deg)' : 'rotate(90deg)', transition: 'transform .12s' }}>
          <path d="M3 1l5 4-5 4z" />
        </svg>
        <span style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.5px', color: 'var(--ws-text-quaternary)', flex: 1 }}>
          {label}
        </span>
        <span style={{ fontSize: 10, color: 'var(--ws-text-quaternary)', fontWeight: 500 }}>{sources.length}</span>
      </div>

      {!collapsed && sources.map(src => (
        <div
          key={src.id}
          className={`${styles.dataSidebarItem} ${previewSourceId === src.id ? styles.dataSidebarItemActive : ''}`}
          onClick={() => onSelect(src.id)}
          style={{ gap: 6 }}
        >
          <SourceCategoryIcon type={src.type} size={14} meta={src.meta} />
          <span className={styles.dataSidebarItemName}>{src.displayName}</span>
          <OrphanIndicator
            orphaned={src.type === 'dataset' && src.meta?.status === 'orphaned'}
            size={11}
          />
          <button className={styles.dataSidebarItemMenu} onClick={e => { e.stopPropagation(); onDetach(src.id); }} title="Remove">
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.2"><circle cx="6" cy="3" r="0.8" fill="currentColor" /><circle cx="6" cy="6" r="0.8" fill="currentColor" /><circle cx="6" cy="9" r="0.8" fill="currentColor" /></svg>
          </button>
        </div>
      ))}
    </div>
  );
}

// ============================================================================
// KNOWLEDGE SIDEBAR FOLDER
// ============================================================================

function KnowledgeSidebarFolder({ src, previewSourceId, userId, onSelect, onSelectSnippet, onDetach }: {
  src: AttachedSource; previewSourceId: string | null; userId: string;
  onSelect: (id: string) => void; onSelectSnippet: (snippet: any) => void; onDetach: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [snippets, setSnippets] = useState<any[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!expanded || loaded || !userId) return;
    (async () => {
      try {
        const resp = await fetch(`/api/dashboards/data?source=knowledge&parentId=${src.id}`);
        if (resp.ok) {
          const data = await resp.json();
          setSnippets((data.items || []).filter((i: any) => i.type === 'knowledge'));
        }
      } catch {}
      setLoaded(true);
    })();
  }, [expanded, loaded, userId, src.id]);

  return (
    <div>
      <div
        className={`${styles.dataSidebarItem} ${previewSourceId === src.id ? styles.dataSidebarItemActive : ''}`}
        style={{ gap: 4 }}
      >
        <button
          onClick={e => { e.stopPropagation(); setExpanded(p => !p); }}
          style={{ width: 16, height: 16, border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ws-text-quaternary)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, transform: expanded ? 'rotate(90deg)' : 'none', transition: 'transform .12s' }}
        >
          <svg width="8" height="8" viewBox="0 0 10 10" fill="currentColor"><path d="M3 1l5 4-5 4z" /></svg>
        </button>
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', overflow: 'hidden' }} onClick={() => onSelect(src.id)}>
          <svg width="14" height="14" viewBox="0 0 18 18" fill="#d4a82a"><path d="M2 4a1 1 0 011-1h4.5l1.5 1.5H15a1 1 0 011 1V14a1 1 0 01-1 1H3a1 1 0 01-1-1V4z" /></svg>
          <span className={styles.dataSidebarItemName}>{src.displayName}</span>
        </div>
        <button className={styles.dataSidebarItemMenu} onClick={e => { e.stopPropagation(); onDetach(); }} title="Remove">
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.2"><circle cx="6" cy="3" r="0.8" fill="currentColor" /><circle cx="6" cy="6" r="0.8" fill="currentColor" /><circle cx="6" cy="9" r="0.8" fill="currentColor" /></svg>
        </button>
      </div>
      {expanded && (
        <div style={{ paddingLeft: 12 }}>
          {!loaded ? (
            <div style={{ padding: '6px 8px', fontSize: 11, color: 'var(--ws-text-quaternary)' }}>Loading…</div>
          ) : snippets.length === 0 ? (
            <div style={{ padding: '6px 8px', fontSize: 11, color: 'var(--ws-text-quaternary)' }}>Empty folder</div>
          ) : snippets.filter((s: any) => {
            const excluded = src.meta?.excludedSnippetIds || [];
            return !excluded.includes(s.id);
          }).map((s: any) => {
            const isActive = previewSourceId === s.id;
            return (
              <div
                key={s.id}
                className={`${styles.dataSidebarItem} ${isActive ? styles.dataSidebarItemActive : ''}`}
                onClick={() => onSelectSnippet(s)}
                style={{ paddingLeft: 8, fontSize: 12 }}
              >
                <svg width="12" height="12" viewBox="0 0 18 18" fill="none" stroke="#7c3aed" strokeWidth="1.3"><path d="M5 2h6l4 4v10a1 1 0 01-1 1H5a1 1 0 01-1-1V3a1 1 0 011-1z" /><path d="M11 2v4h4" /></svg>
                <span className={styles.dataSidebarItemName} style={{ fontSize: 12 }}>{s.name}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// KNOWLEDGE PREVIEW — renders snippet ContentSection[] from metadata
// ============================================================================

interface ContentSection {
  id: string; title: string;
  type: 'prose' | 'keyvalue' | 'list' | 'table' | 'diagram' | 'chart' | 'map';
  body: string; items?: string[]; rows?: { key: string; value: string }[];
  headers?: string[]; tableRows?: string[][];
}

function KnowledgePreviewPane({ source, userId }: { source: AttachedSource; userId: string }) {
  const [snippetData, setSnippetData] = useState<{ name: string; description: string; category: string; tags: string[]; content: ContentSection[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [childSnippets, setChildSnippets] = useState<any[]>([]);
  const isFolder = source.meta?.folderType === 'folder' || source.meta?.type === 'folder';

  useEffect(() => {
    if (!userId || !source.id) return;
    let cancelled = false;
    setLoading(true);

    (async () => {
      try {
        if (isFolder) {
          const resp = await fetch(`/api/dashboards/data?source=knowledge&parentId=${source.id}`);
          if (resp.ok) {
            const data = await resp.json();
            if (!cancelled) setChildSnippets(data.items || []);
          }
        } else {
          const resp = await fetch(`/api/dashboards/data?source=knowledge_preview&id=${source.id}`);
          if (resp.ok) {
            const data = await resp.json();
            if (!cancelled) setSnippetData(data);
          }
        }
      } catch {}
      finally { if (!cancelled) setLoading(false); }
    })();
    return () => { cancelled = true; };
  }, [source.id, userId, isFolder]);

  if (loading) {
    return (
      <div className={styles.dataPreviewEmpty}>
        <div className={styles.spinner} />
        <div style={{ fontSize: 13, color: 'var(--ws-text-tertiary)', marginTop: 8 }}>Loading…</div>
      </div>
    );
  }

  if (isFolder) {
    return (
      <div className={styles.dataPreviewEmpty}>
        <svg width="40" height="40" viewBox="0 0 18 18" fill="#d4a82a"><path d="M2 4a1 1 0 011-1h4.5l1.5 1.5H15a1 1 0 011 1V14a1 1 0 01-1 1H3a1 1 0 01-1-1V4z" /></svg>
        <div className={styles.dataPreviewEmptyTitle}>{source.displayName}</div>
        <div className={styles.dataPreviewEmptyDesc}>
          {childSnippets.length > 0 ? `${childSnippets.length} snippets` : 'Empty folder'} — expand in the sidebar to select a snippet to preview.
        </div>
      </div>
    );
  }

  if (!snippetData) {
    return (
      <div className={styles.dataPreviewEmpty}>
        <SourceCategoryIcon type="knowledge" size={28} />
        <div className={styles.dataPreviewEmptyTitle}>{source.displayName}</div>
        <div className={styles.dataPreviewEmptyDesc}>No content available</div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      <div className={styles.dataPreviewToolbar}>
        <span className={styles.dataPreviewName}>{snippetData.name}</span>
        <span className={styles.dataPreviewMeta}>{snippetData.category}</span>
        <div className={styles.builderToolbarSpacer} />
        {snippetData.tags.map(t => (
          <span key={t} style={{ fontSize: 10, padding: '2px 8px', borderRadius: 3, background: 'rgba(45,114,210,.08)', color: '#2d72d2', fontWeight: 500 }}>{t}</span>
        ))}
      </div>
      {snippetData.description && (
        <div style={{ padding: '8px 20px', fontSize: 12, color: 'var(--ws-text-tertiary)', borderBottom: '1px solid var(--ws-border-subtle)', lineHeight: 1.5 }}>
          {snippetData.description}
        </div>
      )}
      <div style={{ flex: 1, overflow: 'auto', padding: '12px 20px' }}>
        {(snippetData.content || []).map((section: ContentSection, idx: number) => (
          <div key={`${section.id || idx}-${idx}`} style={{ marginBottom: 20 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text)', marginBottom: 6 }}>{section.title}</div>
            {section.type === 'prose' && (
              <div style={{ fontSize: 13, color: 'var(--ws-text-secondary)', lineHeight: 1.65, whiteSpace: 'pre-wrap' }}>{section.body}</div>
            )}
            {section.type === 'keyvalue' && section.rows && (
              <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
                <tbody>
                  {section.rows.map((r, i) => (
                    <tr key={i} style={{ borderBottom: '1px solid var(--ws-border-subtle)' }}>
                      <td style={{ padding: '5px 0', color: 'var(--ws-text-secondary)', fontWeight: 500, width: '35%' }}>{r.key}</td>
                      <td style={{ padding: '5px 0', color: 'var(--ws-text)' }}>{r.value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {section.type === 'list' && section.items && (
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, color: 'var(--ws-text-secondary)', lineHeight: 1.7 }}>
                {section.items.map((item, i) => <li key={i}>{item}</li>)}
              </ul>
            )}
            {section.type === 'table' && section.headers && section.tableRows && (
              <table className={styles.previewTable} style={{ fontSize: 12 }}>
                <thead><tr>{section.headers.map(h => <th key={h} className={styles.previewTh}>{h}</th>)}</tr></thead>
                <tbody>
                  {section.tableRows.map((row, i) => (
                    <tr key={i} className={styles.previewTr}>
                      {row.map((cell, j) => <td key={j} className={styles.previewTd}>{cell}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        ))}
        {(!snippetData.content || snippetData.content.length === 0) && (
          <div style={{ fontSize: 13, color: 'var(--ws-text-quaternary)', textAlign: 'center', padding: 24 }}>No content sections generated yet</div>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// PROPS
// ============================================================================

interface DashboardBuilderProps {
  dashboard: Dashboard;
  userId: string;
  onBack: () => void;
  onUpdate: (updated: Dashboard) => void;
  onSave: (dashboard: Dashboard) => Promise<void>;
}

// ============================================================================
// WIDGET SLOT WITH RESIZE HANDLES — Databricks-style
// ============================================================================

const GRID_GAP = 12;
const GRID_ROW_H = 80;
const DEFAULT_WIDGET_H = 3;

// ============================================================================
// CANVAS WITH GRID — react-grid-layout powered free-form canvas
// ============================================================================

function CanvasWithGrid({
  widgets, datasets, cols, selectedWidgetId, userId,
  onSelectWidget, onRemoveWidget, onLayoutChange, onShowWidgetPicker, addWidget,
}: {
  widgets: DashboardWidget[]; datasets: DashboardDataset[]; cols: number;
  selectedWidgetId: string | null; userId: string;
  onSelectWidget: (id: string | null) => void;
  onRemoveWidget: (id: string) => void;
  onLayoutChange: (widgets: DashboardWidget[]) => void;
  onShowWidgetPicker: () => void;
  addWidget: (type: WidgetType) => void;
}) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const [canvasWidth, setCanvasWidth] = useState(800);

  // Measure canvas width
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const ro = new ResizeObserver(entries => {
      for (const entry of entries) {
        setCanvasWidth(entry.contentRect.width);
      }
    });
    ro.observe(el);
    setCanvasWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const layout = useMemo(() =>
    widgets.map((w) => {
      // Migrate old 2-3 col grid widths to 12-col grid
      let ww = w.w || 4;
      if (ww <= 3) ww = ww * 4; // 1→4, 2→8, 3→12
      return {
        i: w.id,
        x: w.x ?? 0,
        y: w.y ?? Infinity,
        w: Math.min(ww, 12),
        h: (!w.h || w.h === 1) ? DEFAULT_WIDGET_H : w.h,
        minW: 2,
        minH: 2,
      };
    }),
  [widgets]);

  const handleLayoutChange = useCallback((newLayout: any[]) => {
    let changed = false;
    const nextWidgets = widgets.map(w => {
      const item = newLayout.find((l: any) => l.i === w.id);
      if (!item) return w;
      const curH = (!w.h || w.h === 1) ? DEFAULT_WIDGET_H : w.h;
      if (w.x !== item.x || w.y !== item.y || w.w !== item.w || curH !== item.h) {
        changed = true;
        return { ...w, x: item.x, y: item.y, w: item.w, h: item.h };
      }
      return w;
    });
    if (changed) onLayoutChange(nextWidgets);
  }, [widgets, onLayoutChange]);

  if (widgets.length === 0) {
    return (
      <div className={styles.builderCanvas} onClick={() => onSelectWidget(null)} ref={canvasRef}>
        <div className={styles.canvasEmpty}>
          <div className={styles.canvasEmptyTitle}>Add a visualization or filter to your page</div>
          <div className={styles.canvasEmptyDesc}>Select a tool then drag and draw to create your first dashboard widget.</div>
          <div className={styles.canvasToolbar}>
            <button className={styles.canvasToolBtn} title="Add visualization" onClick={() => onShowWidgetPicker()}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 14l4-5 3 2 4-6" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
            <button className={styles.canvasToolBtn} title="Add text box" onClick={() => addWidget('text')}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="2" y="2" width="12" height="12" rx="1.5" /><path d="M5 8h6M8 5v6" /></svg>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.builderCanvas} onClick={() => onSelectWidget(null)} ref={canvasRef}>
      <ReactGridLayout
        className={styles.builderCanvasGrid}
        layout={layout}
        cols={cols}
        rowHeight={GRID_ROW_H}
        width={canvasWidth}
        margin={[GRID_GAP, GRID_GAP]}
        containerPadding={[0, 0]}
        isDraggable
        isResizable
        draggableHandle={`.${styles.widgetHeader}`}
        resizeHandles={['se', 'sw', 'ne', 'nw', 'e', 'w', 'n', 's']}
        onLayoutChange={handleLayoutChange}
        onDragStart={(...args: any[]) => { const item = args[1]; if (item?.i) onSelectWidget(item.i); }}
        onResizeStart={(...args: any[]) => { const item = args[1]; if (item?.i) onSelectWidget(item.i); }}
      >
        {widgets.map(widget => (
          <div
            key={widget.id}
            className={`${styles.widgetSlot} ${selectedWidgetId === widget.id ? styles.widgetSlotSelected : ''}`}
            onClick={e => { e.stopPropagation(); onSelectWidget(widget.id); }}
          >
            <div className={styles.widgetHeader} style={{ cursor: 'grab' }}>
              <WidgetIcon type={widget.type} size={14} color="var(--ws-text-tertiary)" />
              <span className={styles.widgetTitle}>{widget.title}</span>
              <button className={styles.widgetHeaderBtn} onClick={e => { e.stopPropagation(); onRemoveWidget(widget.id); }} title="Remove widget">
                <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 2l8 8M10 2l-8 8" /></svg>
              </button>
            </div>
            <div className={styles.widgetBody}>
              <WidgetChart
                widget={widget}
                dataset={datasets.find(d => d.id === widget.datasetId)}
                userId={userId}
              />
            </div>
          </div>
        ))}
      </ReactGridLayout>

      {/* Add widget button */}
      <div style={{ display: 'flex', justifyContent: 'center', padding: '16px 0' }}>
        <button
          onClick={e => { e.stopPropagation(); onShowWidgetPicker(); }}
          style={{
            display: 'flex', alignItems: 'center', gap: 6,
            padding: '8px 20px', border: '2px dashed var(--ws-border)',
            borderRadius: 8, background: 'transparent',
            color: 'var(--ws-text-tertiary)', fontSize: 13, fontWeight: 500,
            cursor: 'pointer', fontFamily: 'inherit',
          }}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M8 3v10M3 8h10" /></svg>
          Add widget
        </button>
      </div>

      {/* Floating toolbar */}
      <div className={styles.canvasToolbar}>
        <button className={styles.canvasToolBtn} title="Add visualization" onClick={e => { e.stopPropagation(); onShowWidgetPicker(); }}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 14l4-5 3 2 4-6" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        <button className={styles.canvasToolBtn} title="Add text box" onClick={e => { e.stopPropagation(); addWidget('text'); }}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="2" y="2" width="12" height="12" rx="1.5" /><path d="M5 8h6M8 5v6" /></svg>
        </button>
      </div>
    </div>
  );
}

function WidgetSlotWithHandles({
  widget, isSelected, cols, onSelect, onResize, children,
}: {
  widget: DashboardWidget; isSelected: boolean; cols: number;
  onSelect: () => void; onResize: (w: number, h: number) => void;
  children: React.ReactNode;
}) {
  const slotRef = useRef<HTMLDivElement>(null);
  const [liveSize, setLiveSize] = useState<{ w: number; h: number } | null>(null);
  const liveSizeRef = useRef<{ w: number; h: number } | null>(null);

  const wSpan = widget.w || 1;
  // Migrate: h=1 from old 260px grid → use default for new 80px grid
  const hSpan = (!widget.h || widget.h === 1) ? DEFAULT_WIDGET_H : widget.h;

  const handleMouseDown = useCallback((e: React.MouseEvent, handle: string) => {
    e.stopPropagation();
    e.preventDefault();
    const slot = slotRef.current;
    if (!slot) return;
    const grid = slot.parentElement;
    if (!grid) return;

    const gridRect = grid.getBoundingClientRect();
    const cellW = (gridRect.width - GRID_GAP * (cols - 1)) / cols;
    const startX = e.clientX;
    const startY = e.clientY;
    const curW = wSpan;
    const curH = hSpan;

    const cursorMap: Record<string, string> = {
      tl: 'nwse-resize', t: 'ns-resize', tr: 'nesw-resize',
      l: 'ew-resize', r: 'ew-resize',
      bl: 'nesw-resize', b: 'ns-resize', br: 'nwse-resize',
    };
    document.body.style.cursor = cursorMap[handle] || 'default';
    document.body.style.userSelect = 'none';

    const unitW = cellW + GRID_GAP;
    const unitH = GRID_ROW_H + GRID_GAP;

    const onMouseMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      let newW = curW;
      let newH = curH;

      const isCorner = handle.length === 2;

      if (isCorner) {
        // Corner handles: resize both axes proportionally
        // Use the larger delta to determine the dominant direction
        const dCols = dx / unitW;
        const dRows = dy / unitH;

        if (handle === 'br') {
          newW = Math.max(1, Math.min(cols, Math.round(curW + dCols)));
          newH = Math.max(1, Math.round(curH + dRows));
        } else if (handle === 'bl') {
          newW = Math.max(1, Math.min(cols, Math.round(curW - dCols)));
          newH = Math.max(1, Math.round(curH + dRows));
        } else if (handle === 'tr') {
          newW = Math.max(1, Math.min(cols, Math.round(curW + dCols)));
          newH = Math.max(1, Math.round(curH - dRows));
        } else if (handle === 'tl') {
          newW = Math.max(1, Math.min(cols, Math.round(curW - dCols)));
          newH = Math.max(1, Math.round(curH - dRows));
        }
      } else {
        // Edge handles: resize single axis
        if (handle === 'r') newW = Math.max(1, Math.min(cols, Math.round(curW + dx / unitW)));
        if (handle === 'l') newW = Math.max(1, Math.min(cols, Math.round(curW - dx / unitW)));
        if (handle === 'b') newH = Math.max(1, Math.round(curH + dy / unitH));
        if (handle === 't') newH = Math.max(1, Math.round(curH - dy / unitH));
      }

      const size = { w: newW, h: newH };
      liveSizeRef.current = size;
      setLiveSize(size);
    };

    const onMouseUp = () => {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';

      const final = liveSizeRef.current;
      if (final && (final.w !== curW || final.h !== curH)) {
        onResize(final.w, final.h);
      }
      liveSizeRef.current = null;
      setLiveSize(null);
    };

    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  }, [cols, wSpan, hSpan, onResize]);

  // Effective spans (live during drag, committed otherwise)
  const effectiveW = liveSize?.w ?? wSpan;
  const effectiveH = liveSize?.h ?? hSpan;

  return (
    <div
      ref={slotRef}
      className={`${styles.widgetSlot} ${isSelected ? styles.widgetSlotSelected : ''}`}
      style={{
        gridColumn: `span ${Math.min(effectiveW, cols)}`,
        gridRow: `span ${effectiveH}`,
      }}
      onClick={e => { e.stopPropagation(); onSelect(); }}
    >
      {children}

      {/* Resize handles — 8 points, only when selected */}
      {isSelected && (
        <>
          {/* Corners */}
          <ResizeHandle pos="tl" onMouseDown={handleMouseDown} />
          <ResizeHandle pos="tr" onMouseDown={handleMouseDown} />
          <ResizeHandle pos="bl" onMouseDown={handleMouseDown} />
          <ResizeHandle pos="br" onMouseDown={handleMouseDown} />
          {/* Edges */}
          <ResizeHandle pos="t" onMouseDown={handleMouseDown} />
          <ResizeHandle pos="b" onMouseDown={handleMouseDown} />
          <ResizeHandle pos="l" onMouseDown={handleMouseDown} />
          <ResizeHandle pos="r" onMouseDown={handleMouseDown} />
        </>
      )}

      {/* Size badge during drag */}
      {liveSize && (
        <div style={{
          position: 'absolute', bottom: 6, right: 6,
          padding: '2px 6px', borderRadius: 4,
          background: 'rgba(45,114,210,0.9)', color: '#fff',
          fontSize: 10, fontWeight: 700, fontFamily: "'SF Mono', monospace",
          zIndex: 11, pointerEvents: 'none',
        }}>
          {liveSize.w}×{liveSize.h}
        </div>
      )}
    </div>
  );
}

// Handle dot component
function ResizeHandle({ pos, onMouseDown }: { pos: string; onMouseDown: (e: React.MouseEvent, handle: string) => void }) {
  const cursorMap: Record<string, string> = {
    tl: 'nwse-resize', t: 'ns-resize', tr: 'nesw-resize',
    l: 'ew-resize', r: 'ew-resize',
    bl: 'nesw-resize', b: 'ns-resize', br: 'nwse-resize',
  };
  const posStyle: React.CSSProperties = {};
  if (pos.includes('t')) posStyle.top = -4;
  if (pos.includes('b')) posStyle.bottom = -4;
  if (pos.includes('l')) posStyle.left = pos === 'l' ? -4 : -4;
  if (pos.includes('r')) posStyle.right = pos === 'r' ? -4 : -4;
  if (pos === 't' || pos === 'b') { posStyle.left = '50%'; posStyle.transform = 'translateX(-50%)'; }
  if (pos === 'l' || pos === 'r') { posStyle.top = '50%'; posStyle.transform = 'translateY(-50%)'; }

  return (
    <div
      onMouseDown={e => onMouseDown(e, pos)}
      style={{
        position: 'absolute', width: 8, height: 8,
        borderRadius: '50%', background: '#2d72d2',
        border: '2px solid var(--ws-bg-elevated)',
        boxShadow: '0 0 0 1px #2d72d2',
        zIndex: 10, cursor: cursorMap[pos],
        ...posStyle,
      }}
    />
  );
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function DashboardBuilder({ dashboard, userId, onBack, onUpdate, onSave }: DashboardBuilderProps) {
  // Graph source types that get auto-converted to Cypher query datasets
  const graphSourceTypes = useMemo(() => new Set(['object_type']), []);

  // ── Local mirror of the dashboard (single source of truth while editing) ──
  const [dash, setDash] = useState<Dashboard>(dashboard);

  // Sync if parent replaces the dashboard reference (e.g. after save assigns fileId)
  useEffect(() => {
    if (dashboard.id !== dash.id || dashboard.fileId !== dash.fileId) {
      setDash(dashboard);
      clearWidgetDataCache(); // prevent stale data from previous dashboard
    }
  }, [dashboard.id, dashboard.fileId]);

  // Propagate mutations upward
  const updateDash = useCallback((updated: Dashboard) => {
    setDash(updated);
    onUpdate(updated);
  }, [onUpdate]);

  // ── Widget state ──
  const [selectedWidgetId, setSelectedWidgetId] = useState<string | null>(null);
  const [showWidgetPicker, setShowWidgetPicker] = useState(false);

  // ── Data source state ──
  const [attachedSources, setAttachedSources] = useState<AttachedSource[]>(dashboard.attachedSources || []);
  const [showDataBrowser, setShowDataBrowser] = useState(false);

  // ── Dashboard datasets (hybrid model) ──
  const [datasets, setDatasets] = useState<DashboardDataset[]>(dashboard.datasets || []);
  const [isCreatingDataset, setIsCreatingDataset] = useState(false);
  const [selectedDatasetId, setSelectedDatasetId] = useState<string | null>(null);
  const selectedDataset = useMemo(() => datasets.find(d => d.id === selectedDatasetId) || null, [datasets, selectedDatasetId]);

  // Auto-sync: ensure every attachedSource that resolves to tabular data has
  // a reference dataset. Includes `dataset` sources and `object_type` sources
  // whose backing dataset is known (meta.dataset_id) — schema comes from the
  // backing dataset, not the twin.
  const syncedRef = useRef(false);
  useEffect(() => {
    if (syncedRef.current) return;
    syncedRef.current = true;

    setDatasets(prev => {
      const existingSourceIds = new Set(prev.filter(d => d.sourceId).map(d => d.sourceId));
      const missing = attachedSources.filter(src => {
        if (existingSourceIds.has(src.id)) return false;
        if (src.type === 'dataset') return true;
        if (src.type === 'object_type' && src.meta?.dataset_id) return true;
        return false;
      });
      if (missing.length === 0) return prev;

      return [...prev, ...missing.map(src => ({
        id: genId('ref'),
        name: src.displayName || src.name,
        type: 'reference' as const,
        sourceId: src.id,
        sourceType: src.type as any,
        attachedSource: src,
        resultSchema: src.fields.map(f => ({
          name: f.name, type: f.dataType, displayName: f.displayName, role: f.role,
        })),
      }))];
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Refresh attached source metadata (icon, color, backing dataset schema)
  // from the server on mount so Model Manager edits (and any schema drift on
  // the backing dataset) are reflected here.
  useEffect(() => {
    if (!userId || attachedSources.length === 0) return;
    const objectTypeSources = attachedSources.filter(s =>
      s.type === 'object_type' || s.meta?.promotedFrom === 'object_type'
    );
    if (objectTypeSources.length === 0) return;

    (async () => {
      try {
        const resp = await fetch(`/api/dashboards/data?source=object_type`);
        if (!resp.ok) return;
        const data = await resp.json();
        const freshTypes = new Map<string, any>();
        for (const ot of (data.items || [])) freshTypes.set(ot.id, ot);

        let changed = false;
        const updated = attachedSources.map(src => {
          const fresh = freshTypes.get(src.id);
          if (!fresh) return src;

          const freshFields: SourceField[] = (fresh.dataset_schema || []).map((col: any) => {
            const key = col.name || col.column_name;
            const dt = col.data_type || col.type || 'text';
            return {
              key, name: key,
              displayName: col.display_name || key,
              dataType: dt,
              role: inferRole(dt),
            };
          });

          const nextMeta = {
            ...src.meta,
            icon: fresh.icon, color: fresh.color,
            dataset_id: fresh.dataset_id || null,
            dataset_name: fresh.dataset_name || null,
            dataset_status: fresh.dataset_status || null,
          };

          const metaChanged =
            src.meta?.icon !== nextMeta.icon ||
            src.meta?.color !== nextMeta.color ||
            src.meta?.dataset_id !== nextMeta.dataset_id;
          const fieldsChanged =
            src.fields.length !== freshFields.length ||
            src.fields.some((f, i) => f.name !== freshFields[i]?.name || f.dataType !== freshFields[i]?.dataType);

          if (!metaChanged && !fieldsChanged) return src;
          changed = true;
          return { ...src, meta: nextMeta, fields: freshFields };
        });

        if (changed) setAttachedSources(updated);
      } catch { /* silent */ }
    })();
  }, [userId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Save/update a query-based dataset
  // When an object_type source's query runs successfully, promote it to a dataset in the sidebar
  const handleSaveDataset = useCallback((ds: DashboardDataset) => {
    const exists = datasets.find(d => d.id === ds.id);
    const nextDatasets = exists ? datasets.map(d => d.id === ds.id ? ds : d) : [...datasets, ds];

    // Promote: if this dataset came from an object_type source, change the source's type to 'dataset'
    // so it moves from OBJECT TYPES group to DATASETS group in the sidebar
    let nextSources = attachedSources;
    if (ds.sourceId) {
      const src = attachedSources.find(s => s.id === ds.sourceId);
      if (src && src.type === 'object_type') {
        nextSources = attachedSources.map(s =>
          s.id === ds.sourceId
            ? { ...s, type: 'dataset' as const, displayName: ds.name, meta: { ...s.meta, promotedFrom: 'object_type' } }
            : s
        );
        setAttachedSources(nextSources);
      }
    }

    setDatasets(nextDatasets);
    setIsCreatingDataset(false);
    setSelectedDatasetId(ds.id);

    queueMicrotask(() => {
      updateDash({ ...dash, datasets: nextDatasets, attachedSources: nextSources, updatedAt: new Date().toISOString() });
    });
  }, [dash, updateDash, datasets, attachedSources]);

  // Auto-create reference datasets when attaching sources
  const createRefDataset = useCallback((src: AttachedSource): DashboardDataset => ({
    id: genId('ref'),
    name: src.displayName || src.name,
    type: 'reference',
    sourceId: src.id,
    sourceType: src.type as any,
    attachedSource: src,
    resultSchema: src.fields.map(f => ({
      name: f.name, type: f.dataType, displayName: f.displayName, role: f.role,
    })),
  }), []);

  // ── Sidebar collapse state ──
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(new Set());
  const toggleSection = useCallback((key: string) => {
    setCollapsedSections(prev => { const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  }, []);

  // ── Active graph sources ──
  // ── AI assistant ──
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);

  // ── Save status ──
  const [saveStatus, setSaveStatus] = useState<'idle' | 'unsaved' | 'saving' | 'saved'>('idle');
  const lastSavedRef = useRef('');

  const getSnapshot = useCallback((d: Dashboard) =>
    JSON.stringify({ w: d.widgets, ds: d.datasets, a: d.attachedSources, d: d.dismissedNodeIds, l: d.layout, n: d.name, desc: d.description, s: d.status, t: d.tags, star: d.starred }),
  []);

  // Set initial snapshot
  useEffect(() => {
    lastSavedRef.current = getSnapshot(dash);
    setSaveStatus('idle');
  }, [dash.fileId]);

  // Track unsaved changes
  useEffect(() => {
    const snap = getSnapshot(dash);
    if (lastSavedRef.current && snap !== lastSavedRef.current) {
      setSaveStatus('unsaved');
    }
  }, [dash, getSnapshot]);

  const handleSave = useCallback(async () => {
    // Merge local state into dash to ensure datasets/sources are current
    const toSave: Dashboard = {
      ...dash,
      datasets,
      attachedSources,
      updatedAt: new Date().toISOString(),
    };
    setSaveStatus('saving');
    try {
      await onSave(toSave);
      setDash(toSave);
      lastSavedRef.current = getSnapshot(toSave);
      setSaveStatus('saved');
      setTimeout(() => setSaveStatus('idle'), 2000);
    } catch {
      setSaveStatus('unsaved');
    }
  }, [dash, datasets, attachedSources, onSave, getSnapshot]);

  // Ctrl+S
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [handleSave]);

  // ── Builder tab state ──
  const [builderTab, setBuilderTab] = useState<'data' | 'page'>('data');

  // ── Data preview state ──
  const [previewSourceId, setPreviewSourceId] = useState<string | null>(null);
  const [snippetPreviewOverride, setSnippetPreviewOverride] = useState<AttachedSource | null>(null);
  const previewSource = snippetPreviewOverride?.id === previewSourceId
    ? snippetPreviewOverride
    : attachedSources.find(s => s.id === previewSourceId) || null;

  const selectPreview = useCallback((id: string) => {
    setPreviewSourceId(id);
    setIsCreatingDataset(false);
    if (snippetPreviewOverride && snippetPreviewOverride.id !== id) setSnippetPreviewOverride(null);

    const src = attachedSources.find(s => s.id === id);
    if (!src) { setSelectedDatasetId(null); return; }

    // For object_type sources: prefer a reference dataset backed by the real
    // dataset (schema from dataset, not twin). Only fall back to a Cypher
    // template when the object_type has no backing dataset_id.
    if (src.type === 'object_type') {
      const existingRef = datasets.find(d => d.type === 'reference' && d.sourceId === id);
      if (existingRef) { setSelectedDatasetId(existingRef.id); return; }

      if (src.meta?.dataset_id) {
        const refDs = createRefDataset(src);
        const next = [...datasets, refDs];
        setDatasets(next);
        setSelectedDatasetId(refDs.id);
        queueMicrotask(() => {
          updateDash({ ...dash, datasets: next, updatedAt: new Date().toISOString() });
        });
        return;
      }

      const existingCypher = datasets.find(d => d.type === 'query' && d.sourceId === id);
      if (existingCypher) {
        setSelectedDatasetId(existingCypher.id);
      } else {
        // Fallback: object_type without a backing dataset → Cypher twin template
        const tpl = generateCypherForSource(src);
        const cypherDs: DashboardDataset = {
          id: genId('qds'),
          name: tpl.suggestedName,
          type: 'query',
          queryLanguage: 'cypher',
          query: tpl.query,
          queryStatus: 'idle',
          sourceId: id,
          resultSchema: [],
        };
        const next = [...datasets, cypherDs];
        setDatasets(next);
        setSelectedDatasetId(cypherDs.id);
        queueMicrotask(() => {
          updateDash({ ...dash, datasets: next, updatedAt: new Date().toISOString() });
        });
      }
      return;
    }

    // For dataset sources: find the corresponding dataset (query or reference)
    // Promoted object_types have a query dataset linked by sourceId
    const queryDs = datasets.find(d => d.type === 'query' && d.sourceId === id);
    if (queryDs) {
      setSelectedDatasetId(queryDs.id);
      return;
    }
    const refDs = datasets.find(d => d.type === 'reference' && d.sourceId === id);
    if (refDs) {
      setSelectedDatasetId(refDs.id);
    } else {
      setSelectedDatasetId(null);
    }
  }, [snippetPreviewOverride, datasets, attachedSources, dash, updateDash]);

  const selectSnippetPreview = useCallback((snippet: any) => {
    const src: AttachedSource = {
      id: snippet.id, type: 'knowledge', name: snippet.name, displayName: snippet.name,
      meta: { folderType: 'knowledge', category: snippet.metadata?.category },
      fields: [],
    };
    setSnippetPreviewOverride(src);
    setPreviewSourceId(snippet.id);
    setSelectedDatasetId(null);      // clear query dataset
    setIsCreatingDataset(false);
  }, []);

  // ─── Real preview data — keyset-paginated (datasets-tab paradigm) ───
  // Datasets can hold millions of rows so we never scan by offset. Each page
  // is fetched via `afterIndex=<row_index>` cursor — O(1) regardless of page
  // depth — and the cursor for the NEXT page is appended to `previewCursorsRef`
  // after every successful response. Prev nav just decrements the page and
  // re-reads the existing cursor for that page.
  //
  // State layout:
  //   • previewPage           — 0-indexed page counter
  //   • previewCursorsRef     — cursor history; previewCursorsRef.current[n]
  //                             is the `afterIndex` needed to fetch page n
  //                             (null = first page). Lives in a ref so cursor
  //                             appends don't retrigger the fetch effect.
  //   • previewLoading        — initial big spinner (first-ever fetch)
  //   • previewLoadingPage    — inline spinner during navigation
  //   • previewHasMore        — gates the Next button; surfaced in footer
  //   • previewTotalRows      — authoritative dataset size; used for total
  //                             pages in PaginationFooter
  const PREVIEW_PAGE_SIZE = 100;
  const [previewRows, setPreviewRows] = useState<Record<string, any>[]>([]);
  const [previewColumns, setPreviewColumns] = useState<{ name: string; type: string }[]>([]);
  const [previewTotalRows, setPreviewTotalRows] = useState(0);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewLoadingPage, setPreviewLoadingPage] = useState(false);
  const [previewPage, setPreviewPage] = useState(0);
  const [previewHasMore, setPreviewHasMore] = useState(false);
  // Cursor history (ref, not state): writes don't trigger the fetch effect,
  // and reads happen inline at fetch time so they always see the latest value.
  const previewCursorsRef = useRef<(number | null)[]>([null]);

  // Reset paging + cursor history whenever the preview source changes.
  // A new source invalidates every cached cursor because row_index ordinals
  // only make sense within a single dataset.
  useEffect(() => {
    setPreviewPage(0);
    previewCursorsRef.current = [null];
  }, [previewSource?.id, previewSource?.type, previewSource?.meta?.dataset_id]);

  useEffect(() => {
    if (!previewSource || !userId) {
      setPreviewRows([]); setPreviewColumns([]); setPreviewTotalRows(0);
      setPreviewHasMore(false);
      return;
    }
    // Resolve the dataset_id to preview: for `dataset` sources that's the
    // source id itself; for `object_type` sources it's the backing dataset
    // (meta.dataset_id). Everything else falls through to the graph/empty
    // preview path.
    const backingDatasetId =
      previewSource.type === 'dataset' ? previewSource.id
      : previewSource.type === 'object_type' ? (previewSource.meta?.dataset_id || null)
      : null;

    if (!backingDatasetId) {
      setPreviewRows([]); setPreviewColumns([]); setPreviewTotalRows(0);
      setPreviewLoading(false); setPreviewLoadingPage(false); setPreviewHasMore(false);
      return;
    }

    let cancelled = false;
    // First fetch of a source → big spinner. Page navigations keep the old
    // rows on screen and only flash the inline indicator.
    const isInitial = previewPage === 0 && previewRows.length === 0;
    if (isInitial) setPreviewLoading(true);
    else setPreviewLoadingPage(true);

    (async () => {
      try {
        const cursor = previewCursorsRef.current[previewPage] ?? null;
        const params = new URLSearchParams({
          datasetId: backingDatasetId,
          rows: 'true',
          pageSize: String(PREVIEW_PAGE_SIZE),
        });
        if (cursor !== null) params.set('afterIndex', String(cursor));

        const resp = await fetch(`/api/datasets?${params.toString()}`);
        if (resp.ok) {
          const data = await resp.json();
          const schemaArr = data.dataset?.schema || [];
          // Unwrap {row_index, data} envelopes into flat row objects while
          // preserving the source ordinal as `_row_index` so the editor can
          // render stable, globally-correct row numbers across pages.
          const rows = (data.rows || []).map((r: any) => {
            if (r && typeof r === 'object' && 'data' in r && 'row_index' in r) {
              return { ...(r.data || {}), _row_index: r.row_index };
            }
            return r;
          });
          if (!cancelled) {
            setPreviewColumns(schemaArr.map((col: any) => ({ name: col.name || col.column_name, type: col.type || col.data_type || 'STRING' })));
            setPreviewRows(rows);
            setPreviewTotalRows(data.totalRows ?? rows.length);
            setPreviewHasMore(!!data.hasMore);
            // Append the cursor for the NEXT page so forward nav stays O(1).
            // Slice to `previewPage + 1` first: if the user navigated back and
            // then forward along a different branch, we discard any stale
            // cursors that came after the current page.
            if (data.hasMore && typeof data.nextCursor === 'number') {
              const history = previewCursorsRef.current;
              if (history[previewPage + 1] !== data.nextCursor) {
                const next = history.slice(0, previewPage + 1);
                next.push(data.nextCursor);
                previewCursorsRef.current = next;
              }
            }
          }
          return;
        }
      } catch (err) {
        console.warn('[DashboardBuilder] Preview fetch failed:', err);
      } finally {
        if (!cancelled) {
          setPreviewLoading(false);
          setPreviewLoadingPage(false);
        }
      }
    })();

    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewSource, userId, previewPage]);

  const handlePreviewPrev = useCallback(() => setPreviewPage(p => Math.max(0, p - 1)), []);
  const handlePreviewNext = useCallback(() => { if (previewHasMore) setPreviewPage(p => p + 1); }, [previewHasMore]);

  // ── Widget helpers ──
  const selectedWidget = dash.widgets.find(w => w.id === selectedWidgetId) || null;

  const addWidget = useCallback((type: WidgetType) => {
    const catalog = WIDGET_CATALOG.find(w => w.type === type);
    const newWidget: DashboardWidget = {
      id: `w-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      type,
      title: catalog?.label || type,
      config: type === 'kpi' ? { value: '0', delta: '0%', deltaDir: 'up' } : { color: '#2d72d2' },
      w: ['table', 'point_map', 'choropleth'].includes(type) ? 12
        : ['line', 'area', 'bar', 'heatmap'].includes(type) ? 6
        : ['kpi', 'text'].includes(type) ? 3
        : 4, // pie, donut, scatter, funnel
      h: ['point_map', 'choropleth'].includes(type) ? 5
        : ['table'].includes(type) ? 4
        : ['kpi'].includes(type) ? 2
        : DEFAULT_WIDGET_H,
    };
    const updated = { ...dash, widgets: [...dash.widgets, newWidget], updatedAt: new Date().toISOString() };
    updateDash(updated);
    setShowWidgetPicker(false);
    setSelectedWidgetId(newWidget.id);
  }, [dash, updateDash]);

  const removeWidget = useCallback((widgetId: string) => {
    const updated = { ...dash, widgets: dash.widgets.filter(w => w.id !== widgetId), updatedAt: new Date().toISOString() };
    updateDash(updated);
    if (selectedWidgetId === widgetId) setSelectedWidgetId(null);
  }, [dash, selectedWidgetId, updateDash]);

  // Update a single widget's properties (used by WidgetConfigPanel)
  const updateWidget = useCallback((widgetId: string, updates: Partial<DashboardWidget>) => {
    const updated = {
      ...dash,
      datasets,
      attachedSources,
      widgets: dash.widgets.map(w => w.id === widgetId ? { ...w, ...updates } : w),
      updatedAt: new Date().toISOString(),
    };
    updateDash(updated);
  }, [dash, datasets, attachedSources, updateDash]);

  // ── Data source attach/detach ──
  const handleAttachSource = useCallback((src: AttachedSource) => {
    // object_types with a backing dataset are treated as references to that
    // dataset — schema comes from the dataset, not the twin. Only fall back
    // to a Cypher/twin query dataset if there is no backing dataset_id.
    const newDs: DashboardDataset = (() => {
      if (src.type === 'object_type' && !src.meta?.dataset_id) {
        const tpl = generateCypherForSource(src);
        return {
          id: genId('qds'),
          name: tpl.suggestedName,
          type: 'query' as const,
          queryLanguage: 'cypher' as const,
          query: tpl.query,
          queryStatus: 'idle' as const,
          sourceId: src.id,
          resultSchema: [],
        };
      }
      return createRefDataset(src);
    })();

    const nextSources = [...attachedSources, src];
    const nextDatasets = [...datasets, newDs];
    setAttachedSources(nextSources);
    setDatasets(nextDatasets);
    setSelectedDatasetId(newDs.id);
    setPreviewSourceId(src.id);

    queueMicrotask(() => {
      updateDash({ ...dash, attachedSources: nextSources, datasets: nextDatasets, updatedAt: new Date().toISOString() });
    });
  }, [dash, updateDash, attachedSources, datasets, createRefDataset]);

  // Batch attach: called from DataSourcePanel onConfirm with all selected sources
  const handleAttachSources = useCallback((sources: AttachedSource[]) => {
    if (sources.length === 0) return;

    const newDatasets: DashboardDataset[] = sources.map(src => {
      if (src.type === 'object_type' && !src.meta?.dataset_id) {
        const tpl = generateCypherForSource(src);
        return {
          id: genId('qds'),
          name: tpl.suggestedName,
          type: 'query' as const,
          queryLanguage: 'cypher' as const,
          query: tpl.query,
          queryStatus: 'idle' as const,
          sourceId: src.id,
          resultSchema: [],
        };
      }
      return createRefDataset(src);
    });

    const nextSources = [...attachedSources, ...sources];
    const nextDatasets = [...datasets, ...newDatasets];

    setAttachedSources(nextSources);
    setDatasets(nextDatasets);
    // Select the last added
    const lastDs = newDatasets[newDatasets.length - 1];
    setSelectedDatasetId(lastDs.id);
    setPreviewSourceId(sources[sources.length - 1].id);

    queueMicrotask(() => {
      updateDash({
        ...dash,
        attachedSources: nextSources,
        datasets: nextDatasets,
        updatedAt: new Date().toISOString(),
      });
    });
  }, [dash, updateDash, attachedSources, datasets, createRefDataset]);

  const handleDetachSource = useCallback((srcId: string) => {
    const nextSources = attachedSources.filter(s => s.id !== srcId);
    const removedDatasetIds = new Set(datasets.filter(d => d.sourceId === srcId).map(d => d.id));
    const nextDatasets = datasets.filter(d => d.sourceId !== srcId);

    setAttachedSources(nextSources);
    setDatasets(nextDatasets);
    if (previewSourceId === srcId) setPreviewSourceId(null);
    if (selectedDatasetId && removedDatasetIds.has(selectedDatasetId)) setSelectedDatasetId(null);

    // Clear widget bindings that pointed to removed datasets
    const nextWidgets = dash.widgets.map(w =>
      w.datasetId && removedDatasetIds.has(w.datasetId)
        ? { ...w, datasetId: undefined, fieldX: undefined, fieldY: undefined, fieldColor: undefined, fieldSize: undefined, fieldTooltip: undefined, fieldLat: undefined, fieldLng: undefined }
        : w
    );

    queueMicrotask(() => {
      updateDash({ ...dash, attachedSources: nextSources, datasets: nextDatasets, widgets: nextWidgets, updatedAt: new Date().toISOString() });
    });
  }, [dash, previewSourceId, selectedDatasetId, updateDash, attachedSources, datasets]);

  // ── AI generation ──
  const handleAiGenerate = useCallback(async () => {
    if (!aiPrompt.trim()) return;
    setAiLoading(true);
    await new Promise(r => setTimeout(r, 1500));
    const prompt = aiPrompt.toLowerCase();
    const generated: DashboardWidget[] = [];
    const uid = () => `w-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    if (prompt.includes('revenue') || prompt.includes('sales') || prompt.includes('financial')) {
      generated.push({ id: uid(), type: 'kpi', title: 'Total Revenue', config: { value: '$2.4M', delta: '+12.5%', deltaDir: 'up' }, w: 1, h: DEFAULT_WIDGET_H });
      generated.push({ id: uid(), type: 'line', title: 'Revenue Trend', config: { color: '#2d72d2' }, w: 2, h: DEFAULT_WIDGET_H });
      generated.push({ id: uid(), type: 'bar', title: 'Revenue by Segment', config: { color: '#238551' }, w: 1, h: DEFAULT_WIDGET_H });
    } else if (prompt.includes('user') || prompt.includes('customer') || prompt.includes('churn')) {
      generated.push({ id: uid(), type: 'kpi', title: 'Active Users', config: { value: '84,293', delta: '+5.2%', deltaDir: 'up' }, w: 1, h: DEFAULT_WIDGET_H });
      generated.push({ id: uid(), type: 'kpi', title: 'Churn Rate', config: { value: '3.1%', delta: '-0.8%', deltaDir: 'down' }, w: 1, h: DEFAULT_WIDGET_H });
      generated.push({ id: uid(), type: 'funnel', title: 'User Journey', config: {}, w: 1, h: DEFAULT_WIDGET_H });
      generated.push({ id: uid(), type: 'area', title: 'User Growth', config: { color: '#7c3aed' }, w: 2, h: DEFAULT_WIDGET_H });
    } else if (prompt.includes('object') || prompt.includes('relationship') || prompt.includes('ontology')) {
      generated.push({ id: uid(), type: 'donut', title: 'Object Distribution', config: { color: '#2d72d2' }, w: 1, h: DEFAULT_WIDGET_H });
      generated.push({ id: uid(), type: 'heatmap', title: 'Relationship Density', config: {}, w: 1, h: DEFAULT_WIDGET_H });
      generated.push({ id: uid(), type: 'table', title: 'Object Types Overview', config: {}, w: 2, h: DEFAULT_WIDGET_H });
    } else {
      generated.push({ id: uid(), type: 'kpi', title: 'Primary Metric', config: { value: '1,234', delta: '+8%', deltaDir: 'up' }, w: 1, h: DEFAULT_WIDGET_H });
      generated.push({ id: uid(), type: 'bar', title: 'Distribution', config: { color: '#2d72d2' }, w: 1, h: DEFAULT_WIDGET_H });
      generated.push({ id: uid(), type: 'line', title: 'Trend Analysis', config: { color: '#238551' }, w: 2, h: DEFAULT_WIDGET_H });
    }

    const updated = { ...dash, widgets: [...dash.widgets, ...generated], updatedAt: new Date().toISOString() };
    updateDash(updated);
    setAiPrompt('');
    setAiLoading(false);
  }, [aiPrompt, dash, updateDash]);

  // ── Layout ──
  // Always 12-column grid (industry standard: Grafana, Databricks, Tableau)
  const cols = 12;

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // RENDER
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  return (
    <div className={styles.builderContainer}>
      {/* ── Top bar: title + actions ── */}
      <div className={styles.builderToolbar}>
        <button className={styles.builderBack} onClick={onBack} title="Back to dashboards">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M10 3L5 8l5 5" /></svg>
        </button>
        <input
          className={styles.builderTitleInput}
          value={dash.name}
          onChange={e => {
            const updated = { ...dash, name: e.target.value };
            updateDash(updated);
          }}
        />
        <div className={styles.builderToolbarSpacer} />

        {/* Save status + button */}
        <button
          onClick={handleSave}
          disabled={saveStatus === 'saving' || saveStatus === 'saved' || saveStatus === 'idle'}
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 6,
            padding: '6px 14px', borderRadius: 4, border: '1px solid var(--ws-border)',
            background: saveStatus === 'unsaved' ? '#2d72d2' : 'var(--ws-bg-elevated)',
            color: saveStatus === 'unsaved' ? '#fff' : 'var(--ws-text-secondary)',
            fontSize: 12.5, fontWeight: 600, cursor: saveStatus === 'unsaved' ? 'pointer' : 'default',
            fontFamily: 'inherit', transition: 'all .15s', opacity: saveStatus === 'idle' ? 0.6 : 1,
          }}
        >
          {saveStatus === 'saving' ? (
            <><svg width="12" height="12" viewBox="0 0 12 12" style={{ animation: 'gpSpin 0.7s linear infinite' }}><circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="7 21" strokeLinecap="round" /></svg> Saving…</>
          ) : saveStatus === 'saved' ? (
            <><svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="#238551" strokeWidth="1.8"><path d="M2.5 6l2.5 2.5L9.5 4" /></svg> Saved</>
          ) : saveStatus === 'unsaved' ? (
            <><svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M6 1v7M3 5l3 3 3-3M2 10h8" /></svg> Save</>
          ) : (
            <><svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M6 1v7M3 5l3 3 3-3M2 10h8" /></svg> Saved</>
          )}
        </button>
        <style>{`@keyframes gpSpin { to { transform: rotate(360deg); } }`}</style>

        <button className={styles.builderAiBtn} onClick={() => { setBuilderTab('page'); setTimeout(() => document.getElementById('ai-prompt-input')?.focus(), 100); }}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M8 1v2M8 13v2M1 8h2M13 8h2M3.05 3.05l1.41 1.41M11.54 11.54l1.41 1.41M3.05 12.95l1.41-1.41M11.54 4.46l1.41-1.41" /><circle cx="8" cy="8" r="3" /></svg>
          AI Assist
        </button>
        <button className={styles.builderPublishBtn}>
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M2 14l12-6L2 2v4.5L10 8 2 9.5z" /></svg>
          Publish
        </button>
      </div>

      {/* ── Tab bar: Data | Page 1 | + ── */}
      <div className={styles.builderTabBar}>
        <button className={`${styles.builderTabBtn} ${builderTab === 'data' ? styles.builderTabBtnActive : ''}`} onClick={() => setBuilderTab('data')}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M2 6h12M2 9h12M6 3v10" /></svg>
          Data
        </button>
        <button className={`${styles.builderTabBtn} ${builderTab === 'page' ? styles.builderTabBtnActive : ''}`} onClick={() => setBuilderTab('page')}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="2" y="2" width="5" height="4" rx="1" /><rect x="9" y="2" width="5" height="6" rx="1" /><rect x="2" y="8" width="5" height="6" rx="1" /><rect x="9" y="10" width="5" height="4" rx="1" /></svg>
          Untitled page
        </button>
        <button className={styles.builderTabBtnAdd} title="Add page">
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M6 1v10M1 6h10" /></svg>
        </button>
      </div>

      {/* ── TAB CONTENT ── */}
      <div className={styles.builderBody}>

        {/* ══════════════════════════════════════════════
            DATA TAB — sidebar + preview area
            ══════════════════════════════════════════════ */}
        {builderTab === 'data' && (
          <>
            {/* Left: Datasets sidebar */}
            <div className={styles.dataSidebar}>
              <div className={styles.dataSidebarHeader}>
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M2 6h12" /></svg>
                <span className={styles.dataSidebarTitle}>Datasets</span>
                <button className={styles.dataSidebarClose} title="Close">
                  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 2l8 8M10 2l-8 8" /></svg>
                </button>
              </div>

              {/* Attached sources list — grouped by type */}
              <div className={styles.dataSidebarList}>
                {(() => {
                  const groups: { key: string; label: string; sources: AttachedSource[] }[] = [
                    { key: 'dataset', label: 'DATASETS', sources: attachedSources.filter(s => s.type === 'dataset') },
                    { key: 'object_type', label: 'OBJECT TYPES', sources: attachedSources.filter(s => s.type === 'object_type') },
                  ];
                  const activeGroups = groups.filter(g => g.sources.length > 0);
                  if (activeGroups.length === 0) return null;
                  return activeGroups.map(group => (
                    <SidebarGroup
                      key={group.key}
                      groupKey={group.key}
                      label={group.label}
                      sources={group.sources}
                      previewSourceId={previewSourceId}
                      userId={userId}
                      onSelect={selectPreview}
                      onSelectSnippet={selectSnippetPreview}
                      onDetach={handleDetachSource}
                      collapsedSections={collapsedSections}
                      toggleSection={toggleSection}
                    />
                  ));
                })()}
              </div>

              {/* Actions */}
              <div className={styles.dataSidebarActions}>

                <button className={styles.dataSidebarActionBtn} onClick={() => { setIsCreatingDataset(true); setPreviewSourceId(null); setSelectedDatasetId(null); }}>
                  <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="2" y="2" width="10" height="10" rx="1.5" /><path d="M5 7h4M7 5v4" /></svg>
                  + Create from SQL
                </button>
                <button className={styles.dataSidebarActionBtn} onClick={() => setShowDataBrowser(true)}>
                  <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M9 2l6.5 3.75v6.5L9 16l-6.5-3.75v-6.5L9 2z" transform="scale(0.78)" /></svg>
                  + Add data source
                </button>
                <button className={styles.dataSidebarActionBtn}>
                  <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M11 2H5a1.5 1.5 0 00-1.5 1.5v9A1.5 1.5 0 005 14h6a1.5 1.5 0 001.5-1.5v-9A1.5 1.5 0 0011 2z" /><path d="M8 5v4M6 7h4" /></svg>
                  Upload file
                </button>
              </div>
            </div>

            {/* Right: Preview area (unified editor model)
                - All source types → DatasetEditorPanel (SQL for datasets, Cypher for graph sources)
                - Knowledge sources → KnowledgePreviewPane (specialized renderer)
                - Creating new → DatasetEditorPanel (empty editor)
                Graph sources no longer use GraphPreview — they auto-generate a Cypher
                projection query and open in the editor, producing tabular output for widgets.
            */}
            {previewSource?.type === 'knowledge' && !isCreatingDataset && !selectedDataset ? (
              /* ── Knowledge sources: specialized renderer ── */
              <div className={styles.dataPreview}>
                <KnowledgePreviewPane source={previewSource} userId={userId} />
              </div>
            ) : (
              /* ── Datasets + SQL/Cypher editor ── */
              <DatasetEditorPanel
                dataset={(() => {
                  if (isCreatingDataset) return null;
                  if (selectedDataset?.type === 'query') return selectedDataset;
                  if (selectedDataset?.type === 'reference') return selectedDataset;
                  if (previewSource) {
                    // Find existing reference dataset for this source
                    const refDs = datasets.find(d => d.type === 'reference' && d.sourceId === previewSource.id);
                    if (refDs) return refDs;
                    return {
                      id: previewSource.id,
                      name: previewSource.displayName,
                      type: 'reference' as const,
                      sourceId: previewSource.id,
                      sourceType: previewSource.type as any,
                      attachedSource: previewSource,
                      resultSchema: previewSource.fields.map(f => ({
                        name: f.name, type: f.dataType, displayName: f.displayName, role: f.role,
                      })),
                    };
                  }
                  return null;
                })()}
                isCreating={isCreatingDataset}
                userId={userId}
                onSaveDataset={handleSaveDataset}
                onCancelCreate={() => { setIsCreatingDataset(false); }}
                previewRows={previewRows}
                previewColumns={previewColumns}
                previewTotalRows={previewTotalRows}
                previewLoading={previewLoading}
                previewPagination={{
                  page: previewPage,
                  pageSize: PREVIEW_PAGE_SIZE,
                  totalRows: previewTotalRows,
                  hasMore: previewHasMore,
                  loading: previewLoadingPage,
                  onPrev: handlePreviewPrev,
                  onNext: handlePreviewNext,
                }}
                autoRun={!!(
                  selectedDataset?.type === 'reference' ||
                  (selectedDataset?.type === 'query' && selectedDataset.queryStatus === 'idle') ||
                  (previewSource?.type === 'dataset' && !isCreatingDataset && !selectedDataset)
                )}
              />
            )}
          </>
        )}

        {/* ══════════════════════════════════════════════
            PAGE TAB — canvas with widgets
            ══════════════════════════════════════════════ */}
        {builderTab === 'page' && (
          <>
            {/* Left: Global filters sidebar */}
            <div className={styles.filterSidebar}>
              <div className={styles.filterSidebarHeader}>
                <span className={styles.filterSidebarTitle}>Global filters</span>
                <button className={styles.filterSidebarAddBtn} title="Add filter">
                  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M6 1v10M1 6h10" /></svg>
                </button>
              </div>
              <div className={styles.filterSidebarEmpty}>No global filters.</div>
            </div>

            {/* Center: Canvas */}
            <CanvasWithGrid
              widgets={dash.widgets}
              datasets={datasets}
              cols={cols}
              selectedWidgetId={selectedWidgetId}
              userId={userId}
              onSelectWidget={setSelectedWidgetId}
              onRemoveWidget={removeWidget}
              onLayoutChange={(nextWidgets: DashboardWidget[]) => updateDash({ ...dash, datasets, attachedSources, widgets: nextWidgets, updatedAt: new Date().toISOString() })}
              onShowWidgetPicker={() => setShowWidgetPicker(true)}
              addWidget={addWidget}
            />

            {/* Right: Config panel */}
            {selectedWidget ? (
              <WidgetConfigPanel
                widget={selectedWidget}
                datasets={datasets}
                layoutCols={cols}
                onUpdateWidget={(updates) => updateWidget(selectedWidget.id, updates)}
                onClose={() => setSelectedWidgetId(null)}
              />
            ) : (
              <div className={styles.configPanelHint}>
                <span style={{ fontSize: 12, color: 'var(--ws-text-quaternary)' }}>Select a widget to configure</span>
              </div>
            )}
          </>
        )}
      </div>

      {/* ── Data browser modal ── */}
      {showDataBrowser && (
        <div className={styles.modalOverlay} onClick={e => { if (e.target === e.currentTarget) setShowDataBrowser(false); }}>
          <div className={styles.modal} style={{ width: 780, maxHeight: '80vh', display: 'flex', flexDirection: 'column' }}>
            <DataSourcePanel
              userId={userId}
              attachedSources={attachedSources}
              onConfirm={sources => {
                handleAttachSources(sources);
                setShowDataBrowser(false);
              }}
              onCancel={() => setShowDataBrowser(false)}
            />
          </div>
        </div>
      )}

      {/* Widget picker modal */}
      {showWidgetPicker && (
        <div className={styles.modalOverlay} onClick={e => { if (e.target === e.currentTarget) setShowWidgetPicker(false); }}>
          <div className={styles.modal} style={{ width: 520 }}>
            <div className={styles.modalHeader}><h3 className={styles.modalTitle}>Add widget</h3></div>
            <div className={styles.modalBody}>
              <div className={styles.widgetPicker}>
                {WIDGET_CATALOG.map(w => (
                  <button key={w.type} className={styles.widgetPickerItem} onClick={() => addWidget(w.type)}>
                    <WidgetIcon type={w.type} size={24} color="#2d72d2" />
                    <span className={styles.widgetPickerItemLabel}>{w.label}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className={styles.modalFooter}>
              <button className={styles.modalCancelBtn} onClick={() => setShowWidgetPicker(false)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
