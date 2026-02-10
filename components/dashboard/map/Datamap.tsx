// components/dashboard/map/DataMap.tsx
/**
 * NERVE CENTER v2 — Full-screen intelligence operating system
 *
 * Like the Canvas page, this escapes the DashboardLayout sidebar.
 * It occupies the entire viewport as an immersive workspace.
 *
 * KEY DESIGN PRINCIPLE: Not tabs — an organism.
 * - Views are "lenses" on the same data (switch lens, not context)
 * - Panels overlay ANY view (terminal, reasoning, actions, detail)
 * - Everything shares the same data bus and reacts to selections
 *
 * Layout:
 * ┌────────────────────────────────────────────────────────────┐
 * │ HEADER: ← back | view pills | search ⌘K | status | ●●● │
 * ├────────────────────────────────────────┬───────────────────┤
 * │                                       │                   │
 * │           ACTIVE VIEW LENS            │   OVERLAY PANEL   │
 * │  (signals | explorer | vertex | ...)  │ (detail|terminal  │
 * │                                       │  |reasoning|acts) │
 * │                                       │                   │
 * ├────────────────────────────────────────┴───────────────────┤
 * │ STATUS: cortex status · pipeline health · actions pending  │
 * └────────────────────────────────────────────────────────────┘
 */

'use client';

import React, { useState, useCallback, useEffect, useMemo, createContext, useContext } from 'react';
import { ReactFlowProvider } from 'reactflow';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ArrowLeft, Search, RefreshCw, Activity, Zap, AlertTriangle, CheckCircle2,
  Clock, Brain, X, Terminal as TermIcon, ScrollText, Eye,
} from 'lucide-react';
import { toast } from 'sonner';

import { VIEWS, type ViewId } from './shared/constants';
import type { MapData, GraphData, PipelineExecution, PipelineHealth, PanelState, ObjectData, PatternData } from './shared/types';

// Views (lenses)
import SignalMap from './views/Signalmap';
import ObjectExplorer from './views/ObjectExplorer';
import Vertex from './views/Vertex';
import Observability from './views/Observability';
import Quiver from './views/Quiver';
import Contour from './views/Contour';
import Gaia from './views/Gaia';
import AuditLog from './views/Auditlog';

// Panels (overlays)
import ObjectDetailPanel from './panels/Objectdetail';
import ReasoningPanel from './panels/Reasoningchain';
import ActionPanel from './panels/Actionpanel';
import TerminalPanel from './panels/Terminalpanel';

import styles from './DataMap.module.css';

// ============================================================================
// SHARED CONTEXT — Data bus for the entire organism
// ============================================================================

interface NerveCenterCtx {
  // Data
  mapData: MapData | null;
  graphData: GraphData | null;
  pipelineData: PipelineExecution[];
  pipelineHealth: PipelineHealth;
  // Selection
  selectedObjectId: string | null;
  selectObject: (id: string | null) => void;
  // Panel
  panel: PanelState;
  openPanel: (id: PanelState['id'], data?: any) => void;
  closePanel: () => void;
  // View
  activeView: ViewId;
  setActiveView: (v: ViewId) => void;
  // Meta
  darkMode: boolean;
  refresh: () => void;
}

const NerveCenterContext = createContext<NerveCenterCtx>(null as any);
export const useNerveCenter = () => useContext(NerveCenterContext);

// ============================================================================
// MAIN
// ============================================================================

interface DataMapProps { darkMode: boolean; userId: string; }

