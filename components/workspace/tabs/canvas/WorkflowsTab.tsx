// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/canvas/WorkflowsTab.tsx — v9.0
//
// Multi-instance canvas management with Palantir Foundry aesthetic.
// Fully theme-aware (light/dark via ws- design tokens).
// Home / Explore / Editor views with elevated toolbar.
//
// v9.0: Evaluation Loop integration. The AI brain wakes up when
//        the canvas organism is born. LensDock promoted from sidebar
//        to full-screen Unified Command Center modal with Intelligence
//        tab showing AI evaluations, recommendations, and proposals.
//
// FLOW ON LENS ACTIVATE:
//   1. materializeCanvas()     → Organism born, first pulse
//   2. onSessionStart()        → Evaluation loop runs (~1-3s)
//   3. LensDock opens          → Intelligence tab with AI insights
//   4. User interacts          → Feedback → calibration → learning
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useUser } from '@clerk/nextjs';
import { useDarkMode } from '@/context/DarkModeContext';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import { toast } from 'sonner';
import CanvasBody from '@/components/dashboard/canvas/body/CanvasBody';
import { LensCommandCenter, LensHeartbeat, LensDock } from '@/components/workspace/tabs/canvas/context/lens';
import CiroPanel from '@/components/workspace/tabs/canvas/ciro/CiroPanel';
import styles from './workflows.module.css';

// ─────────────────────────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────────────────────────

interface CanvasWorkflow {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
  nodeCount?: number;
  tags?: string[];
}

interface AIEvaluation {
  id: string;
  patternName: string;
  level: 'observation' | 'recommendation' | 'proposal';
  title: string;
  insight: string;
  reasoning?: string;
  suggestedActions?: any[];
  score: number;
  confidence: number;
  impact: number;
  urgency: number;
  automatable: boolean;
  displayRank: number;
  status: string;
  recurrenceCount?: number;
  createdAt: string;
}

type HomeTab = 'recents' | 'active' | 'all' | 'archived';
type View = 'home' | 'explore' | 'editor';
type DockTab = 'scope' | 'expand' | 'changes' | 'intelligence';

// ─────────────────────────────────────────────────────────────────
// SESSION PERSISTENCE
// ─────────────────────────────────────────────────────────────────

const WF_KEY = 'workflows_tab_nav';

interface WfNav { view: View; homeTab: HomeTab; activeWorkflowId: string | null }

function saveNav(s: WfNav) { try { sessionStorage.setItem(WF_KEY, JSON.stringify(s)); } catch {} }
function restoreNav(): WfNav | null {
  try { const r = sessionStorage.getItem(WF_KEY); if (!r) return null; const p = JSON.parse(r); return p?.view ? p : null; } catch { return null; }
}

function timeAgo(iso: string): string {
  const d = Date.now() - new Date(iso).getTime();
  if (d < 60000) return 'Just now';
  if (d < 3600000) return `${Math.floor(d / 60000)}m ago`;
  if (d < 86400000) return `${Math.floor(d / 3600000)}h ago`;
  return `${Math.floor(d / 86400000)}d ago`;
}

// ─────────────────────────────────────────────────────────────────
// ICONS (inline SVG — Foundry-style)
// ─────────────────────────────────────────────────────────────────

const IconWorkflow = () => (
  <svg width="32" height="32" viewBox="0 0 32 32" fill="none">
    <rect x="3" y="11" width="7" height="7" rx="1.5" className={styles.iconRect} />
    <rect x="22" y="4" width="7" height="7" rx="1.5" className={styles.iconRect} />
    <rect x="22" y="21" width="7" height="7" rx="1.5" className={styles.iconRect} />
    <path d="M10 14.5h5l4-6.5h3M10 14.5h5l4 6.5h3" className={styles.iconPath} />
  </svg>
);

const IconTemplate = () => (
  <svg width="32" height="32" viewBox="0 0 32 32" fill="none">
    <rect x="5" y="3" width="22" height="26" rx="2.5" className={styles.iconRect} />
    <path d="M10 10h12M10 15h8M10 20h10" className={styles.iconPath} />
    <circle cx="24" cy="24" r="5" className={styles.iconCircle} />
    <path d="M24 22v4M22 24h4" className={styles.iconPath} />
  </svg>
);

const IconSmallWf = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
    <rect x="1.5" y="6" width="4.5" height="4.5" rx="1" className={styles.iconRect} />
    <rect x="12" y="6" width="4.5" height="4.5" rx="1" className={styles.iconRect} />
    <path d="M6 8.25h6" className={styles.iconPath} />
  </svg>
);

const IconBack = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M10 12L6 8l4-4" />
  </svg>
);

const IconSearch = () => (
  <svg width="15" height="15" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6">
    <circle cx="8" cy="8" r="5.5" /><path d="M12 12l4 4" />
  </svg>
);

