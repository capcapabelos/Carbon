// components/workspace/tabs/dashboards/DashboardTab.tsx — v1.1
/**
 * Dashboard Tab — Full Dashboard Builder
 *
 * v1.1: Data Source Panel integration
 *   - Replaced hardcoded sidebar data sources with DataSourcePanel
 *   - attachedSources state + selectedSourceId for widget↔data binding
 *   - Config panel reads attached source fields for dropdowns
 *   - Widget config stores sourceId + fieldKey for data binding
 *
 * v1.0: Initial release
 *   - Dashboard listing (grid + list view)
 *   - Dashboard builder with drag-and-drop widget canvas
 *   - AI-assisted dashboard authoring (uses platform's fine-tuned models + semantic model)
 *   - Widget types: KPI, Bar, Line, Area, Pie, Scatter, Table, Heatmap, Sankey, Funnel, Text
 *   - Connects to platform's object types, relationships, and semantic model
 *   - Session persistence for navigation state
 *
 * Top tabs: All Dashboards | Templates | Shared with you
 * When a dashboard is selected → shows DashboardBuilder
 */

'use client';

import React, {
  useState, useCallback, useEffect, useRef, useMemo,
} from 'react';
import { useUser } from '@clerk/nextjs';
import { useWorkspace } from '../../WorkspaceShell';
import styles from './dashboards.module.css';
import { DataSourcePanel, type AttachedSource, type SourceField } from './data';
import GraphPreview from './data/GraphPreview';

// ============================================================================
// TYPES
// ============================================================================

type TopTab = 'all' | 'templates' | 'shared';
type FilterTab = 'recents' | 'favorites' | 'all';
type ViewMode = 'grid' | 'list';

type WidgetType =
  | 'kpi' | 'bar' | 'line' | 'area' | 'pie' | 'scatter'
  | 'table' | 'heatmap' | 'funnel' | 'text' | 'donut';

interface DashboardWidget {
  id: string;
  type: WidgetType;
  title: string;
  config: Record<string, any>;
  w: number; // grid columns
  h: number; // grid rows
  sourceId?: string;           // attached data source id
  fieldX?: string;             // x-axis / category field key
  fieldY?: string;             // y-axis / measure field key
  aggregation?: string;        // Sum | Avg | Count | Min | Max
}

interface Dashboard {
  id: string;
  name: string;
  description: string;
  status: 'draft' | 'published' | 'archived';
  widgets: DashboardWidget[];
  attachedSources: AttachedSource[];   // persisted data bindings
  layout: string; // '2x2' | '3col' | '1col' | 'freeform'
  createdAt: string;
  updatedAt: string;
  starred: boolean;
  tags: string[];
}

// ============================================================================
// SESSION PERSISTENCE
// ============================================================================

const DASH_SESSION_KEY = 'dashboards_tab_nav';

interface DashNavState {
  topTab: TopTab;
  selectedDashboardId: string | null;
  viewMode: ViewMode;
}

function saveDashNav(state: DashNavState) {
  try { sessionStorage.setItem(DASH_SESSION_KEY, JSON.stringify(state)); } catch {}
}

function restoreDashNav(): DashNavState | null {
  try {
    const raw = sessionStorage.getItem(DASH_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.topTab === 'string') return parsed;
  } catch {}
  return null;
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
  { type: 'funnel',  label: 'Funnel',         desc: 'Stage progression',        icon: 'funnel' },
  { type: 'text',    label: 'Rich Text',      desc: 'Markdown / annotation',    icon: 'text' },
];

const TEMPLATES: Dashboard[] = [
  {
    id: 'tpl-executive', name: 'Executive Summary', description: 'High-level KPIs with trend lines and key metrics',
    status: 'published', starred: false, tags: ['template'],
    layout: '3col', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    attachedSources: [],
    widgets: [
      { id: 'w1', type: 'kpi', title: 'Total Revenue', config: { value: '$2.4M', delta: '+12.5%', deltaDir: 'up' }, w: 1, h: 1 },
      { id: 'w2', type: 'kpi', title: 'Active Users', config: { value: '84,293', delta: '+5.2%', deltaDir: 'up' }, w: 1, h: 1 },
      { id: 'w3', type: 'kpi', title: 'Churn Rate', config: { value: '3.1%', delta: '-0.8%', deltaDir: 'down' }, w: 1, h: 1 },
      { id: 'w4', type: 'line', title: 'Revenue Trend', config: { color: '#2d72d2' }, w: 2, h: 1 },
      { id: 'w5', type: 'bar', title: 'Revenue by Segment', config: { color: '#238551' }, w: 1, h: 1 },
    ],
  },
  {
    id: 'tpl-ops', name: 'Operations Monitor', description: 'Real-time system metrics and pipeline health',
    status: 'published', starred: false, tags: ['template'],
    layout: '2x2', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    attachedSources: [],
    widgets: [
      { id: 'w1', type: 'kpi', title: 'Pipeline Uptime', config: { value: '99.7%', delta: '+0.2%', deltaDir: 'up' }, w: 1, h: 1 },
      { id: 'w2', type: 'kpi', title: 'Avg Latency', config: { value: '142ms', delta: '-18ms', deltaDir: 'down' }, w: 1, h: 1 },
      { id: 'w3', type: 'area', title: 'Throughput (24h)', config: { color: '#7c3aed' }, w: 2, h: 1 },
      { id: 'w4', type: 'table', title: 'Recent Errors', config: {}, w: 2, h: 1 },
    ],
  },
  {
    id: 'tpl-analytics', name: 'Data Analytics', description: 'Deep dive into object relationships and patterns',
    status: 'published', starred: false, tags: ['template'],
    layout: '3col', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    attachedSources: [],
    widgets: [
      { id: 'w1', type: 'donut', title: 'Object Distribution', config: { color: '#2d72d2' }, w: 1, h: 1 },
      { id: 'w2', type: 'scatter', title: 'Correlation Matrix', config: { color: '#f59e0b' }, w: 2, h: 1 },
      { id: 'w3', type: 'heatmap', title: 'Relationship Density', config: { color: '#ef4444' }, w: 2, h: 1 },
      { id: 'w4', type: 'funnel', title: 'Processing Pipeline', config: {}, w: 1, h: 1 },
    ],
  },
  {
    id: 'tpl-blank', name: 'Blank Canvas', description: 'Start from scratch with a blank dashboard',
    status: 'draft', starred: false, tags: ['template'],
    layout: '2x2', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    attachedSources: [],
    widgets: [],
  },
];

// Seed some demo dashboards
const SEED_DASHBOARDS: Dashboard[] = [];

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
    case 'text': return <svg style={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="1.4"><path d="M4 4h10M9 4v10M6 14h6" strokeLinecap="round" /></svg>;
    default: return <svg style={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="1.4"><rect x="2" y="2" width="14" height="14" rx="2" /></svg>;
  }
}

function DashboardIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4">
      <rect x="2" y="2" width="7" height="5" rx="1.5" />
      <rect x="11" y="2" width="7" height="8" rx="1.5" />
      <rect x="2" y="9" width="7" height="9" rx="1.5" />
      <rect x="11" y="12" width="7" height="6" rx="1.5" />
    </svg>
  );
}

// ============================================================================
// MOCK CHART RENDERERS
// ============================================================================

function MockBarChart({ color = '#2d72d2' }: { color?: string }) {
  const bars = [65, 40, 80, 55, 90, 70, 45, 85, 60, 75];
  return (
    <div className={styles.chartBars}>
      {bars.map((h, i) => (
        <div key={i} className={styles.chartBar} style={{ height: `${h}%`, background: color, opacity: 0.3 + (h / 130) }} />
      ))}
    </div>
  );
}

function MockLineChart({ color = '#2d72d2' }: { color?: string }) {
  const points = [20, 35, 28, 45, 40, 55, 50, 65, 58, 72, 68, 80];
  const w = 100, h = 100;
  const path = points.map((p, i) => `${(i / (points.length - 1)) * w},${h - p}`).join(' ');
  return (
    <div className={styles.chartLine}>
      <svg className={styles.chartLineSvg} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none">
        <polyline points={path} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <polyline points={`0,${h} ${path} ${w},${h}`} fill={color} opacity="0.08" />
      </svg>
    </div>
  );
}