function DataMapInner({ darkMode, userId }: DataMapProps) {
  const router = useRouter();

  // ── State ──
  const [activeView, setActiveView] = useState<ViewId>('signals');
  const [panel, setPanel] = useState<PanelState>({ id: null });
  const [selectedObjectId, setSelectedObjectId] = useState<string | null>(null);
  const [cmdOpen, setCmdOpen] = useState(false);

  // ── Data ──
  const [mapData, setMapData] = useState<MapData | null>(null);
  const [graphData, setGraphData] = useState<GraphData | null>(null);
  const [pipelineData, setPipelineData] = useState<PipelineExecution[]>([]);
  const [pipelineHealth, setPipelineHealth] = useState<PipelineHealth>({
    activeJobs: 0, completedToday: 0, failedToday: 0, avgProcessingMs: 0, lastActivity: '',
  });
  const [loading, setLoading] = useState(true);

  // ── Fetchers ──
  const headers = useMemo(() => ({ 'Content-Type': 'application/json', 'X-User-Id': userId }), [userId]);

  const fetchAll = useCallback(async () => {
    const [m, g, p] = await Promise.allSettled([
      fetch('/api/data-map', { headers }).then(r => r.json()),
      fetch('/api/data-map/graph', { headers }).then(r => r.json()),
      fetch('/api/data-map/pipeline', { headers }).then(r => r.json()),
    ]);
    if (m.status === 'fulfilled' && m.value.success) setMapData(m.value.data);
    if (g.status === 'fulfilled' && g.value.success) setGraphData(g.value.data);
    if (p.status === 'fulfilled' && p.value.success) {
      setPipelineData(p.value.data.executions || []);
      setPipelineHealth(p.value.data.health || pipelineHealth);
    }
  }, [headers]);

  useEffect(() => { setLoading(true); fetchAll().finally(() => setLoading(false)); }, [fetchAll]);

  const refresh = useCallback(() => {
    toast.promise(fetchAll(), { loading: 'Refreshing…', success: 'Updated', error: 'Failed' });
  }, [fetchAll]);

  // ── Keyboard ──
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') { e.preventDefault(); setCmdOpen(v => !v); }
      if (e.key === 'Escape') { if (cmdOpen) setCmdOpen(false); else if (panel.id) setPanel({ id: null }); }
      if (e.altKey && !e.metaKey && !e.ctrlKey) {
        const v = VIEWS.find(v => v.shortcut === e.key);
        if (v) { e.preventDefault(); setActiveView(v.id); }
      }
      // T for terminal
      if ((e.metaKey || e.ctrlKey) && e.key === 'j') {
        e.preventDefault();
        setPanel(p => p.id === 'terminal' ? { id: null } : { id: 'terminal' });
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [cmdOpen, panel.id]);

  // ── Context ──
  const ctx: NerveCenterCtx = useMemo(() => ({
    mapData, graphData, pipelineData, pipelineHealth,
    selectedObjectId, selectObject: setSelectedObjectId,
    panel, openPanel: (id, data) => setPanel({ id, data }), closePanel: () => setPanel({ id: null }),
    activeView, setActiveView,
    darkMode, refresh,
  }), [mapData, graphData, pipelineData, pipelineHealth, selectedObjectId, panel, activeView, darkMode, refresh]);

  // ── Stats ──
  const stats = useMemo(() => ({
    signals: mapData?.total_signals || 0,
    sources: mapData?.total_sources || 0,
    objects: graphData?.objects.length || 0,
    links: graphData?.links.length || 0,
    patterns: graphData?.patterns.length || 0,
  }), [mapData, graphData]);

  // ── Loading ──
  if (loading) {
    return (
      <div className={`${styles.shell} ${darkMode ? styles.dark : ''}`}>
        <div className={styles.loading}>
          <Brain size={24} className={styles.loadPulse} />
          <span>Initializing…</span>
          <div className={styles.loadBar}><div className={styles.loadFill} /></div>
        </div>
      </div>
    );
  }

  return (
    <NerveCenterContext.Provider value={ctx}>
      <div className={`${styles.shell} ${darkMode ? styles.dark : ''}`}>

        {/* ═══════ HEADER ═══════ */}
        <header className={styles.header}>
          <div className={styles.headerLeft}>
            <button className={styles.backBtn} onClick={() => router.push('/dashboard')} title="Back to dashboard">
              <ArrowLeft size={16} />
            </button>
            <div className={styles.brand}>
              <Activity size={14} className={styles.brandIcon} />
              <span>Nerve Center</span>
            </div>
            <div className={styles.sep} />
            {/* View pills */}
            <nav className={styles.viewNav}>
              {VIEWS.map(v => (
                <button key={v.id}
                  className={`${styles.viewPill} ${activeView === v.id ? styles.viewPillActive : ''}`}
                  onClick={() => setActiveView(v.id)} title={`${v.description} (Alt+${v.shortcut})`}>
                  {v.label}
                </button>
              ))}
            </nav>
          </div>

          <div className={styles.headerRight}>
            <div className={styles.statChips}>
              {stats.signals > 0 && <span className={styles.chip}>{stats.signals} sig</span>}
              {stats.objects > 0 && <span className={styles.chip}>{stats.objects} obj</span>}
              {stats.patterns > 0 && <span className={`${styles.chip} ${styles.chipAccent}`}><Zap size={9} />{stats.patterns}</span>}
            </div>
            <button className={styles.searchTrigger} onClick={() => setCmdOpen(true)}>
              <Search size={12} /><span>Search…</span><kbd>⌘K</kbd>
            </button>
            <button className={styles.hdrBtn} onClick={() => setPanel(p => p.id === 'terminal' ? { id: null } : { id: 'terminal' })} title="Terminal ⌘J">
              <TermIcon size={14} />
            </button>
            <button className={styles.hdrBtn} onClick={refresh} title="Refresh"><RefreshCw size={14} /></button>
          </div>
        </header>

        {/* ═══════ BODY: VIEW + PANEL ═══════ */}
        <div className={styles.body}>
          {/* View lens */}
          <div className={`${styles.viewArea} ${panel.id ? styles.viewAreaSqueezed : ''}`}>
            <AnimatePresence mode="wait">
              <motion.div key={activeView} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                transition={{ duration: 0.12 }} style={{ width: '100%', height: '100%' }}>
                {activeView === 'signals' && <SignalMap />}
                {activeView === 'explorer' && <ObjectExplorer />}
                {activeView === 'vertex' && <Vertex />}
                {activeView === 'cortex' && <Observability />}
                {activeView === 'quiver' && <Quiver />}
                {activeView === 'contour' && <Contour />}
                {activeView === 'gaia' && <Gaia />}
                {activeView === 'audit' && <AuditLog />}
              </motion.div>
            </AnimatePresence>
          </div>

          {/* Overlay panel */}
          <AnimatePresence>
            {panel.id && (
              <motion.div
                initial={{ width: 0, opacity: 0 }} animate={{ width: 360, opacity: 1 }}
                exit={{ width: 0, opacity: 0 }} transition={{ duration: 0.2 }}
                className={styles.panelArea}>
                <div className={styles.panelHeader}>
                  <span className={styles.panelTitle}>
                    {panel.id === 'terminal' && 'Terminal'}
                    {panel.id === 'object-detail' && 'Object Detail'}
                    {panel.id === 'reasoning' && 'Reasoning Chain'}
                    {panel.id === 'actions' && 'Pending Actions'}
                    {panel.id === 'signal-detail' && 'Signal Detail'}
                    {panel.id === 'pattern-detail' && 'Pattern Detail'}
                  </span>
                  <button className={styles.panelClose} onClick={() => setPanel({ id: null })}><X size={14} /></button>
                </div>
                <div className={styles.panelBody}>
                  {panel.id === 'terminal' && <TerminalPanel />}
                  {panel.id === 'object-detail' && <ObjectDetailPanel objectId={panel.data} />}
                  {panel.id === 'reasoning' && <ReasoningPanel execution={panel.data} />}
                  {panel.id === 'actions' && <ActionPanel />}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* ═══════ STATUS BAR ═══════ */}
        <footer className={styles.statusBar}>
          <div className={styles.statusLeft}>
            <span className={styles.statusDot} style={{
              background: pipelineHealth.failedToday > 0 ? '#ef4444' : pipelineHealth.activeJobs > 0 ? '#f59e0b' : '#10b981',
            }} />
            <span>{pipelineHealth.activeJobs > 0 ? `${pipelineHealth.activeJobs} active` : 'Idle'}</span>
            {pipelineHealth.completedToday > 0 && <span className={styles.statusSep}><CheckCircle2 size={9} />{pipelineHealth.completedToday} today</span>}
            {pipelineHealth.failedToday > 0 && <span className={`${styles.statusSep} ${styles.statusErr}`}><AlertTriangle size={9} />{pipelineHealth.failedToday} failed</span>}
          </div>
          <div className={styles.statusRight}>
            {pipelineHealth.avgProcessingMs > 0 && <span><Clock size={9} />{Math.round(pipelineHealth.avgProcessingMs)}ms avg</span>}
            <span className={styles.statusView}><Eye size={9} />{VIEWS.find(v => v.id === activeView)?.label}</span>
          </div>
        </footer>

        {/* ═══════ COMMAND BAR ═══════ */}
        <AnimatePresence>
          {cmdOpen && <CommandBar onClose={() => setCmdOpen(false)} />}
        </AnimatePresence>
      </div>
    </NerveCenterContext.Provider>
  );
}

// ============================================================================
// COMMAND BAR
// ============================================================================

function CommandBar({ onClose }: { onClose: () => void }) {
  const { setActiveView, openPanel, darkMode, graphData } = useNerveCenter();
  const [q, setQ] = useState('');

  const items = useMemo(() => {
    const all: { type: string; id: string; label: string; desc: string }[] = [
      ...VIEWS.map(v => ({ type: 'view', id: v.id, label: `→ ${v.label}`, desc: v.description })),
      { type: 'panel', id: 'terminal', label: '⌘ Terminal', desc: 'AI command interface' },
      { type: 'panel', id: 'actions', label: '⌘ Actions', desc: 'Pending approvals' },
      ...(graphData?.objects.slice(0, 20).map(o => ({ type: 'object', id: o.id, label: o.name, desc: `${o.type_id} · ${o.source_count} sources` })) || []),
    ];
    if (!q) return all.slice(0, 12);
    const lq = q.toLowerCase();
    return all.filter(i => i.label.toLowerCase().includes(lq) || i.desc.toLowerCase().includes(lq)).slice(0, 10);
  }, [q, graphData]);

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className={styles.cmdOverlay} onClick={onClose}>
      <motion.div initial={{ y: -20, scale: 0.96 }} animate={{ y: 0, scale: 1 }} exit={{ y: -20, scale: 0.96 }}
        transition={{ duration: 0.15 }} className={styles.cmdBar} onClick={e => e.stopPropagation()}>
        <div className={styles.cmdInput}>
          <Search size={15} />
          <input autoFocus placeholder="Search objects, views, commands…" value={q} onChange={e => setQ(e.target.value)}
            onKeyDown={e => { if (e.key === 'Escape') onClose(); }} />
        </div>
        <div className={styles.cmdResults}>
          {items.map(item => (
            <button key={`${item.type}-${item.id}`} className={styles.cmdItem}
              onClick={() => {
                if (item.type === 'view') setActiveView(item.id as ViewId);
                else if (item.type === 'panel') openPanel(item.id as any);
                else if (item.type === 'object') { openPanel('object-detail', item.id); }
                onClose();
              }}>
              <span className={styles.cmdLabel}>{item.label}</span>
              <span className={styles.cmdDesc}>{item.desc}</span>
            </button>
          ))}
          {items.length === 0 && <div className={styles.cmdEmpty}>No results</div>}
        </div>
      </motion.div>
    </motion.div>
  );
}

// ============================================================================
// EXPORT
// ============================================================================

export default function DataMap(props: DataMapProps) {
  return (
    <ReactFlowProvider>
      <DataMapInner {...props} />
    </ReactFlowProvider>
  );
}