const IconPlus = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
    <path d="M8 3v10M3 8h10" />
  </svg>
);

const IconChevron = () => (
  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
    <path d="M6 4l4 4-4 4" />
  </svg>
);

const IconArchive = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
    <rect x="2" y="3" width="12" height="3" rx="1" /><path d="M3 6v7a1 1 0 001 1h8a1 1 0 001-1V6" /><path d="M6.5 9.5h3" />
  </svg>
);

const IconLens = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
    <circle cx="8" cy="8" r="2" />
    <circle cx="3.5" cy="4" r="1.5" />
    <circle cx="12.5" cy="4" r="1.5" />
    <circle cx="3.5" cy="12" r="1.5" />
    <circle cx="12.5" cy="12" r="1.5" />
    <path d="M5 5l1.5 1.5M10 6.5L11 5M5 11l1.5-1.5M10 9.5l1 1.5" />
  </svg>
);

const IconEmpty = () => (
  <svg width="44" height="44" viewBox="0 0 48 48" fill="none" className={styles.emptyIcon}>
    <rect x="8" y="14" width="12" height="9" rx="2.5" className={styles.iconRect} />
    <rect x="28" y="14" width="12" height="9" rx="2.5" className={styles.iconRect} />
    <rect x="18" y="29" width="12" height="9" rx="2.5" className={styles.iconRect} />
    <path d="M20 19h8M24 23v6" className={styles.iconPath} />
  </svg>
);

const IconCiro = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
    <rect x="2" y="3" width="12" height="10" rx="2" />
    <path d="M5 8h1M10 8h1" />
    <path d="M6.5 10.5c.5.5 2.5.5 3 0" />
  </svg>
);

// ─────────────────────────────────────────────────────────────────
// COMPONENT
// ─────────────────────────────────────────────────────────────────