function MockAreaChart({ color = '#7c3aed' }: { color?: string }) {
  const points = [30, 45, 35, 60, 50, 70, 55, 75, 65, 80, 70, 85];
  const w = 100, h = 100;
  const path = points.map((p, i) => `${(i / (points.length - 1)) * w},${h - p}`).join(' ');
  return (
    <div className={styles.chartLine}>
      <svg className={styles.chartLineSvg} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none">
        <polyline points={`0,${h} ${path} ${w},${h}`} fill={color} opacity="0.15" />
        <polyline points={path} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

function MockKpi({ value, label, delta, deltaDir }: { value: string; label: string; delta?: string; deltaDir?: 'up' | 'down' }) {
  return (
    <div className={styles.chartKpi}>
      <div className={styles.chartKpiValue}>{value}</div>
      <div className={styles.chartKpiLabel}>{label}</div>
      {delta && (
        <div className={`${styles.chartKpiDelta} ${deltaDir === 'up' ? styles.chartKpiDeltaUp : styles.chartKpiDeltaDown}`}>
          {deltaDir === 'up' ? '↑' : '↓'} {delta}
        </div>
      )}
    </div>
  );
}

function MockPieChart({ color = '#2d72d2' }: { color?: string }) {
  return (
    <svg className={styles.chartPie} viewBox="0 0 100 100">
      <circle cx="50" cy="50" r="40" fill="none" stroke={color} strokeWidth="20" strokeDasharray="75 176" opacity="0.8" transform="rotate(-90 50 50)" />
      <circle cx="50" cy="50" r="40" fill="none" stroke="#238551" strokeWidth="20" strokeDasharray="50 201" strokeDashoffset="-75" opacity="0.6" transform="rotate(-90 50 50)" />
      <circle cx="50" cy="50" r="40" fill="none" stroke="#f59e0b" strokeWidth="20" strokeDasharray="40 211" strokeDashoffset="-125" opacity="0.5" transform="rotate(-90 50 50)" />
      <circle cx="50" cy="50" r="40" fill="none" stroke="#ef4444" strokeWidth="20" strokeDasharray="86 165" strokeDashoffset="-165" opacity="0.4" transform="rotate(-90 50 50)" />
    </svg>
  );
}

function MockDonutChart({ color = '#2d72d2' }: { color?: string }) {
  return (
    <svg className={styles.chartPie} viewBox="0 0 100 100">
      <circle cx="50" cy="50" r="35" fill="none" stroke={color} strokeWidth="12" strokeDasharray="70 150" opacity="0.8" transform="rotate(-90 50 50)" />
      <circle cx="50" cy="50" r="35" fill="none" stroke="#238551" strokeWidth="12" strokeDasharray="45 175" strokeDashoffset="-70" opacity="0.6" transform="rotate(-90 50 50)" />
      <circle cx="50" cy="50" r="35" fill="none" stroke="#f59e0b" strokeWidth="12" strokeDasharray="35 185" strokeDashoffset="-115" opacity="0.5" transform="rotate(-90 50 50)" />
      <circle cx="50" cy="50" r="35" fill="none" stroke="#ef4444" strokeWidth="12" strokeDasharray="70 150" strokeDashoffset="-150" opacity="0.4" transform="rotate(-90 50 50)" />
      <text x="50" y="52" textAnchor="middle" fontSize="14" fontWeight="700" fill="var(--ws-text)" dominantBaseline="central">68%</text>
    </svg>
  );
}

function MockScatterPlot({ color = '#f59e0b' }: { color?: string }) {
  const dots = [[15,70],[25,50],[35,80],[45,35],[55,60],[65,40],[75,70],[85,25],[30,30],[60,55],[80,45],[20,60]];
  return (
    <div className={styles.chartLine}>
      <svg className={styles.chartLineSvg} viewBox="0 0 100 100" preserveAspectRatio="none">
        {dots.map(([x,y], i) => <circle key={i} cx={x} cy={100 - y} r="3" fill={color} opacity={0.4 + Math.random() * 0.5} />)}
      </svg>
    </div>
  );
}

function MockHeatmap() {
  const cells: number[][] = [];
  for (let r = 0; r < 5; r++) { cells.push([]); for (let c = 0; c < 8; c++) cells[r].push(Math.random()); }
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(8, 1fr)', gap: 2, width: '100%', height: '100%', padding: 4 }}>
      {cells.flat().map((v, i) => (
        <div key={i} style={{ borderRadius: 2, background: `rgba(45, 114, 210, ${0.1 + v * 0.7})` }} />
      ))}
    </div>
  );
}

function MockFunnel() {
  const stages = [{ w: 100, label: 'Visits', val: '10K' }, { w: 72, label: 'Signups', val: '7.2K' }, { w: 45, label: 'Active', val: '4.5K' }, { w: 22, label: 'Paid', val: '2.2K' }];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, width: '100%', padding: '8px 0', alignItems: 'center' }}>
      {stages.map((s, i) => (
        <div key={i} style={{ width: `${s.w}%`, height: 24, borderRadius: 3, background: `rgba(45, 114, 210, ${0.2 + (1 - i / stages.length) * 0.5})`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, fontWeight: 600, color: 'var(--ws-text-secondary)', gap: 4, transition: 'all .3s ease' }}>
          <span>{s.label}</span>
          <span style={{ opacity: 0.6 }}>{s.val}</span>
        </div>
      ))}
    </div>
  );
}

function MockTable() {
  const rows = [
    ['Customer A', 'Enterprise', '$142,000', '+8.2%'],
    ['Customer B', 'Mid-market', '$98,500', '+3.1%'],
    ['Customer C', 'SMB', '$54,200', '-1.4%'],
    ['Customer D', 'Enterprise', '$210,800', '+15.6%'],
  ];
  return (
    <table className={styles.chartTable}>
      <thead><tr><th>Name</th><th>Segment</th><th>Revenue</th><th>Growth</th></tr></thead>
      <tbody>
        {rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}
      </tbody>
    </table>
  );
}

function renderWidget(widget: DashboardWidget) {
  switch (widget.type) {
    case 'kpi': return <MockKpi value={widget.config.value || '—'} label={widget.title} delta={widget.config.delta} deltaDir={widget.config.deltaDir} />;
    case 'bar': return <MockBarChart color={widget.config.color} />;
    case 'line': return <MockLineChart color={widget.config.color} />;
    case 'area': return <MockAreaChart color={widget.config.color} />;
    case 'pie': return <MockPieChart color={widget.config.color} />;
    case 'donut': return <MockDonutChart color={widget.config.color} />;
    case 'scatter': return <MockScatterPlot color={widget.config.color} />;
    case 'table': return <MockTable />;
    case 'heatmap': return <MockHeatmap />;
    case 'funnel': return <MockFunnel />;
    case 'text': return <div style={{ fontSize: 13, color: 'var(--ws-text-secondary)', lineHeight: 1.6, textAlign: 'left', width: '100%' }}>{widget.config.content || 'Click to edit text content…'}</div>;
    default: return <div style={{ color: 'var(--ws-text-tertiary)', fontSize: 13 }}>Unknown widget</div>;
  }
}

// ============================================================================
// MINI PREVIEW (for card thumbnails)
// ============================================================================

function DashCardPreview({ widgets }: { widgets: DashboardWidget[] }) {
  if (widgets.length === 0) {
    return (
      <div className={styles.dashCardPreview}>
        <svg width="32" height="32" viewBox="0 0 32 32" fill="none" stroke="var(--ws-text-quaternary)" strokeWidth="1.2">
          <rect x="3" y="3" width="11" height="8" rx="2" /><rect x="18" y="3" width="11" height="12" rx="2" />
          <rect x="3" y="14" width="11" height="15" rx="2" /><rect x="18" y="18" width="11" height="11" rx="2" />
        </svg>
      </div>
    );
  }
  return (
    <div className={styles.dashCardPreview}>
      <div className={styles.dashCardPreviewGrid}>
        {widgets.slice(0, 4).map((w, i) => (
          <div key={i} className={styles.dashCardMiniChart}>
            {w.type === 'kpi' && <span className={styles.dashCardMiniKpi}>{w.config.value || '—'}</span>}
            {w.type === 'bar' && [60,40,80,55,70].map((h, j) => <div key={j} className={styles.dashCardMiniBar} style={{ height: `${h}%` }} />)}
            {(w.type === 'line' || w.type === 'area') && (
              <svg width="100%" height="100%" viewBox="0 0 60 30" preserveAspectRatio="none">
                <polyline points="0,25 10,18 20,22 30,12 40,15 50,8 60,10" fill="none" stroke="#2d72d2" strokeWidth="1.5" opacity=".5" />
              </svg>
            )}
            {(w.type === 'pie' || w.type === 'donut') && (
              <svg width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="none" stroke="#2d72d2" strokeWidth="4" strokeDasharray="15 35" opacity=".5" transform="rotate(-90 12 12)" /><circle cx="12" cy="12" r="8" fill="none" stroke="#238551" strokeWidth="4" strokeDasharray="12 38" strokeDashoffset="-15" opacity=".4" transform="rotate(-90 12 12)" /></svg>
            )}
            {(w.type === 'table' || w.type === 'heatmap' || w.type === 'funnel' || w.type === 'scatter' || w.type === 'text') && (
              <WidgetIcon type={w.type} size={16} color="var(--ws-text-quaternary)" />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

// ============================================================================
// DATA TAB HELPERS
// ============================================================================

function SourceCategoryIcon({ type, size = 16 }: { type: string; size?: number }) {
  const s = { width: size, height: size, flexShrink: 0 as const };
  switch (type) {
    case 'dataset': return <svg style={s} viewBox="0 0 18 18" fill="none" stroke="#2d72d2" strokeWidth="1.4"><rect x="2" y="3" width="14" height="12" rx="2" /><path d="M2 7h14M2 11h14M7 3v12" /></svg>;
    case 'object_type': return <svg style={s} viewBox="0 0 18 18" fill="none" stroke="#2d72d2" strokeWidth="1.4"><path d="M9 2l6.5 3.75v6.5L9 16l-6.5-3.75v-6.5L9 2z" /></svg>;
    case 'objects': return <svg style={s} viewBox="0 0 18 18" fill="none"><circle cx="9" cy="9" r="5" fill="#06B6D4" fillOpacity=".15" stroke="#06B6D4" strokeWidth="1.4" /><circle cx="9" cy="9" r="2" fill="#06B6D4" /></svg>;
    case 'link_type': return <svg style={s} viewBox="0 0 18 18" fill="none" stroke="#7c3aed" strokeWidth="1.4"><path d="M7.5 10.5a3 3 0 004.24 0l2.12-2.12a3 3 0 00-4.24-4.24l-1.06 1.06" /><path d="M10.5 7.5a3 3 0 00-4.24 0L4.14 9.62a3 3 0 004.24 4.24l1.06-1.06" /></svg>;
    case 'knowledge': return <svg style={{ ...s, color: '#d4a82a' }} viewBox="0 0 18 18" fill="currentColor"><path d="M2 4a1 1 0 011-1h4.5l1.5 1.5H15a1 1 0 011 1V14a1 1 0 01-1 1H3a1 1 0 01-1-1V4z" /></svg>;
    case 'twin_graph': return <svg style={s} viewBox="0 0 18 18" fill="none" stroke="#c82d2d" strokeWidth="1.4"><circle cx="9" cy="9" r="6" /><circle cx="9" cy="9" r="2" fill="#c82d2d" fillOpacity=".15" /></svg>;
    default: return <svg style={s} viewBox="0 0 18 18" fill="none" stroke="var(--ws-text-tertiary)" strokeWidth="1.4"><rect x="3" y="3" width="12" height="12" rx="2" /></svg>;
  }
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function DashboardTab() {
  const { user, isLoaded } = useUser();
  const userId = user?.id || '';
  const { trackRecent } = useWorkspace();

  const savedNav = useRef(restoreDashNav());

  const [topTab, setTopTab] = useState<TopTab>(savedNav.current?.topTab || 'all');
  const [viewMode, setViewMode] = useState<ViewMode>(savedNav.current?.viewMode || 'grid');
  const [filterTab, setFilterTab] = useState<FilterTab>('recents');
  const [searchQuery, setSearchQuery] = useState('');
  const [dashboards, setDashboards] = useState<Dashboard[]>(SEED_DASHBOARDS);
  const [selectedDashboard, setSelectedDashboard] = useState<Dashboard | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showWidgetPicker, setShowWidgetPicker] = useState(false);
  const [selectedWidgetId, setSelectedWidgetId] = useState<string | null>(null);

  // Data source state
  const [attachedSources, setAttachedSources] = useState<AttachedSource[]>([]);
  const [selectedSourceId, setSelectedSourceId] = useState<string | null>(null);
  const [showDataBrowser, setShowDataBrowser] = useState(false);

  // Create modal state
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [selectedTemplate, setSelectedTemplate] = useState<string>('tpl-blank');

  // AI assistant
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);

  // Restore session
  const pendingDashId = useRef(savedNav.current?.selectedDashboardId || null);

  useEffect(() => {
    saveDashNav({ topTab, selectedDashboardId: selectedDashboard?.id || null, viewMode });
  }, [topTab, selectedDashboard, viewMode]);

  useEffect(() => {
    if (pendingDashId.current && dashboards.length > 0) {
      const found = dashboards.find(d => d.id === pendingDashId.current);
      if (found) setSelectedDashboard(found);
      pendingDashId.current = null;
    }
  }, [dashboards]);

  const selectDashboard = useCallback((dash: Dashboard) => {
    setSelectedDashboard(dash);
    setAttachedSources(dash.attachedSources || []);
    trackRecent({
      key: `dashboard:${dash.id}`, iconType: 'graph', label: dash.name,
      path: `Dashboards > ${dash.name}`, color: '#2d72d2',
      nav: { viewType: 'dashboards' as any, viewLabel: 'Dashboards', deepState: { dashboardId: dash.id } },
    });
  }, [trackRecent]);

  const handleCreate = useCallback(() => {
    if (!newName.trim()) return;
    const tpl = TEMPLATES.find(t => t.id === selectedTemplate);
    const newDash: Dashboard = {
      id: `dash-${Date.now()}`,
      name: newName.trim(),
      description: newDesc.trim(),
      status: 'draft',
      widgets: tpl ? [...tpl.widgets.map(w => ({ ...w, id: `w-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` }))] : [],
      attachedSources: [],
      layout: tpl?.layout || '2x2',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      starred: false,
      tags: [],
    };
    setDashboards(prev => [newDash, ...prev]);
    setShowCreateModal(false);
    setNewName(''); setNewDesc(''); setSelectedTemplate('tpl-blank');
    setSelectedDashboard(newDash);
  }, [newName, newDesc, selectedTemplate]);

  const addWidget = useCallback((type: WidgetType) => {
    if (!selectedDashboard) return;
    const catalog = WIDGET_CATALOG.find(w => w.type === type);
    const newWidget: DashboardWidget = {
      id: `w-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      type,
      title: catalog?.label || type,
      config: type === 'kpi' ? { value: '0', delta: '0%', deltaDir: 'up' } : { color: '#2d72d2' },
      w: type === 'table' || type === 'line' || type === 'area' ? 2 : 1,
      h: 1,
    };
    const updated = { ...selectedDashboard, widgets: [...selectedDashboard.widgets, newWidget], updatedAt: new Date().toISOString() };
    setSelectedDashboard(updated);
    setDashboards(prev => prev.map(d => d.id === updated.id ? updated : d));
    setShowWidgetPicker(false);
    setSelectedWidgetId(newWidget.id);
  }, [selectedDashboard]);

  const removeWidget = useCallback((widgetId: string) => {
    if (!selectedDashboard) return;
    const updated = { ...selectedDashboard, widgets: selectedDashboard.widgets.filter(w => w.id !== widgetId), updatedAt: new Date().toISOString() };
    setSelectedDashboard(updated);
    setDashboards(prev => prev.map(d => d.id === updated.id ? updated : d));
    if (selectedWidgetId === widgetId) setSelectedWidgetId(null);
  }, [selectedDashboard, selectedWidgetId]);

  const handleAiGenerate = useCallback(async () => {
    if (!aiPrompt.trim() || !selectedDashboard) return;
    setAiLoading(true);
    // Simulate AI generating widgets based on prompt
    // In production: call your fine-tuned model endpoint via /api/ai/dashboard-generate
    await new Promise(r => setTimeout(r, 1500));
    const prompt = aiPrompt.toLowerCase();
    const generated: DashboardWidget[] = [];
    const uid = () => `w-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    if (prompt.includes('revenue') || prompt.includes('sales') || prompt.includes('financial')) {
      generated.push({ id: uid(), type: 'kpi', title: 'Total Revenue', config: { value: '$2.4M', delta: '+12.5%', deltaDir: 'up' }, w: 1, h: 1 });
      generated.push({ id: uid(), type: 'line', title: 'Revenue Trend', config: { color: '#2d72d2' }, w: 2, h: 1 });
      generated.push({ id: uid(), type: 'bar', title: 'Revenue by Segment', config: { color: '#238551' }, w: 1, h: 1 });
    } else if (prompt.includes('user') || prompt.includes('customer') || prompt.includes('churn')) {
      generated.push({ id: uid(), type: 'kpi', title: 'Active Users', config: { value: '84,293', delta: '+5.2%', deltaDir: 'up' }, w: 1, h: 1 });
      generated.push({ id: uid(), type: 'kpi', title: 'Churn Rate', config: { value: '3.1%', delta: '-0.8%', deltaDir: 'down' }, w: 1, h: 1 });
      generated.push({ id: uid(), type: 'funnel', title: 'User Journey', config: {}, w: 1, h: 1 });
      generated.push({ id: uid(), type: 'area', title: 'User Growth', config: { color: '#7c3aed' }, w: 2, h: 1 });
    } else if (prompt.includes('object') || prompt.includes('relationship') || prompt.includes('ontology')) {
      generated.push({ id: uid(), type: 'donut', title: 'Object Distribution', config: { color: '#2d72d2' }, w: 1, h: 1 });
      generated.push({ id: uid(), type: 'heatmap', title: 'Relationship Density', config: {}, w: 1, h: 1 });
      generated.push({ id: uid(), type: 'table', title: 'Object Types Overview', config: {}, w: 2, h: 1 });
    } else {
      generated.push({ id: uid(), type: 'kpi', title: 'Primary Metric', config: { value: '1,234', delta: '+8%', deltaDir: 'up' }, w: 1, h: 1 });
      generated.push({ id: uid(), type: 'bar', title: 'Distribution', config: { color: '#2d72d2' }, w: 1, h: 1 });
      generated.push({ id: uid(), type: 'line', title: 'Trend Analysis', config: { color: '#238551' }, w: 2, h: 1 });
    }

    const updated = { ...selectedDashboard, widgets: [...selectedDashboard.widgets, ...generated], updatedAt: new Date().toISOString() };
    setSelectedDashboard(updated);
    setDashboards(prev => prev.map(d => d.id === updated.id ? updated : d));
    setAiPrompt('');
    setAiLoading(false);
  }, [aiPrompt, selectedDashboard]);

  const selectedWidget = selectedDashboard?.widgets.find(w => w.id === selectedWidgetId) || null;

  // ── Data source attach/detach (syncs back to dashboard) ──
  const handleAttachSource = useCallback((src: AttachedSource) => {
    setAttachedSources(prev => {
      const next = [...prev, src];
      if (selectedDashboard) {
        const updated = { ...selectedDashboard, attachedSources: next };
        setSelectedDashboard(updated);
        setDashboards(p => p.map(d => d.id === updated.id ? updated : d));
      }
      return next;
    });
  }, [selectedDashboard]);

  const handleDetachSource = useCallback((srcId: string) => {
    setAttachedSources(prev => {
      const next = prev.filter(s => s.id !== srcId);
      if (selectedDashboard) {
        const updated = { ...selectedDashboard, attachedSources: next };
        setSelectedDashboard(updated);
        setDashboards(p => p.map(d => d.id === updated.id ? updated : d));
      }
      return next;
    });
    if (selectedSourceId === srcId) setSelectedSourceId(null);
  }, [selectedDashboard, selectedSourceId]);

  // Currently selected source's fields for config panel dropdowns
  const selectedSource = useMemo(() => {
    if (!selectedWidget?.sourceId) return null;
    return attachedSources.find(s => s.id === selectedWidget.sourceId) || null;
  }, [selectedWidget, attachedSources]);

  const measureFields = useMemo(() => selectedSource?.fields.filter(f => f.role === 'measure') || [], [selectedSource]);
  const dimensionFields = useMemo(() => selectedSource?.fields.filter(f => f.role === 'dimension') || [], [selectedSource]);
  const temporalFields = useMemo(() => selectedSource?.fields.filter(f => f.role === 'temporal') || [], [selectedSource]);

  const filtered = useMemo(() => {
    let list = dashboards;
    if (filterTab === 'favorites') list = list.filter(d => d.starred);
    if (searchQuery.trim()) list = list.filter(d => d.name.toLowerCase().includes(searchQuery.toLowerCase()));
    return list;
  }, [dashboards, filterTab, searchQuery]);

  const getLayoutCols = (layout: string) => {
    switch (layout) {
      case '3col': return 3;
      case '1col': return 1;
      default: return 2;
    }
  };

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // BUILDER VIEW — Databricks-style tabs: Data | Filter | Page 1 | +
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  // Builder inner tab: 'data' | 'page'
  const [builderTab, setBuilderTab] = useState<'data' | 'page'>('data');
  // Currently previewing source in data tab
  const [previewSourceId, setPreviewSourceId] = useState<string | null>(null);
  const previewSource = attachedSources.find(s => s.id === previewSourceId) || null;

  // Real preview data fetched from API
  const [previewRows, setPreviewRows] = useState<Record<string, any>[]>([]);
  const [previewColumns, setPreviewColumns] = useState<{ name: string; type: string }[]>([]);
  const [previewTotalRows, setPreviewTotalRows] = useState(0);
  const [previewLoading, setPreviewLoading] = useState(false);

  // Fetch real preview rows when source changes
  // Uses the SAME endpoints that Data Connection / ExploreSource uses
  useEffect(() => {
    if (!previewSource || !userId) {
      setPreviewRows([]); setPreviewColumns([]); setPreviewTotalRows(0);
      return;
    }

    let cancelled = false;
    setPreviewLoading(true);
    setPreviewRows([]); setPreviewColumns([]); setPreviewTotalRows(0);

    (async () => {
      try {
        // ── DATASETS: use /api/datasets?datasetId=X&rows=true (same as ExploreSource fallback) ──
        if (previewSource.type === 'dataset') {
          const resp = await fetch(`/api/datasets?userId=${userId}&datasetId=${previewSource.id}&rows=true&pageSize=100`);
          if (resp.ok) {
            const data = await resp.json();
            const schemaArr = data.dataset?.schema || [];
            const rows = (data.rows || []).map((r: any) => r.data || r);
            if (!cancelled) {
              setPreviewColumns(schemaArr.map((col: any) => ({ name: col.name || col.column_name, type: col.type || col.data_type || 'STRING' })));
              setPreviewRows(rows);
              setPreviewTotalRows(data.totalRows || rows.length);
            }
            return;
          }
        }

        // ── OBJECT TYPES: fetch objects of this type + property schema ──
        if (previewSource.type === 'object_type') {
          // Get property definitions (column schema)
          const propsResp = await fetch(`/api/dashboards/data?userId=${userId}&source=preview&id=${previewSource.id}&type=object_type&limit=50`);
          if (propsResp.ok) {
            const data = await propsResp.json();
            if (!cancelled) {
              setPreviewColumns((data.columns || []).map((c: string) => ({ name: c, type: 'TEXT' })));
              setPreviewRows(data.rows || []);
              setPreviewTotalRows(data.rows?.length || 0);
            }
            return;
          }
        }

        // ── OBJECTS (single): show its properties as a table row ──
        if (previewSource.type === 'objects') {
          const resp = await fetch(`/api/dashboards/data?userId=${userId}&source=preview&id=${previewSource.id}&type=objects&limit=1`);
          if (resp.ok) {
            const data = await resp.json();
            if (!cancelled) {
              setPreviewColumns((data.columns || []).map((c: string) => ({ name: c, type: 'TEXT' })));
              setPreviewRows(data.rows || []);
              setPreviewTotalRows(data.rows?.length || 0);
            }
            return;
          }
        }
      } catch (err) {
        console.warn('[DashboardTab] Preview fetch failed:', err);
      } finally {
        if (!cancelled) setPreviewLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [previewSource, userId]);

  if (selectedDashboard) {
    const cols = getLayoutCols(selectedDashboard.layout);
    return (
      <div className={styles.builderContainer}>
        {/* ── Top bar: title + actions ── */}
        <div className={styles.builderToolbar}>
          <button className={styles.builderBack} onClick={() => { setSelectedDashboard(null); setBuilderTab('data'); }} title="Back to dashboards">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M10 3L5 8l5 5" /></svg>
          </button>
          <input
            className={styles.builderTitleInput}
            value={selectedDashboard.name}
            onChange={e => {
              const updated = { ...selectedDashboard, name: e.target.value };
              setSelectedDashboard(updated);
              setDashboards(prev => prev.map(d => d.id === updated.id ? updated : d));
            }}
          />
          <div className={styles.builderToolbarSpacer} />
          <button className={styles.builderAiBtn} onClick={() => { setBuilderTab('page'); setTimeout(() => document.getElementById('ai-prompt-input')?.focus(), 100); }}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M8 1v2M8 13v2M1 8h2M13 8h2M3.05 3.05l1.41 1.41M11.54 11.54l1.41 1.41M3.05 12.95l1.41-1.41M11.54 4.46l1.41-1.41" /><circle cx="8" cy="8" r="3" /></svg>
            AI Assist
          </button>
          <button className={styles.builderPublishBtn}>
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M2 14l12-6L2 2v4.5L10 8 2 9.5z" /></svg>
            Publish
          </button>
        </div>

        {/* ── Tab bar: Data | Filter | Page 1 | + ── */}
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

                {/* Attached sources list */}
                <div className={styles.dataSidebarList}>
                  {attachedSources.map(src => (
                    <div
                      key={src.id}
                      className={`${styles.dataSidebarItem} ${previewSourceId === src.id ? styles.dataSidebarItemActive : ''}`}
                      onClick={() => setPreviewSourceId(src.id)}
                    >
                      <SourceCategoryIcon type={src.type} size={14} />
                      <span className={styles.dataSidebarItemName}>{src.displayName}</span>
                      <button className={styles.dataSidebarItemMenu} onClick={e => { e.stopPropagation(); handleDetachSource(src.id); }} title="Remove">
                        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.2"><circle cx="6" cy="3" r="0.8" fill="currentColor" /><circle cx="6" cy="6" r="0.8" fill="currentColor" /><circle cx="6" cy="9" r="0.8" fill="currentColor" /></svg>
                      </button>
                    </div>
                  ))}
                </div>

                {/* Actions */}
                <div className={styles.dataSidebarActions}>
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

              {/* Right: Preview area */}
              <div className={styles.dataPreview}>
                {!previewSource && attachedSources.length === 0 ? (
                  <div className={styles.dataPreviewEmpty}>
                    <svg width="48" height="48" viewBox="0 0 48 48" fill="none" stroke="var(--ws-text-quaternary)" strokeWidth="1.3">
                      <rect x="6" y="8" width="36" height="32" rx="4" /><path d="M6 16h36M16 8v8" /><path d="M20 28h8M24 24v8" strokeWidth="1.5" />
                    </svg>
                    <div className={styles.dataPreviewEmptyTitle}>No datasets yet</div>
                    <div className={styles.dataPreviewEmptyDesc}>Use "Add data source" to attach datasets, object types, relationships, knowledge, or twin graph data.</div>
                    <button className={styles.newBtn} style={{ marginTop: 8 }} onClick={() => setShowDataBrowser(true)}>+ Add data source</button>
                  </div>
                ) : !previewSource ? (
                  <div className={styles.dataPreviewEmpty}>
                    <svg width="36" height="36" viewBox="0 0 36 36" fill="none" stroke="var(--ws-text-quaternary)" strokeWidth="1.3"><rect x="4" y="6" width="28" height="24" rx="3" /><path d="M4 12h28M12 6v6" /></svg>
                    <div className={styles.dataPreviewEmptyTitle}>Select a dataset</div>
                    <div className={styles.dataPreviewEmptyDesc}>Click on a dataset in the sidebar to preview its data.</div>
                  </div>
                ) : (previewSource.type === 'dataset' || previewSource.type === 'objects') ? (
                  /* ── Table preview (for datasets, objects) ── */
                  <div className={styles.dataPreviewTable}>
                    <div className={styles.dataPreviewToolbar}>
                      <span className={styles.dataPreviewName}>{previewSource.displayName}</span>
                      <span className={styles.dataPreviewMeta}>
                        {previewTotalRows > 0 ? `${previewTotalRows.toLocaleString()} rows` : previewSource.meta?.row_count ? `${previewSource.meta.row_count.toLocaleString()} rows` : '—'} · {previewColumns.length || previewSource.fields.length} columns
                      </span>
                      <div className={styles.builderToolbarSpacer} />
                      <div className={styles.dataPreviewTabRow}>
                        <span className={styles.dataPreviewTabActive}>Result Table</span>
                        <span className={styles.dataPreviewTabInactive}>Schema</span>
                      </div>
                    </div>
                    <div className={styles.dataPreviewScroll}>
                      {previewLoading ? (
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 48, gap: 10, color: 'var(--ws-text-tertiary)' }}>
                          <div className={styles.spinner} /> Loading preview…
                        </div>
                      ) : previewRows.length > 0 ? (
                        <>
                          <table className={styles.previewTable}>
                            <thead>
                              <tr>
                                <th className={styles.previewTh}>#</th>
                                {previewColumns.map(col => (
                                  <th key={col.name} className={styles.previewTh}>
                                    <div>{col.name}</div>
                                    <div style={{ fontSize: 9, fontWeight: 500, color: 'var(--ws-text-quaternary)', textTransform: 'uppercase', letterSpacing: '0.03em', marginTop: 1 }}>{col.type}</div>
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {previewRows.map((row, i) => (
                                <tr key={i} className={styles.previewTr}>
                                  <td className={styles.previewTd} style={{ color: 'var(--ws-text-quaternary)', textAlign: 'center', width: 40 }}>{i + 1}</td>
                                  {previewColumns.map(col => {
                                    const val = row[col.name] ?? row[col.name.toLowerCase()] ?? row[col.name.replace(/ /g, '_')];
                                    const display = val === null || val === undefined ? '' : typeof val === 'object' ? JSON.stringify(val) : String(val);
                                    return (
                                      <td key={col.name} className={styles.previewTd} title={display.length > 60 ? display : undefined} style={{ whiteSpace: 'nowrap', maxWidth: 300, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                        {display.length > 50 ? display.slice(0, 47) + '…' : display}
                                      </td>
                                    );
                                  })}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          <div style={{ padding: '8px 16px', fontSize: 11, color: 'var(--ws-text-quaternary)', borderTop: '1px solid var(--ws-border-subtle)' }}>
                            Showing {previewRows.length} of {previewTotalRows.toLocaleString()} rows
                          </div>
                        </>
                      ) : (
                        /* Schema-only fallback */
                        <table className={styles.previewTable}>
                          <thead>
                            <tr>
                              <th className={styles.previewTh}>#</th>
                              {(previewColumns.length > 0 ? previewColumns : previewSource.fields.map(f => ({ name: f.displayName, type: f.dataType }))).slice(0, 12).map(col => (
                                <th key={col.name} className={styles.previewTh}>
                                  <div>{col.name}</div>
                                  <div style={{ fontSize: 9, fontWeight: 500, color: 'var(--ws-text-quaternary)', textTransform: 'uppercase', marginTop: 1 }}>{col.type}</div>
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {Array.from({ length: 5 }).map((_, i) => (
                              <tr key={i} className={styles.previewTr}>
                                <td className={styles.previewTd} style={{ color: 'var(--ws-text-quaternary)', textAlign: 'center' }}>{i + 1}</td>
                                {(previewColumns.length > 0 ? previewColumns : previewSource.fields.map(f => ({ name: f.displayName, type: f.dataType }))).slice(0, 12).map(col => (
                                  <td key={col.name} className={styles.previewTd}><span className={styles.previewCellPlaceholder}>—</span></td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  </div>
                ) : (previewSource.type === 'link_type' || previewSource.type === 'twin_graph' || previewSource.type === 'object_type') ? (
                  /* ── Graph preview (twin graph, object types, relationships) ── */
                  <div className={styles.dataPreviewGraph}>
                    <div className={styles.graphCanvas}>
                      <GraphPreview source={previewSource} userId={userId} />
                    </div>
                  </div>
                ) : (
                  /* ── Generic / knowledge preview ── */
                  <div className={styles.dataPreviewEmpty}>
                    <SourceCategoryIcon type={previewSource.type} size={32} />
                    <div className={styles.dataPreviewEmptyTitle}>{previewSource.displayName}</div>
                    <div className={styles.dataPreviewEmptyDesc}>
                      {previewSource.type === 'knowledge' && `Folder: ${previewSource.meta?.folderType || 'folder'} · ${previewSource.meta?.children_count || 0} items`}
                    </div>
                  </div>
                )}
              </div>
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
              <div className={styles.builderCanvas} onClick={() => setSelectedWidgetId(null)}>
                {selectedDashboard.widgets.length === 0 ? (
                  <div className={styles.canvasEmpty}>
                    <div className={styles.canvasEmptyTitle}>Add a visualization or filter to your page</div>
                    <div className={styles.canvasEmptyDesc}>Select a tool then drag and draw to create your first dashboard widget.</div>

                    {/* Bottom floating toolbar */}
                    <div className={styles.canvasToolbar}>
                      <button className={styles.canvasToolBtn} title="Select" style={{ background: 'rgba(45,114,210,.15)' }}>
                        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="#2d72d2" strokeWidth="1.5"><path d="M3 2l3 12 2.5-4.5L13 7z" /></svg>
                      </button>
                      <button className={styles.canvasToolBtn} title="Add visualization" onClick={() => setShowWidgetPicker(true)}>
                        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 14l4-5 3 2 4-6" strokeLinecap="round" strokeLinejoin="round" /></svg>
                      </button>
                      <button className={styles.canvasToolBtn} title="Add text box">
                        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="2" y="2" width="12" height="12" rx="1.5" /><path d="M5 8h6M8 5v6" /></svg>
                      </button>
                      <button className={styles.canvasToolBtn} title="Add filter">
                        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 3h12l-4 5v4l-4 2V8z" /></svg>
                      </button>
                      <div className={styles.canvasToolDivider} />
                      <button className={styles.canvasToolBtn} title="Undo">
                        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M4 6h6a3 3 0 010 6H8M4 6l3-3M4 6l3 3" /></svg>
                      </button>
                      <button className={styles.canvasToolBtn} title="Redo">
                        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M12 6H6a3 3 0 000 6h2M12 6l-3-3M12 6l-3 3" /></svg>
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className={styles.builderCanvasGrid} style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}>
                      {selectedDashboard.widgets.map(widget => (
                        <div
                          key={widget.id}
                          className={`${styles.widgetSlot} ${selectedWidgetId === widget.id ? styles.widgetSlotSelected : ''}`}
                          style={{ gridColumn: `span ${Math.min(widget.w, cols)}` }}
                          onClick={e => { e.stopPropagation(); setSelectedWidgetId(widget.id); }}
                        >
                          <div className={styles.widgetHeader}>
                            <WidgetIcon type={widget.type} size={14} color="var(--ws-text-tertiary)" />
                            <span className={styles.widgetTitle}>{widget.title}</span>
                            <button className={styles.widgetHeaderBtn} onClick={e => { e.stopPropagation(); removeWidget(widget.id); }} title="Remove widget">
                              <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 2l8 8M10 2l-8 8" /></svg>
                            </button>
                          </div>
                          <div className={styles.widgetBody}>
                            {renderWidget(widget)}
                          </div>
                        </div>
                      ))}
                      <div className={styles.addWidgetSlot} onClick={e => { e.stopPropagation(); setShowWidgetPicker(true); }}>
                        <svg className={styles.addWidgetIcon} viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M16 8v16M8 16h16" /></svg>
                        <span className={styles.addWidgetText}>Add widget</span>
                      </div>
                    </div>

                    {/* Bottom floating toolbar */}
                    <div className={styles.canvasToolbar}>
                      <button className={styles.canvasToolBtn} title="Select" style={{ background: 'rgba(45,114,210,.15)' }}>
                        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="#2d72d2" strokeWidth="1.5"><path d="M3 2l3 12 2.5-4.5L13 7z" /></svg>
                      </button>
                      <button className={styles.canvasToolBtn} title="Add visualization" onClick={() => setShowWidgetPicker(true)}>
                        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 14l4-5 3 2 4-6" strokeLinecap="round" strokeLinejoin="round" /></svg>
                      </button>
                      <button className={styles.canvasToolBtn} title="Add text box" onClick={() => addWidget('text')}>
                        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="2" y="2" width="12" height="12" rx="1.5" /><path d="M5 8h6M8 5v6" /></svg>
                      </button>
                      <button className={styles.canvasToolBtn} title="Add filter">
                        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 3h12l-4 5v4l-4 2V8z" /></svg>
                      </button>
                      <div className={styles.canvasToolDivider} />
                      <button className={styles.canvasToolBtn} title="Undo"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M4 6h6a3 3 0 010 6H8M4 6l3-3M4 6l3 3" /></svg></button>
                      <button className={styles.canvasToolBtn} title="Redo"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M12 6H6a3 3 0 000 6h2M12 6l-3-3M12 6l-3 3" /></svg></button>
                    </div>
                  </>
                )}
              </div>

              {/* Right: Config panel or Settings hint */}
              {selectedWidget ? (
                <div className={styles.configPanel}>
                  <div className={styles.configPanelHeader}>
                    <span className={styles.configPanelTitle}>Configure</span>
                    <button className={styles.configPanelClose} onClick={() => setSelectedWidgetId(null)}>
                      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 3l8 8M11 3l-8 8" /></svg>
                    </button>
                  </div>
                  <div className={styles.configSection}>
                    <div className={styles.configSectionTitle}>Widget</div>
                    <div className={styles.configField}>
                      <span className={styles.configFieldLabel}>Title</span>
                      <input className={styles.configInput} value={selectedWidget.title}
                        onChange={e => {
                          const updated = { ...selectedDashboard, widgets: selectedDashboard.widgets.map(w => w.id === selectedWidget.id ? { ...w, title: e.target.value } : w) };
                          setSelectedDashboard(updated);
                          setDashboards(prev => prev.map(d => d.id === updated.id ? updated : d));
                        }}
                      />
                    </div>
                    <div className={styles.configField}>
                      <span className={styles.configFieldLabel}>Type</span>
                      <select className={styles.configSelect} value={selectedWidget.type}
                        onChange={e => {
                          const updated = { ...selectedDashboard, widgets: selectedDashboard.widgets.map(w => w.id === selectedWidget.id ? { ...w, type: e.target.value as WidgetType } : w) };
                          setSelectedDashboard(updated);
                          setDashboards(prev => prev.map(d => d.id === updated.id ? updated : d));
                        }}>
                        {WIDGET_CATALOG.map(w => <option key={w.type} value={w.type}>{w.label}</option>)}
                      </select>
                    </div>
                    <div className={styles.configField}>
                      <span className={styles.configFieldLabel}>Width</span>
                      <div className={styles.configChipGroup}>
                        {[1, 2, 3].filter(n => n <= cols).map(n => (
                          <button key={n} className={`${styles.configChip} ${selectedWidget.w === n ? styles.configChipActive : ''}`}
                            onClick={() => {
                              const updated = { ...selectedDashboard, widgets: selectedDashboard.widgets.map(w => w.id === selectedWidget.id ? { ...w, w: n } : w) };
                              setSelectedDashboard(updated);
                              setDashboards(prev => prev.map(d => d.id === updated.id ? updated : d));
                            }}>
                            {n} col{n > 1 ? 's' : ''}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                  <div className={styles.configSection}>
                    <div className={styles.configSectionTitle}>Data Source</div>
                    <div className={styles.configField}>
                      <span className={styles.configFieldLabel}>Source</span>
                      <select className={styles.configSelect} value={selectedWidget.sourceId || ''}
                        onChange={e => {
                          const updated = { ...selectedDashboard, widgets: selectedDashboard.widgets.map(w => w.id === selectedWidget.id ? { ...w, sourceId: e.target.value || undefined, fieldX: undefined, fieldY: undefined } : w) };
                          setSelectedDashboard(updated);
                          setDashboards(prev => prev.map(d => d.id === updated.id ? updated : d));
                        }}>
                        <option value="">Select data source…</option>
                        {attachedSources.map(src => (
                          <option key={src.id} value={src.id}>{src.displayName}</option>
                        ))}
                      </select>
                      {attachedSources.length === 0 && (
                        <span style={{ fontSize: 10, color: 'var(--ws-text-quaternary)', marginTop: 2 }}>Go to the Data tab to attach sources first</span>
                      )}
                    </div>
                    {selectedSource && selectedSource.fields.length > 0 && (
                      <>
                        <div className={styles.configField}>
                          <span className={styles.configFieldLabel}>X-axis / Category</span>
                          <select className={styles.configSelect} value={selectedWidget.fieldX || ''}
                            onChange={e => {
                              const updated = { ...selectedDashboard, widgets: selectedDashboard.widgets.map(w => w.id === selectedWidget.id ? { ...w, fieldX: e.target.value || undefined } : w) };
                              setSelectedDashboard(updated);
                              setDashboards(prev => prev.map(d => d.id === updated.id ? updated : d));
                            }}>
                            <option value="">Select field…</option>
                            {[...dimensionFields, ...temporalFields].map(f => (
                              <option key={f.key} value={f.key}>{f.displayName} ({f.dataType})</option>
                            ))}
                          </select>
                        </div>
                        <div className={styles.configField}>
                          <span className={styles.configFieldLabel}>Y-axis / Measure</span>
                          <select className={styles.configSelect} value={selectedWidget.fieldY || ''}
                            onChange={e => {
                              const updated = { ...selectedDashboard, widgets: selectedDashboard.widgets.map(w => w.id === selectedWidget.id ? { ...w, fieldY: e.target.value || undefined } : w) };
                              setSelectedDashboard(updated);
                              setDashboards(prev => prev.map(d => d.id === updated.id ? updated : d));
                            }}>
                            <option value="">Select field…</option>
                            {measureFields.map(f => (
                              <option key={f.key} value={f.key}>{f.displayName} ({f.dataType})</option>
                            ))}
                          </select>
                        </div>
                        <div className={styles.configField}>
                          <span className={styles.configFieldLabel}>Aggregation</span>
                          <div className={styles.configChipGroup}>
                            {['Sum', 'Avg', 'Count', 'Min', 'Max'].map(agg => (
                              <button key={agg} className={`${styles.configChip} ${selectedWidget.aggregation === agg ? styles.configChipActive : ''}`}
                                onClick={() => {
                                  const updated = { ...selectedDashboard, widgets: selectedDashboard.widgets.map(w => w.id === selectedWidget.id ? { ...w, aggregation: agg } : w) };
                                  setSelectedDashboard(updated);
                                  setDashboards(prev => prev.map(d => d.id === updated.id ? updated : d));
                                }}>
                                {agg}
                              </button>
                            ))}
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                  <div className={styles.configSection}>
                    <div className={styles.configSectionTitle}>AI Model</div>
                    <div className={styles.configField}>
                      <span className={styles.configFieldLabel}>Prediction endpoint</span>
                      <select className={styles.configSelect}>
                        <option value="">None (raw data)</option>
                        <option value="forecast">Revenue forecast</option>
                        <option value="churn">Churn predictor</option>
                        <option value="anomaly">Anomaly detector</option>
                        <option value="custom">Custom fine-tuned model…</option>
                      </select>
                    </div>
                  </div>
                </div>
              ) : (
                <div className={styles.configPanelHint}>
                  <span style={{ fontSize: 12, color: 'var(--ws-text-quaternary)' }}>Select a widget to configure</span>
                </div>
              )}
            </>
          )}
        </div>

        {/* ── Data browser modal (accessed from Data tab) ── */}
        {showDataBrowser && (
          <div className={styles.modalOverlay} onClick={e => { if (e.target === e.currentTarget) setShowDataBrowser(false); }}>
            <div className={styles.modal} style={{ width: 780, maxHeight: '80vh', display: 'flex', flexDirection: 'column' }}>
              <DataSourcePanel
                userId={userId}
                attachedSources={attachedSources}
                onConfirm={sources => { sources.forEach(s => handleAttachSource(s)); setShowDataBrowser(false); }}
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

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // LISTING VIEW
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  return (
    <div className={styles.container}>
      {/* ── Top nav tabs ── */}
      <div className={styles.topNav}>
        <DashboardIcon size={20} />
        {([
          { id: 'all' as TopTab, label: 'All Dashboards', icon: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="2" y="2" width="5" height="4" rx="1" /><rect x="9" y="2" width="5" height="6" rx="1" /><rect x="2" y="8" width="5" height="6" rx="1" /><rect x="9" y="10" width="5" height="4" rx="1" /></svg> },
          { id: 'templates' as TopTab, label: 'Templates', icon: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="2" y="2" width="12" height="12" rx="2" /><path d="M2 6h12M6 6v8" /></svg> },
          { id: 'shared' as TopTab, label: 'Shared with you', icon: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="5" cy="5" r="2.5" /><circle cx="11" cy="5" r="2.5" /><path d="M1 14c0-2.2 1.8-4 4-4s4 1.8 4 4M7 14c0-2.2 1.8-4 4-4s4 1.8 4 4" /></svg> },
        ]).map(tab => (
          <span key={tab.id} className={`${styles.topNavLink} ${topTab === tab.id ? styles.topNavLinkActive : ''}`} onClick={() => setTopTab(tab.id)}>
            {tab.icon}{tab.label}
          </span>
        ))}
        <span className={styles.topNavSpacer} />
      </div>

      {/* ── Hero ── */}
      <div className={styles.heroSection}>
        <h1 className={styles.heroTitle}>
          {topTab === 'all' ? 'Dashboards' : topTab === 'templates' ? 'Dashboard Templates' : 'Shared Dashboards'}
        </h1>
        <p className={styles.heroSubtitle}>
          {topTab === 'all' ? 'Build interactive analytics from your semantic model, objects, and AI models' : topTab === 'templates' ? 'Start from a pre-built template and customize to your needs' : 'Dashboards shared by your team members'}
        </p>
        <div className={styles.heroSearch}>
          <svg className={styles.heroSearchIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="7" cy="7" r="5" /><path d="M11 11l3 3" /></svg>
          <input className={styles.heroSearchInput} placeholder="Search dashboards…" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
        </div>
      </div>

      {/* ── Toolbar ── */}
      {topTab === 'all' && (
        <div className={styles.toolbar}>
          <span className={styles.filterLabel}>Your dashboards</span>
          <div className={styles.filterGroup}>
            {([
              { id: 'recents' as FilterTab, label: 'Recents' },
              { id: 'favorites' as FilterTab, label: 'Favorites' },
              { id: 'all' as FilterTab, label: 'All' },
            ]).map(tab => (
              <button key={tab.id} className={`${styles.filterBtn} ${filterTab === tab.id ? styles.filterBtnActive : ''}`} onClick={() => setFilterTab(tab.id)}>{tab.label}</button>
            ))}
          </div>
          <span className={styles.spacer} />
          <div className={styles.viewToggle}>
            <button className={`${styles.viewToggleBtn} ${viewMode === 'grid' ? styles.viewToggleBtnActive : ''}`} onClick={() => setViewMode('grid')} title="Grid view">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><rect x="1" y="1" width="6" height="6" rx="1" /><rect x="9" y="1" width="6" height="6" rx="1" /><rect x="1" y="9" width="6" height="6" rx="1" /><rect x="9" y="9" width="6" height="6" rx="1" /></svg>
            </button>
            <button className={`${styles.viewToggleBtn} ${viewMode === 'list' ? styles.viewToggleBtnActive : ''}`} onClick={() => setViewMode('list')} title="List view">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 4h12M2 8h12M2 12h12" /></svg>
            </button>
          </div>
          <button className={styles.newBtn} onClick={() => setShowCreateModal(true)}>+ New dashboard</button>
        </div>
      )}

      {/* ── Content ── */}
      {topTab === 'all' && (
        <>
          {filtered.length === 0 ? (
            <div className={styles.emptyState}>
              <svg className={styles.emptyIcon} viewBox="0 0 56 56" fill="none" stroke="currentColor" strokeWidth="1.5">
                <rect x="6" y="6" width="18" height="12" rx="3" /><rect x="32" y="6" width="18" height="18" rx="3" />
                <rect x="6" y="24" width="18" height="26" rx="3" /><rect x="32" y="30" width="18" height="20" rx="3" />
              </svg>
              <h2 className={styles.emptyTitle}>No dashboards yet</h2>
              <p className={styles.emptyDesc}>
                Create your first dashboard to visualize insights from your data, semantic model, and AI predictions.
              </p>
              <button className={styles.newBtn} onClick={() => setShowCreateModal(true)}>+ Create dashboard</button>
            </div>
          ) : viewMode === 'grid' ? (
            <div className={styles.dashGrid}>
              <div className={styles.dashGridInner}>
                {filtered.map(dash => (
                  <div key={dash.id} className={styles.dashCard} onClick={() => selectDashboard(dash)}>
                    <DashCardPreview widgets={dash.widgets} />
                    <div className={styles.dashCardBody}>
                      <div className={styles.dashCardTitle}>
                        {dash.name}
                        {dash.starred && <svg width="12" height="12" viewBox="0 0 16 16" fill="#f5c518"><path d="M8 1l2.35 4.76 5.25.77-3.8 3.7.9 5.24L8 13.27l-4.7 2.47.9-5.24-3.8-3.7 5.25-.77z" /></svg>}
                      </div>
                      {dash.description && <div className={styles.dashCardDesc}>{dash.description}</div>}
                      <div className={styles.dashCardMeta}>
                        <span className={`${styles.dashCardBadge} ${dash.status === 'published' ? styles.dashCardBadgeLive : styles.dashCardBadgeDraft}`}>
                          {dash.status}
                        </span>
                        <span className={styles.dashCardMetaItem}>
                          {dash.widgets.length} widget{dash.widgets.length !== 1 ? 's' : ''}
                        </span>
                        <span className={styles.dashCardMetaItem}>
                          {new Date(dash.updatedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className={styles.dashTable}>
              <div className={styles.dashTableInner}>
                <div className={styles.dtHead}>
                  <span className={styles.dtHeadCell}>Name</span>
                  <span className={styles.dtHeadCell}>Last modified</span>
                  <span className={styles.dtHeadCell}>Widgets</span>
                  <span className={styles.dtHeadCell}>Status</span>
                  <span className={styles.dtHeadCell}>Owner</span>
                </div>
                {filtered.map(dash => (
                  <div key={dash.id} className={styles.dtRow} onClick={() => selectDashboard(dash)}>
                    <div className={styles.dtName}>
                      <div className={styles.dtIcon}><DashboardIcon size={16} /></div>
                      <div className={styles.dtInfo}>
                        <span className={styles.dtTitle}>{dash.name}</span>
                        {dash.description && <span className={styles.dtDesc}>{dash.description}</span>}
                      </div>
                    </div>
                    <span className={styles.dtCell}>{new Date(dash.updatedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
                    <span className={styles.dtCell}>{dash.widgets.length}</span>
                    <span className={styles.dtCell}>
                      <span className={`${styles.dashCardBadge} ${dash.status === 'published' ? styles.dashCardBadgeLive : styles.dashCardBadgeDraft}`}>{dash.status}</span>
                    </span>
                    <span className={styles.dtCell}>You</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {topTab === 'templates' && (
        <div className={styles.dashGrid} style={{ paddingTop: 16 }}>
          <div className={styles.dashGridInner}>
            {TEMPLATES.map(tpl => (
              <div key={tpl.id} className={styles.dashCard} onClick={() => {
                setNewName(tpl.name);
                setNewDesc(tpl.description);
                setSelectedTemplate(tpl.id);
                setShowCreateModal(true);
              }}>
                <DashCardPreview widgets={tpl.widgets} />
                <div className={styles.dashCardBody}>
                  <div className={styles.dashCardTitle}>{tpl.name}</div>
                  <div className={styles.dashCardDesc}>{tpl.description}</div>
                  <div className={styles.dashCardMeta}>
                    <span className={styles.dashCardBadge}>template</span>
                    <span className={styles.dashCardMetaItem}>{tpl.widgets.length} widget{tpl.widgets.length !== 1 ? 's' : ''}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {topTab === 'shared' && (
        <div className={styles.emptyState}>
          <svg className={styles.emptyIcon} viewBox="0 0 56 56" fill="none" stroke="currentColor" strokeWidth="1.5">
            <circle cx="19" cy="21" r="8" /><circle cx="37" cy="21" r="8" />
            <path d="M5 48c0-7.7 6.3-14 14-14s14 6.3 14 14M23 48c0-7.7 6.3-14 14-14s14 6.3 14 14" />
          </svg>
          <h2 className={styles.emptyTitle}>No shared dashboards</h2>
          <p className={styles.emptyDesc}>When team members share dashboards with you, they will appear here.</p>
        </div>
      )}

      {/* ── Create modal ── */}
      {showCreateModal && (
        <div className={styles.modalOverlay} onClick={e => { if (e.target === e.currentTarget) setShowCreateModal(false); }}>
          <div className={styles.modal}>
            <div className={styles.modalHeader}><h3 className={styles.modalTitle}>Create new dashboard</h3></div>
            <div className={styles.modalBody}>
              <div className={styles.modalField}>
                <label className={styles.modalLabel}>Dashboard name</label>
                <input className={styles.modalInput} placeholder="My Dashboard" value={newName} onChange={e => setNewName(e.target.value)} autoFocus onKeyDown={e => e.key === 'Enter' && newName.trim() && handleCreate()} />
              </div>
              <div className={styles.modalField}>
                <label className={styles.modalLabel}>Description (optional)</label>
                <textarea className={styles.modalTextarea} placeholder="What does this dashboard track?" value={newDesc} onChange={e => setNewDesc(e.target.value)} />
              </div>
              <div className={styles.modalField}>
                <label className={styles.modalLabel}>Start from template</label>
                <div className={styles.modalTemplates}>
                  {TEMPLATES.map(tpl => (
                    <button key={tpl.id} className={`${styles.modalTemplate} ${selectedTemplate === tpl.id ? styles.modalTemplateActive : ''}`} onClick={() => setSelectedTemplate(tpl.id)}>
                      <div className={styles.modalTemplateName}>{tpl.name}</div>
                      <div className={styles.modalTemplateDesc}>{tpl.description}</div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className={styles.modalFooter}>
              <button className={styles.modalCancelBtn} onClick={() => { setShowCreateModal(false); setNewName(''); setNewDesc(''); setSelectedTemplate('tpl-blank'); }}>Cancel</button>
              <button className={styles.modalCreateBtn} onClick={handleCreate} disabled={!newName.trim()}>Create</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}