export default function WorkflowsTab() {
  const { user } = useUser();
  const userId = user?.id || '';
  const { darkMode } = useDarkMode();
  const ws = useWorkspace();
  const { currentView } = ws;

  const savedNav = useRef(restoreNav());
  const ds0 = (currentView as any)?.deepState;
  const hasDeepState = !!(ds0?.workflowId);

  const [view, setView] = useState<View>(hasDeepState ? 'home' : (savedNav.current?.view || 'home'));
  const [workflows, setWorkflows] = useState<CanvasWorkflow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [homeTab, setHomeTab] = useState<HomeTab>(savedNav.current?.homeTab || 'recents');
  const [activeWorkflow, setActiveWorkflow] = useState<CanvasWorkflow | null>(null);
  const [workflowName, setWorkflowName] = useState('');

  const pendingId = useRef<string | null>(hasDeepState ? null : (savedNav.current?.activeWorkflowId || null));
  const deepConsumed = useRef<string | null>(null);
  const pendingDeep = useRef<Record<string, any> | null>(null);

  // ── 🔎 Lens State ──
  const [showLensCenter, setShowLensCenter] = useState(false);
  const [activeLensId, setActiveLensId] = useState<string | null>(null);
  const [activeLensName, setActiveLensName] = useState<string | null>(null);
  const [activeLensMetrics, setActiveLensMetrics] = useState<{
    totalTypes: number;
    totalObjects: number;
    avgHealth: number;
  } | null>(null);
  const [isDockOpen, setIsDockOpen] = useState(false);
  const [dockInitialTab, setDockInitialTab] = useState<DockTab>('scope');
  const [hasLensChanges, setHasLensChanges] = useState(false);
  const isNewlyCreated = useRef(false);

  // ── 🧬 Canvas Organism State ──
 const [canvasId, setCanvasIdRaw] = useState<string | null>(null);

// Guard against BSON Long objects ({low, high}) from MongoDB
const setCanvasId = useCallback((val: any) => {
  if (val == null) { setCanvasIdRaw(null); return; }
  if (typeof val === 'object' && 'low' in val && 'high' in val) {
    setCanvasIdRaw(String(val));
  } else {
    setCanvasIdRaw(typeof val === 'string' ? val : String(val));
  }
}, []);
  const [canvasPulse, setCanvasPulse] = useState<{
    health: number;
    risk: number;
    objectCount: number;
    anomalyCount: number;
    typeCount: number;
    momentum: 'improving' | 'stable' | 'declining';
    driftScore: number;
    driftEvents: any[];
  } | null>(null);

  // ── 🧠 AI Intelligence State ──
  const [aiEvaluations, setAiEvaluations] = useState<AIEvaluation[]>([]);
  const [evalLoopRunning, setEvalLoopRunning] = useState(false);
  const evalLoopRanForRef = useRef<string | null>(null); // dedup: track which canvasId we evaluated

  // ── 🤖 Ciro Panel State ──
  const [isCiroPanelOpen, setIsCiroPanelOpen] = useState(false);
  const [ciroUnreadCount, setCiroUnreadCount] = useState(0);

  // ── Persist ──
  useEffect(() => {
    saveNav({ view, homeTab, activeWorkflowId: activeWorkflow?.id || null });
  }, [view, homeTab, activeWorkflow]);

  // ── Fetch ──
  const loadWorkflows = useCallback(async () => {
    if (!userId) return;
    setIsLoading(true);
    try {
      const res = await fetch('/api/canvas-workflows?limit=100&sortBy=updatedAt&sortOrder=desc', {
        headers: { 'Content-Type': 'application/json', 'X-User-Id': userId },
      });
      const result = await res.json();
      if (result.success && result.data) {
        setWorkflows(result.data.map((w: any) => ({
          id: w.id, name: w.name || 'Untitled Workflow', description: w.description,
          isActive: w.isActive, isArchived: w.isArchived,
          createdAt: w.createdAt, updatedAt: w.updatedAt,
          nodeCount: w.nodes?.length || 0, tags: w.tags || [],
        })));
      }
    } catch (err) { console.error('[WorkflowsTab] Load failed:', err); }
    finally { setIsLoading(false); }
  }, [userId]);

  useEffect(() => { loadWorkflows(); }, [loadWorkflows]);

  // ── Restore from session ──
  useEffect(() => {
    if (!pendingId.current || isLoading) return;
    const found = workflows.find(w => w.id === pendingId.current);
    if (found) { setActiveWorkflow(found); setWorkflowName(found.name); setView('editor'); }
    else { setView('home'); }
    pendingId.current = null;
  }, [isLoading, workflows]);

  // ── Deep navigation ──
  useEffect(() => {
    const ds = (currentView as any)?.deepState; if (ds?.workflowId) pendingDeep.current = ds;
  }, [currentView]);

  useEffect(() => {
    const ds = (currentView as any)?.deepState || pendingDeep.current;
    if (!ds?.workflowId) return;
    const key = `wf-${ds.workflowId}`;
    if (deepConsumed.current === key || !userId) return;
    deepConsumed.current = key; pendingDeep.current = null;
    (async () => {
      try {
        const res = await fetch(`/api/canvas-workflows/${ds.workflowId}`, { headers: { 'X-User-Id': userId } });
        const r = await res.json(); if (!r.success) throw new Error(r.error);
        const w = r.data;
        setActiveWorkflow({ id: w.id, name: w.name, description: w.description, isActive: w.isActive, isArchived: w.isArchived, createdAt: w.createdAt, updatedAt: w.updatedAt, nodeCount: w.nodes?.length || 0 });
        setWorkflowName(w.name); setView('editor');
      } catch (err: any) { toast.error(`Failed: ${err.message}`); setView('home'); }
    })();
  }, [currentView, userId]);

  // ── 🔎 Lens onboarding for newly created workflows ──
  useEffect(() => {
    if (!activeWorkflow || !userId || !isNewlyCreated.current) return;
    const timer = setTimeout(() => {
      setShowLensCenter(true);
      isNewlyCreated.current = false;
    }, 1500);
    return () => clearTimeout(timer);
  }, [activeWorkflow, userId]);

  // ════════════════════════════════════════════════════════════════
  // 🧠 EVALUATION LOOP — The brain awakens
  // ════════════════════════════════════════════════════════════════

  /**
   * Run the evaluation loop session_start trigger.
   * Called after canvas organism is materialized or reactivated.
   * This is THE moment the AI inhabits the user's data space.
   */
  const runEvaluationLoop = useCallback(async (evalCanvasId: string) => {
    if (!userId || !evalCanvasId) return;

    // ── Dedup guard: skip if we already evaluated this canvas this session ──
    if (evalLoopRanForRef.current === evalCanvasId) {
      console.log('[WorkflowsTab] 🧠 Evaluation already ran for', evalCanvasId, '— skipping');
      return;
    }
    evalLoopRanForRef.current = evalCanvasId;

    setEvalLoopRunning(true);
    try {
      // ── STEP 1: Try loading existing evaluations (instant, no AI cycle) ──
      console.log('[WorkflowsTab] 🧠 Checking for existing evaluations...');
      const getRes = await fetch(
        `/api/canvas-workflows/evaluate?userId=${userId}&canvasId=${evalCanvasId}`,
      );
      const getData = await getRes.json();

      if (getData.success && getData.data?.evaluations?.length > 0) {
        const evals = getData.data.evaluations as AIEvaluation[];
        setAiEvaluations(evals);
        console.log('[WorkflowsTab] 🧠 Loaded', evals.length, 'cached evaluations — skipping AI cycle');
        // Don't auto-open dock on reload — user already saw these
        return;
      }

      // ── STEP 2: No cached evaluations — run full AI cycle ──
      console.log('[WorkflowsTab] 🧠 No cached evaluations. Starting AI cycle for canvas:', evalCanvasId);

      const res = await fetch('/api/canvas-workflows/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          canvasId: evalCanvasId,
          action: 'session_start',
        }),
      });
      const data = await res.json();

      if (data.success && data.data?.active?.length > 0) {
        const evals = data.data.active as AIEvaluation[];
        setAiEvaluations(evals);

        console.log('[WorkflowsTab] 🧠 AI insights ready:',
          evals.length, 'evaluations',
          `(${data.data.timing?.totalMs || '?'}ms)`,
          '— proposals:', evals.filter((e: any) => e.level === 'proposal').length,
          'recommendations:', evals.filter((e: any) => e.level === 'recommendation').length,
        );

        // Auto-open dock to Intelligence tab — the AI has something NEW to say
        setDockInitialTab('intelligence');
        setIsDockOpen(true);

        toast.success('AI analysis complete', {
          description: `${evals.length} insight${evals.length !== 1 ? 's' : ''} detected`,
          duration: 5000,
        });
      } else {
        console.log('[WorkflowsTab] 🧠 Evaluation loop: no insights surfaced');
        setAiEvaluations([]);
      }
    } catch (err) {
      console.error('[WorkflowsTab] 🧠 Evaluation loop failed:', err);
    } finally {
      setEvalLoopRunning(false);
    }
  }, [userId]);

  // ── Handlers ──
  const handleNew = useCallback(async () => {
    if (!userId) return;
    try {
      const name = `Workflow – ${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ${new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}`;
      const res = await fetch('/api/canvas-workflows', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-User-Id': userId },
        body: JSON.stringify({ name, nodes: [], connections: {}, settings: {}, meta: {}, tags: [] }),
      });
      const r = await res.json(); if (!r.success) throw new Error(r.error);
      const w = r.data;
      const newWf: CanvasWorkflow = { id: w.id, name: w.name, description: w.description, isActive: false, isArchived: false, createdAt: w.createdAt, updatedAt: w.updatedAt, nodeCount: 0 };
      setActiveWorkflow(newWf);
      setWorkflowName(w.name);
      setView('editor');
      isNewlyCreated.current = true;
      loadWorkflows();
    } catch (err: any) { toast.error(err.message); }
  }, [userId, loadWorkflows]);

  const handleOpen = useCallback((wf: CanvasWorkflow) => {
    isNewlyCreated.current = false;
    setActiveWorkflow(wf); setWorkflowName(wf.name); setView('editor');
  }, []);

  const handleBack = useCallback(() => {
    // Deactivate canvas organism (non-blocking)
    if (canvasId && userId) {
      fetch('/api/model/canvas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, action: 'deactivate', canvasId }),
      }).catch(() => {});
    }

    setView('home');
    setActiveWorkflow(null);
    setWorkflowName('');
    setActiveLensId(null);
    setActiveLensName(null);
    setActiveLensMetrics(null);
    setIsDockOpen(false);
    setIsCiroPanelOpen(false);
    setHasLensChanges(false);
    setCanvasId(null);
    setCanvasPulse(null);
    setAiEvaluations([]);
    loadWorkflows();
  }, [loadWorkflows, canvasId, userId]);

  const handleArchive = useCallback(async (wf: CanvasWorkflow, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!userId) return;
    try {
      await fetch(`/api/canvas-workflows/${wf.id}`, { method: 'DELETE', headers: { 'X-User-Id': userId } });
      toast.success('Workflow archived'); loadWorkflows();
    } catch { toast.error('Failed to archive'); }
  }, [userId, loadWorkflows]);

  // ── 🔎 Lens handlers ──
  const handleOpenLens = useCallback(() => { setShowLensCenter(true); }, []);
  const handleLensClose = useCallback(() => { setShowLensCenter(false); }, []);

  const handleLensActivate = useCallback(async (lensId: string, projection: any) => {
    setActiveLensId(lensId);
    setActiveLensName(projection.name);
    setActiveLensMetrics({
      totalTypes: projection.metrics?.totalTypes || 0,
      totalObjects: projection.metrics?.totalObjects || 0,
      avgHealth: projection.metrics?.avgHealth || 0,
    });
    setShowLensCenter(false);
    setHasLensChanges(false);

    // ── 🧬 STEP 1: Materialize Canvas Organism ──
    if (activeWorkflow && userId) {
      let newCanvasId: string | null = null;

      try {
        const res = await fetch('/api/model/canvas', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId,
            action: 'materialize',
            workflowId: activeWorkflow.id,
            lensId,
            name: projection.name || activeWorkflow.name,
          }),
        });
        const data = await res.json();
        if (data.success && data.canvasId) {
          newCanvasId = data.canvasId;
          setCanvasId(newCanvasId);

          if (data.organism?.pulse) {
            setCanvasPulse({
              health: data.organism.pulse.health,
              risk: data.organism.pulse.risk,
              objectCount: data.organism.pulse.objectCount,
              anomalyCount: data.organism.pulse.anomalyCount,
              typeCount: data.organism.pulse.typeCount,
              momentum: data.organism.pulse.momentum,
              driftScore: data.organism.pulse.driftScore,
              driftEvents: data.organism.pulse.driftEvents || [],
            });
          }
          console.log('[WorkflowsTab] 🧬 Canvas organism materialized:', newCanvasId);
        }
      } catch (err) {
        console.error('[WorkflowsTab] Canvas materialize failed:', err);
      }

      // Persist lens context (non-blocking)
      fetch('/api/canvas-workflows/context', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workflowId: activeWorkflow.id,
          userId,
          action: 'save',
          lensId,
          lensProjection: projection,
        }),
      }).catch(() => {});

      // ── 🧠 STEP 2: Wake the brain — run evaluation loop ──
      if (newCanvasId) {
        runEvaluationLoop(newCanvasId);
      }
    }

    toast.success(`Lens activated: ${projection.name}`, {
      description: `${projection.metrics?.totalTypes || 0} types · ${projection.metrics?.totalSegments || 0} segments`,
      duration: 4000,
    });
  }, [activeWorkflow, userId, runEvaluationLoop]);

  // ── 🔎 Dock handlers (now a modal, not sidebar) ──
  const handleToggleDock = useCallback(() => {
    setIsDockOpen(prev => {
      if (!prev) setDockInitialTab('scope'); // Default to scope when manually opening
      return !prev;
    });
  }, []);

  const handleDockClose = useCallback(() => { setIsDockOpen(false); }, []);

  const handleDockProjectionUpdate = useCallback((projection: any) => {
    if (projection.metrics) {
      setActiveLensMetrics({
        totalTypes: projection.metrics.totalTypes || 0,
        totalObjects: projection.metrics.totalObjects || 0,
        avgHealth: projection.metrics.avgHealth || 0,
      });
    }
    if (projection.name) setActiveLensName(projection.name);

    // Sync canvas scope after lens dock changes
    if (canvasId && userId) {
      fetch('/api/model/canvas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, action: 'sync_scope', canvasId }),
      }).then(res => res.json()).then(data => {
        if (data.hasChanges) {
          return fetch('/api/model/canvas', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId, action: 'pulse', canvasId }),
          });
        }
      }).then(res => res?.json()).then(data => {
        if (data?.pulse) {
          setCanvasPulse({
            health: data.pulse.health,
            risk: data.pulse.risk,
            objectCount: data.pulse.objectCount,
            anomalyCount: data.pulse.anomalyCount,
            typeCount: data.pulse.typeCount,
            momentum: data.pulse.momentum,
            driftScore: data.pulse.driftScore,
            driftEvents: data.pulse.driftEvents || [],
          });
        }
      }).catch(() => {});
    }
  }, [canvasId, userId]);

  // ── 🤖 Ciro handlers ──
  const handleToggleCiro = useCallback(() => {
    setIsCiroPanelOpen(prev => !prev);
  }, []);

  const handleCiroClose = useCallback(() => {
    setIsCiroPanelOpen(false);
  }, []);

  const handleCiroDataChange = useCallback(() => {
    if (canvasId && userId) {
      fetch('/api/model/canvas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, action: 'pulse', canvasId }),
      }).then(r => r.json()).then(data => {
        if (data.pulse) {
          setCanvasPulse({
            health: data.pulse.health,
            risk: data.pulse.risk,
            objectCount: data.pulse.objectCount,
            anomalyCount: data.pulse.anomalyCount,
            typeCount: data.pulse.typeCount,
            momentum: data.pulse.momentum,
            driftScore: data.pulse.driftScore,
            driftEvents: data.pulse.driftEvents || [],
          });
        }
      }).catch(() => {});
    }
  }, [canvasId, userId]);

  // ── 🧬 Canvas activation: when entering editor with existing canvas ──
  useEffect(() => {
    if (view !== 'editor' || !activeWorkflow || !userId || canvasId) return;
    let cancelled = false;

    const tryActivate = async () => {
      try {
        const res = await fetch('/api/model/canvas', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId, action: 'find', workflowId: activeWorkflow.id }),
        });
        const data = await res.json();
        if (cancelled) return;

        if (data.exists && data.canvasId) {
          const actRes = await fetch('/api/model/canvas', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId, action: 'activate', canvasId: data.canvasId }),
          });
          const actData = await actRes.json();
          if (cancelled) return;

          if (actData.success && actData.organism) {
            const org = actData.organism;
            setCanvasId(org.id);
            setActiveLensId(org.lensId);
            setActiveLensName(org.name);
            if (org.pulse) {
              setCanvasPulse({
                health: org.pulse.health,
                risk: org.pulse.risk,
                objectCount: org.pulse.objectCount,
                anomalyCount: org.pulse.anomalyCount,
                typeCount: org.pulse.typeCount,
                momentum: org.pulse.momentum,
                driftScore: org.pulse.driftScore,
                driftEvents: org.pulse.driftEvents || [],
              });
              setActiveLensMetrics({
                totalTypes: org.pulse.typeCount,
                totalObjects: org.pulse.objectCount,
                avgHealth: org.pulse.health,
              });
            }
            console.log('[WorkflowsTab] 🧬 Canvas organism reactivated:', org.id);

            // 🧠 Run evaluation loop on reactivation too
            runEvaluationLoop(org.id);
          }
        }
      } catch (err) {
        console.error('[WorkflowsTab] Canvas activation failed:', err);
      }
    };

    tryActivate();
    return () => { cancelled = true; };
  }, [view, activeWorkflow, userId, canvasId, runEvaluationLoop]);

  // ── 🧬 Periodic pulse refresh (every 90s) ──
  useEffect(() => {
    if (!canvasId || !userId) return;

    const refreshPulse = async () => {
      try {
        const res = await fetch('/api/model/canvas', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId, action: 'pulse', canvasId }),
        });
        const data = await res.json();
        if (data.pulse) {
          setCanvasPulse({
            health: data.pulse.health,
            risk: data.pulse.risk,
            objectCount: data.pulse.objectCount,
            anomalyCount: data.pulse.anomalyCount,
            typeCount: data.pulse.typeCount,
            momentum: data.pulse.momentum,
            driftScore: data.pulse.driftScore,
            driftEvents: data.pulse.driftEvents || [],
          });
          setActiveLensMetrics({
            totalTypes: data.pulse.typeCount,
            totalObjects: data.pulse.objectCount,
            avgHealth: data.pulse.health,
          });
          setHasLensChanges(data.pulse.driftScore > 0.1);

          // 🧠 Auto-trigger evaluation on significant drift
          if (data.pulse.driftScore > 0.15) {
            fetch('/api/canvas-workflows/evaluate', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                userId, canvasId,
                action: 'pulse_drift',
                driftScore: data.pulse.driftScore,
              }),
            }).then(r => r.json()).then(d => {
              if (d.success && d.data?.active?.length > 0) {
                setAiEvaluations(d.data.active);
              }
            }).catch(() => {});
          }
        }
      } catch {}
    };

    const interval = setInterval(refreshPulse, 90_000);
    return () => clearInterval(interval);
  }, [canvasId, userId]);

  // ── CanvasBody callbacks ──
  const handleExecute = useCallback(() => { toast.info('Executing…', { icon: '🚀' }); }, []);
  const handleSave = useCallback(() => { toast.success('Saved', { icon: '💾' }); }, []);
  const handleLoaded = useCallback((_id: string, name: string) => { setWorkflowName(name); }, []);
  const handleCreated = useCallback((id: string, name: string) => {
    setWorkflowName(name);
    if (activeWorkflow && id !== activeWorkflow.id) setActiveWorkflow(p => p ? { ...p, id, name } : null);
  }, [activeWorkflow]);

  // ── Derived data ──
  const nonArchived = useMemo(() => workflows.filter(w => !w.isArchived), [workflows]);
  const filtered = useMemo(() => {
    if (!searchQuery) return nonArchived;
    const q = searchQuery.toLowerCase();
    return nonArchived.filter(w => w.name.toLowerCase().includes(q) || w.description?.toLowerCase().includes(q));
  }, [nonArchived, searchQuery]);

  const homeList = useMemo(() => {
    switch (homeTab) {
      case 'recents': return [...filtered].sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt)).slice(0, 12);
      case 'active': return filtered.filter(w => w.isActive);
      case 'all': return filtered;
      case 'archived': return workflows.filter(w => w.isArchived);
      default: return filtered;
    }
  }, [filtered, homeTab, workflows]);

  const tabMeta: Record<HomeTab, { label: string; empty: string }> = {
    recents: { label: 'Recents', empty: 'No recent workflows' },
    active: { label: 'Active', empty: 'No active workflows' },
    all: { label: 'All workflows', empty: 'No workflows created yet' },
    archived: { label: 'Archived', empty: 'Nothing archived' },
  };

  // ═══════════════════════════════════════════════════════════════
  // EDITOR
  // ═══════════════════════════════════════════════════════════════

  if (view === 'editor') {
    if (!activeWorkflow) {
      return (
        <div className={styles.root}>
          <div className={styles.center}>
            <span className={styles.muted}>Workflow not found.</span>
            <button className={styles.btnGhost} onClick={() => { setView('home'); setActiveWorkflow(null); }}>← Back</button>
          </div>
        </div>
      );
    }

    return (
      <div className={styles.root}>
        {/* ── Elevated navigation bar ── */}
        <div className={styles.editorBar}>
          <div className={styles.editorBarLeft}>
            <button className={styles.editorBackBtn} onClick={handleBack}>
              <IconBack /> <span>Workflows</span>
            </button>
            <div className={styles.editorBarDivider} />
            <span className={styles.editorTitle}>{workflowName || activeWorkflow.name}</span>
          </div>
          <div className={styles.editorBarRight}>
            {/* 🧬 Canvas: Pulse-driven heartbeat or Add button */}
            {activeLensId && (canvasPulse || activeLensMetrics) ? (
              <LensHeartbeat
                userId={userId}
                lensId={activeLensId}
                lensName={activeLensName || 'Lens'}
                totalTypes={canvasPulse?.typeCount ?? activeLensMetrics?.totalTypes ?? 0}
                totalObjects={canvasPulse?.objectCount ?? activeLensMetrics?.totalObjects ?? 0}
                avgHealth={canvasPulse?.health ?? activeLensMetrics?.avgHealth ?? 0}
                momentum={canvasPulse?.momentum ?? 'stable'}
                driftScore={canvasPulse?.driftScore ?? 0}
                anomalyCount={canvasPulse?.anomalyCount ?? 0}
                isDockOpen={isDockOpen}
                hasChanges={hasLensChanges || aiEvaluations.length > 0}
                onToggleDock={handleToggleDock}
              />
            ) : (
              <button className={styles.contextBtn} onClick={handleOpenLens}>
                <IconLens />
                <span>Add Lens</span>
              </button>
            )}
            {/* 🤖 Ciro — Canvas AI Assistant */}
            {canvasId && (
              <>
                <div className={styles.editorBarDivider} />
                <button
                  className={styles.contextBtn}
                  onClick={handleToggleCiro}
                  title={isCiroPanelOpen ? 'Close Ciro' : 'Open Ciro'}
                  style={isCiroPanelOpen ? {
                    background: 'rgba(59, 130, 246, 0.1)',
                    borderColor: 'rgba(59, 130, 246, 0.3)',
                    color: '#3b82f6',
                  } : undefined}
                >
                  <IconCiro />
                  <span>Ciro</span>
                  {ciroUnreadCount > 0 && (
                    <span className={styles.ciroBadge}>{ciroUnreadCount}</span>
                  )}
                </button>
              </>
            )}
            <div className={styles.editorBarDivider} />
            <span className={styles.editorMeta}>Edited {timeAgo(activeWorkflow.updatedAt)}</span>
          </div>
        </div>

        {/* ── Canvas body + Ciro sidebar ── */}
        <div style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>
          <div className={styles.editorCanvas} style={{ flex: 1, overflow: 'hidden' }}>
            <div className={styles.editorCanvasInner}>
              <CanvasBody
                darkMode={darkMode}
                workflowId={activeWorkflow.id}
                autosaveEnabled={true}
                autosaveDelay={2000}
                onExecute={handleExecute}
                onSave={handleSave}
                onWorkflowLoaded={handleLoaded}
                onWorkflowCreated={handleCreated}
              />
            </div>
          </div>

          {/* 🤖 Ciro Panel — canvas-scoped AI assistant */}
          {isCiroPanelOpen && canvasId && (
            <CiroPanel
              userId={userId}
              canvasId={canvasId}
              activeTypeName={activeLensName}
              canvasName={activeLensName || workflowName || undefined}
              onDataChange={handleCiroDataChange}
              onClose={handleCiroClose}
              onUnreadChange={setCiroUnreadCount}
            />
          )}
        </div>

        {/* 🔎 Lens Command Center (wizard modal) */}
        {showLensCenter && userId && (
          <LensCommandCenter
            userId={userId}
            isOpen={showLensCenter}
            onClose={handleLensClose}
            onActivate={handleLensActivate}
            canvasId={activeWorkflow.id}
          />
        )}

        {/* 🔎 Lens Dock — NOW A FULL-SCREEN MODAL COMMAND CENTER */}
        {isDockOpen && activeLensId && (
          <LensDock
            userId={userId}
            lensId={activeLensId}
            canvasId={canvasId}
            isOpen={isDockOpen}
            onClose={handleDockClose}
            onProjectionUpdate={handleDockProjectionUpdate}
            initialTab={dockInitialTab}
            initialEvaluations={aiEvaluations}
          />
        )}
      </div>
    );
  }

  // ═══════════════════════════════════════════════════════════════
  // EXPLORE
  // ═══════════════════════════════════════════════════════════════

  if (view === 'explore') {
    return (
      <div className={styles.root}>
        <div className={styles.pageWrap}>
          <div className={styles.pageInner}>
            <div className={styles.exploreHeader}>
              <button className={styles.btnGhost} onClick={() => setView('home')}>
                <IconBack /> Homepage
              </button>
              <div className={styles.searchBox}>
                <IconSearch />
                <input className={styles.searchInput} placeholder="Search workflows…" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} autoFocus />
              </div>
            </div>

            <p className={styles.exploreCount}>{filtered.length} workflow{filtered.length !== 1 ? 's' : ''}</p>

            <div className={styles.listWrap}>
              {isLoading ? <LoadingState /> : filtered.length === 0 ? <EmptyState text="No workflows found" hint="Create one to get started" /> : (
                filtered.map(wf => <WorkflowRow key={wf.id} wf={wf} onOpen={handleOpen} onArchive={handleArchive} />)
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ═══════════════════════════════════════════════════════════════
  // HOME
  // ═══════════════════════════════════════════════════════════════

  return (
    <div className={styles.root}>
      <div className={styles.pageWrap}>
        <div className={styles.pageInner}>

          <div className={styles.homeHead}>
            <div>
              <h1 className={styles.homeTitle}>Workflows</h1>
              <p className={styles.homeSub}>Build and manage your automation pipelines</p>
            </div>
          </div>

          <div className={styles.homeActions}>
            <div className={styles.searchBox}>
              <IconSearch />
              <input className={styles.searchInput} placeholder="Search workflows, templates…" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} onFocus={() => setView('explore')} />
            </div>
            <div className={styles.actionsDivider} />
            <button className={styles.btnPrimary} onClick={handleNew}><IconPlus /> New workflow</button>
          </div>

          <div className={styles.cards}>
            <div className={styles.card} onClick={() => setView('explore')}>
              <div className={styles.cardHead}><IconWorkflow /><span className={styles.cardBadge}>{nonArchived.length}</span></div>
              <h3 className={styles.cardTitle}>Workflows</h3>
              <p className={styles.cardDesc}>Automation pipelines with a visual node editor and execution engine.</p>
              <span className={styles.cardLink}>Explore <IconChevron /></span>
            </div>
            <div className={`${styles.card} ${styles.cardDisabled}`}>
              <div className={styles.cardHead}><IconTemplate /><span className={styles.cardBadge}>Soon</span></div>
              <h3 className={styles.cardTitle}>Templates</h3>
              <p className={styles.cardDesc}>Pre-built workflow templates for common automation patterns.</p>
              <span className={styles.cardLink}>Explore <IconChevron /></span>
            </div>
          </div>

          <div className={styles.tabs}>
            {(['recents', 'active', 'all', 'archived'] as HomeTab[]).map(tab => (
              <button key={tab} className={`${styles.tab} ${homeTab === tab ? styles.tabActive : ''}`} onClick={() => setHomeTab(tab)}>
                {tabMeta[tab].label}
              </button>
            ))}
          </div>

          <div className={styles.table}>
            <div className={styles.tableHead}>
              <span className={styles.tableCol}>Files</span>
              <span className={styles.tableCol}>Creator</span>
              <span className={styles.tableCol}>Last modified</span>
            </div>

            {isLoading ? <LoadingState /> : homeList.length === 0 ? <EmptyState text={tabMeta[homeTab].empty} /> : (
              homeList.map(wf => <WorkflowRow key={wf.id} wf={wf} onOpen={handleOpen} onArchive={handleArchive} showCreator={user?.emailAddresses?.[0]?.emailAddress} />)
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// SUB-COMPONENTS
// ─────────────────────────────────────────────────────────────────

function WorkflowRow({ wf, onOpen, onArchive, showCreator }: {
  wf: CanvasWorkflow;
  onOpen: (w: CanvasWorkflow) => void;
  onArchive: (w: CanvasWorkflow, e: React.MouseEvent) => void;
  showCreator?: string;
}) {
  return (
    <div className={styles.row} onClick={() => onOpen(wf)}>
      <div className={styles.rowIcon}><IconSmallWf /></div>
      <div className={styles.rowInfo}>
        <span className={styles.rowName}>{wf.name}</span>
        <span className={styles.rowMeta}>
          {showCreator || `${wf.nodeCount || 0} nodes`}
          {wf.isActive && <span className={styles.badgeActive}>Active</span>}
          {wf.isArchived && <span className={styles.badgeArchived}>Archived</span>}
        </span>
      </div>
      <span className={styles.rowTime}>{timeAgo(wf.updatedAt)}</span>
      {!wf.isArchived && (
        <button className={styles.rowAction} onClick={e => onArchive(wf, e)} title="Archive">
          <IconArchive />
        </button>
      )}
      <span className={styles.rowChevron}><IconChevron /></span>
    </div>
  );
}

function LoadingState() {
  return (
    <div className={styles.center}>
      <div className={styles.spinner} />
      <span className={styles.muted}>Loading…</span>
    </div>
  );
}

function EmptyState({ text, hint }: { text: string; hint?: string }) {
  return (
    <div className={styles.empty}>
      <IconEmpty />
      <span className={styles.emptyText}>{text}</span>
      {hint && <span className={styles.emptyHint}>{hint}</span>}
    </div>
  );
}