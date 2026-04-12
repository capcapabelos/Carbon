// components/workspace/tabs/graphs/home/GraphHome.tsx
// ═══════════════════════════════════════════════════════════════════
// Graphs — Home view
// ═══════════════════════════════════════════════════════════════════
//
// Top-level grid of every graph the user owns (project_files rows of
// type='graph'). Each card is a macOS-window-style preview that opens
// the graph editor on click. The "New graph" button pops the
// CreateGraphModal which persists the row before opening it.
//
// Structure:
//   ┌ Top nav (Graphs)
//   ├ Header  → title + subtitle
//   ├ Tabs    → instances / explore
//   └ Section
//       ├ instances → actions (search + New graph) + grid of window cards
//       └ explore   → (empty for now)
//

'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@clerk/nextjs';
import { toast } from 'sonner';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import {
  compileCatalog,
  isAbortError,
  type Diagnostic,
} from '@/lib/graphs/persistence';
import styles from './graphHome.module.css';
import CreateGraphModal from './CreateGraphModal';
import RunImportModal from './RunImportModal';
import Image from 'next/image';
import { IntegrationRegistry } from '@/app/dashboard/integraciones/lib/registry';
import GraphPreview, {
  type GraphPreviewNode,
  type GraphPreviewEdge,
} from './GraphPreview';

// Brand colour for every graph icon — matches the saved project_files
// row's metadata.color.
const GRAPH_ICON_COLOR = '#2d72d2';

// ─────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────

interface GraphItem {
  id: string;
  name: string;
  /** ISO date string — last edited */
  updatedAt: string;
  /** Approximate node/edge counts to render in the footer meta line. */
  nodeCount: number;
  edgeCount: number;
  /** Whether to render the empty preview state. */
  isEmpty?: boolean;
  /** Node positions/types fed to the in-card SVG preview. */
  previewNodes?: GraphPreviewNode[];
  /** Edge endpoints fed to the in-card SVG preview. */
  previewEdges?: GraphPreviewEdge[];
}

/** Raw row shape returned by /api/projects?scope=graphs. */
interface RawGraphRow {
  id: string;
  name: string;
  type: 'graph';
  project_id: string | null;
  parent_id: string | null;
  source_id: string | null;
  metadata: Record<string, any> | null;
  created_at: string;
  updated_at: string;
  /**
   * Embedded `graphs` satellite row(s). PostgREST surfaces 1:1
   * embeds as either a single object OR a length-0/1 array depending
   * on schema-cache state and the version it detects the FK from
   * (graphs.file_id is UNIQUE → PostgREST classifies it as 1:1, which
   * historically returned an object; newer versions normalise to an
   * array). `rowToItem` handles BOTH shapes so the home grid is
   * resilient across PostgREST upgrades.
   */
  graphs?:
    | Array<{
        state: { nodes?: unknown[]; edges?: unknown[] } | string | null;
        updated_at: string;
      }>
    | {
        state: { nodes?: unknown[]; edges?: unknown[] } | string | null;
        updated_at: string;
      }
    | null;
}

/**
 * Coerce a value into a finite number, returning NaN if it can't.
 * graphology stores node coordinates as JS numbers, but a JSONB
 * round-trip through certain Postgres/PostgREST versions can stringify
 * very small/large numerics — `Number(string)` recovers them. Anything
 * non-numeric collapses to NaN so the downstream filter can drop it.
 */
function toFiniteNumber(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  if (typeof v === 'string' && v.length > 0) {
    const n = Number(v);
    return Number.isFinite(n) ? n : NaN;
  }
  return NaN;
}

function rowToItem(row: RawGraphRow): GraphItem {
  // ── Normalise the embed ──────────────────────────────────────
  // PostgREST returns 1:1 embeds as an object on some versions and an
  // array on others. Collapse both to a single `persisted` value so
  // the rest of this function doesn't have to care.
  const persisted = Array.isArray(row.graphs)
    ? row.graphs[0]
    : (row.graphs ?? undefined);

  // ── Normalise the state blob ─────────────────────────────────
  // JSONB columns nearly always come back parsed, but a few client
  // configurations leak the raw string through — handle that too so
  // an upstream change doesn't silently zero out every preview.
  let state: { nodes?: unknown[]; edges?: unknown[] } = {};
  const rawState = persisted?.state;
  if (rawState && typeof rawState === 'object') {
    state = rawState as { nodes?: unknown[]; edges?: unknown[] };
  } else if (typeof rawState === 'string' && rawState.length > 0) {
    try {
      state = JSON.parse(rawState);
    } catch {
      /* leave as empty — corrupt JSON shouldn't crash the home grid */
    }
  }

  const rawNodes = Array.isArray(state.nodes) ? state.nodes : [];
  const rawEdges = Array.isArray(state.edges) ? state.edges : [];
  const nodeCount = rawNodes.length;
  const edgeCount = rawEdges.length;

  // Project the persisted state into the minimal shape GraphPreview
  // needs. Coerce x/y through toFiniteNumber so stringified coords
  // are recovered. We keep BOTH the positioned nodes (`positioned`)
  // and the full set of node ids — if the persisted row has nodes
  // but none of them carry coords (very old or partially-written
  // state), we synthesise a circular layout so the preview still
  // shows *something* meaningful instead of falling through to the
  // empty-state icon.
  const positioned: GraphPreviewNode[] = [];
  const allIds: string[] = [];
  const allTypes: (string | undefined)[] = [];

  for (const n of rawNodes as any[]) {
    const id = String(n?.id ?? '');
    if (!id) continue;
    const type = typeof n?.type === 'string' ? n.type : undefined;
    allIds.push(id);
    allTypes.push(type);
    const x = toFiniteNumber(n?.x);
    const y = toFiniteNumber(n?.y);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      positioned.push({ id, x, y, type });
    }
  }

  let previewNodes: GraphPreviewNode[];
  if (positioned.length > 0) {
    previewNodes = positioned;
  } else if (allIds.length > 0) {
    // Synthesise a circular layout — radius 100 in arbitrary units;
    // GraphPreview's viewBox math will scale it to fit either way.
    const r = 100;
    previewNodes = allIds.map((id, i) => {
      const theta = (2 * Math.PI * i) / allIds.length;
      return {
        id,
        x: r * Math.cos(theta),
        y: r * Math.sin(theta),
        type: allTypes[i],
      };
    });
  } else {
    previewNodes = [];
  }

  const previewEdges: GraphPreviewEdge[] = (rawEdges as any[])
    .map((e: any) => ({
      id: typeof e?.id === 'string' ? e.id : undefined,
      source: String(e?.source ?? ''),
      target: String(e?.target ?? ''),
    }))
    .filter((e) => e.source && e.target);

  // Real "last edited" prefers graphs.updated_at — that trigger fires
  // on every canvas PATCH (start_mode, credential_id, config, state)
  // whereas project_files.updated_at only moves when the workspace
  // tree mutates the file row (rename, move, …). Fall back to the
  // file row's timestamp for graphs without a satellite yet.
  const updatedAt = persisted?.updated_at || row.updated_at;

  return {
    id: row.id,
    name: row.name || 'Untitled graph',
    updatedAt,
    nodeCount,
    edgeCount,
    isEmpty: nodeCount === 0,
    previewNodes,
    previewEdges,
  };
}

/** Raw row from graph_import_runs. */
interface ImportRun {
  id: string;
  graph_id: string;
  graph_name: string;
  catalog_id: string;
  catalog_version: number | null;
  service: string | null;
  status: 'queued' | 'pending' | 'running' | 'success' | 'failed';
  error: string | null;
  node_label_count: number;
  edge_label_count: number;
  property_count: number;
  duration_ms: number | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
}

/** Schema-level merged view returned by /api/graphs/explorer?view=schema */
interface SchemaNodeLabel {
  label: string;
  datasetIds: string[];
  properties: Array<{ name: string; column: string; dataType: string; isId: boolean }>;
  idColumns: string[];
  sources: Array<{ graphId: string; graphName: string; service: string | null }>;
  instanceCount: number;
}

interface SchemaEdgeLabel {
  label: string;
  sourceLabel: string;
  targetLabel: string;
  datasetIds: string[];
  properties: Array<{ name: string; column: string; dataType: string }>;
  sources: Array<{ graphId: string; graphName: string; service: string | null }>;
  instanceCount: number;
}

interface SchemaView {
  nodeLabels: SchemaNodeLabel[];
  edgeLabels: SchemaEdgeLabel[];
  totalInstances: number;
  totalNodeLabels: number;
  totalEdgeLabels: number;
  totalProperties: number;
}

type HomeTab = 'instances' | 'explore' | 'jobs';

// ─────────────────────────────────────────────────────────────────
// GraphHome — top-level view
// ─────────────────────────────────────────────────────────────────

interface GraphHomeProps {
  /** Fires when the user opens an existing graph or creates a new one. */
  onOpenGraph?: (graphId?: string, graphName?: string) => void;
  /** If set, the home opens on this tab instead of 'instances'. */
  initialTab?: 'instances' | 'explore' | 'jobs' | null;
}

// Exit animation duration — must match the .windowRemoving CSS
// transition. Anything > the perceived motion looks sluggish, anything
// < clips the fade. 320 ms hits the sweet spot for the cubic-bezier
// curve below.
const REMOVE_ANIM_MS = 320;

// Inline style block for the toast — kept here so the elegant red
// gradient travels with the toast call rather than living in a global
// CSS file the user has to grep for. Sonner accepts plain CSSProperties
// and merges them onto the toast root, overriding its theme defaults.
const REMOVE_TOAST_STYLE: React.CSSProperties = {
  background:
    'linear-gradient(180deg, rgba(45, 12, 14, 0.96) 0%, rgba(28, 6, 8, 0.96) 100%)',
  color: '#ffd9d9',
  border: '1px solid rgba(239, 68, 68, 0.35)',
  borderRadius: '10px',
  boxShadow:
    '0 10px 32px rgba(239, 68, 68, 0.18), 0 0 0 1px rgba(239, 68, 68, 0.08)',
  backdropFilter: 'blur(14px)',
  WebkitBackdropFilter: 'blur(14px)',
  fontWeight: 500,
  letterSpacing: '0.01em',
};

// Same glass-card approach for schema-validation failures — warm amber
// tint so the user distinguishes "schema needs fixing" from the harsh
// red of a destructive action.
const VALIDATION_TOAST_STYLE: React.CSSProperties = {
  background:
    'linear-gradient(180deg, rgba(50, 30, 8, 0.96) 0%, rgba(30, 16, 4, 0.96) 100%)',
  color: '#ffe4b5',
  border: '1px solid rgba(245, 158, 11, 0.35)',
  borderRadius: '10px',
  boxShadow:
    '0 10px 32px rgba(245, 158, 11, 0.18), 0 0 0 1px rgba(245, 158, 11, 0.08)',
  backdropFilter: 'blur(14px)',
  WebkitBackdropFilter: 'blur(14px)',
  fontWeight: 500,
  letterSpacing: '0.01em',
};

export default function GraphHome({ onOpenGraph, initialTab }: GraphHomeProps = {}) {
  const { userId } = useAuth();
  // trackRecent is sourced directly from the workspace ctx so opening
  // a graph card from the home grid pins it under the new `'graph'`
  // icon (blue bp graph). The legacy `'twin'` TabType key is reused
  // by the workspace router for the new Graphs feature, so a deep
  // link via { viewType: 'twin', deepState: { graphId } } lands the
  // user back in the right canvas when they click the recent.
  const { trackRecent } = useWorkspace();
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<HomeTab>(initialTab || 'instances');

  // Sync tab when initialTab changes (e.g. returning from canvas after import)
  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  const [graphs, setGraphs] = useState<GraphItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  // Graph currently targeted by the Run Import modal (null = closed).
  const [importTarget, setImportTarget] = useState<{ id: string; name: string; catalogId: string } | null>(null);
  // ID of the graph currently being validated before an import. While
  // non-null the card's Import item shows a spinner so the user knows
  // the system is working.
  const [validatingId, setValidatingId] = useState<string | null>(null);
  // Cards currently playing the exit animation. Membership flips on
  // `.windowRemoving`, then the row is spliced out of `graphs` once
  // the transition wraps so the grid reflow happens *after* the fade.
  const [removingIds, setRemovingIds] = useState<Set<string>>(() => new Set());
  // Import jobs state
  const [importRuns, setImportRuns] = useState<ImportRun[]>([]);
  const [runsLoading, setRunsLoading] = useState(false);
  // Explorer state
  const [explorerCount, setExplorerCount] = useState(0);
  const [schemaView, setSchemaView] = useState<SchemaView | null>(null);
  const [schemaLoading, setSchemaLoading] = useState(false);

  // ── Fetch every project_files row of type='graph' for this user ──
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(`/api/projects?userId=${encodeURIComponent(userId)}&scope=graphs`)
      .then(r => r.json())
      .then((data: { graphs?: RawGraphRow[]; error?: string }) => {
        if (cancelled) return;
        if (data.error) throw new Error(data.error);
        setGraphs((data.graphs || []).map(rowToItem));
      })
      .catch(err => { if (!cancelled) setError(err.message || 'Failed to load graphs'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [userId]);

  // ── Fetch explorer entry count on mount ──
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    fetch(`/api/graphs/explorer?userId=${encodeURIComponent(userId)}&count=true`)
      .then(r => r.json())
      .then((data: { count?: number }) => {
        if (!cancelled) setExplorerCount(data.count ?? 0);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [userId]);

  // ── Fetch schema view when explore tab is active ──
  useEffect(() => {
    if (tab !== 'explore' || !userId || explorerCount === 0) return;
    let cancelled = false;
    setSchemaLoading(true);
    fetch(`/api/graphs/explorer?userId=${encodeURIComponent(userId)}&view=schema`)
      .then(r => r.json())
      .then((data: { schema?: SchemaView }) => {
        if (!cancelled) setSchemaView(data.schema ?? null);
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setSchemaLoading(false); });
    return () => { cancelled = true; };
  }, [tab, userId, explorerCount]);

  // ── Fetch import runs when jobs tab is active ──
  // Auto-polls every 2s while any run is in a non-terminal state
  // (queued / running) so the user sees live progress. Stops polling
  // once every run has settled (success / failed).
  useEffect(() => {
    if (tab !== 'jobs' || !userId) return;
    let cancelled = false;
    let intervalId: ReturnType<typeof setInterval> | null = null;

    const fetchRuns = (isFirst: boolean) => {
      if (isFirst) setRunsLoading(true);
      fetch(`/api/graphs/import?userId=${encodeURIComponent(userId)}`)
        .then(r => r.json())
        .then((data: { runs?: ImportRun[]; error?: string }) => {
          if (cancelled) return;
          if (data.error) throw new Error(data.error);
          const runs = data.runs || [];
          setImportRuns(runs);

          // If no active jobs remain, stop polling
          const hasActive = runs.some(
            r => r.status === 'queued' || r.status === 'running',
          );
          if (!hasActive && intervalId) {
            clearInterval(intervalId);
            intervalId = null;
          }
          // If active jobs appeared and we're not polling yet, start
          if (hasActive && !intervalId && !cancelled) {
            intervalId = setInterval(() => fetchRuns(false), 2000);
          }
        })
        .catch(err => {
          if (!cancelled) console.warn('[GraphHome] Failed to load import runs', err);
        })
        .finally(() => { if (!cancelled && isFirst) setRunsLoading(false); });
    };

    fetchRuns(true);
    // Always start polling on mount — first fetch decides whether to keep it
    intervalId = setInterval(() => fetchRuns(false), 2000);

    return () => {
      cancelled = true;
      if (intervalId) clearInterval(intervalId);
    };
  }, [tab, userId]);

  const filtered = graphs.filter(g =>
    g.name.toLowerCase().includes(search.trim().toLowerCase()),
  );

  // ── Remove a graph from the list + the database ──
  // Two-phase removal:
  //   1. Mark the card as `removing` → CSS plays the fade-out for
  //      REMOVE_ANIM_MS. The row stays in `graphs` so the grid keeps
  //      its slot during the transition (no jarring reflow snap).
  //   2. After the animation, splice it out of `graphs` and fire the
  //      hard-delete request. We hard-delete (`permanent=true`) so
  //      both the project_files row AND its `graphs` satellite are
  //      physically gone — the FK on graphs.file_id is ON DELETE
  //      CASCADE, so the satellite is wiped automatically when the
  //      file row drops.
  // On API failure we splice the card back in at its original
  // position and surface the error via the toast — the user never
  // loses a card to a transient network blip.
  const handleRemoveGraph = useCallback(
    (graphId: string) => {
      if (!userId) return;
      // Snapshot for rollback BEFORE the animation kicks in.
      const idx = graphs.findIndex(g => g.id === graphId);
      if (idx === -1) return;
      const snapshot = graphs[idx];

      // Phase 1 — flip into the removing set; CSS picks up the class.
      setRemovingIds(prev => {
        if (prev.has(graphId)) return prev;
        const next = new Set(prev);
        next.add(graphId);
        return next;
      });

      // Phase 2 — after the exit animation, drop the row + fire DELETE.
      window.setTimeout(async () => {
        setGraphs(prev => prev.filter(g => g.id !== graphId));
        setRemovingIds(prev => {
          if (!prev.has(graphId)) return prev;
          const next = new Set(prev);
          next.delete(graphId);
          return next;
        });

        try {
          // Hard delete: project_files row is physically removed and
          // the FK CASCADE on graphs.file_id wipes the satellite row.
          const url =
            `/api/projects?userId=${encodeURIComponent(userId)}` +
            `&id=${encodeURIComponent(graphId)}` +
            `&type=file&permanent=true`;
          const res = await fetch(url, { method: 'DELETE' });
          const body = await res.json().catch(() => ({}));
          if (!res.ok || body?.error) {
            throw new Error(body?.error || `HTTP ${res.status}`);
          }
          toast.success('Graph instance removed', {
            duration: 2600,
            style: REMOVE_TOAST_STYLE,
            // Custom red trash glyph in place of the default green check.
            icon: (
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#ef4444" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 4h10" />
                <path d="M5 4V2.5A1 1 0 016 1.5h4a1 1 0 011 1V4" />
                <path d="M4 4l.7 9a1 1 0 001 .9h4.6a1 1 0 001-.9L12 4" />
              </svg>
            ),
          });
        } catch (err: any) {
          // Restore the card at its original position so the user
          // doesn't notice the failure as a vanished card.
          setGraphs(prev => {
            const insertAt = Math.min(idx, prev.length);
            const next = [...prev];
            next.splice(insertAt, 0, snapshot);
            return next;
          });
          toast.error(err?.message || 'Failed to remove graph', {
            duration: 4200,
            style: REMOVE_TOAST_STYLE,
          });
        }
      }, REMOVE_ANIM_MS);
    },
    [userId, graphs],
  );

  // ── Open a graph + pin it to recents ────────────────────────────
  // Centralised so card click, post-create open, and any future entry
  // points all share the same recents wiring. The `nav.viewType` is
  // `'twin'` because the workspace router still uses that legacy key
  // for the new Graphs feature; `deepState.graphId` lets the recents
  // flyout deep-link the user back into this exact canvas.
  const handleOpenGraph = useCallback(
    (id: string, name: string) => {
      onOpenGraph?.(id, name);
      trackRecent({
        key: `graphs:${id}`,
        iconType: 'graph',
        label: name || 'Untitled graph',
        path: `Graphs > ${name || 'Untitled graph'}`,
        color: '#2d72d2',
        nav: {
          viewType: 'twin',
          viewLabel: name || 'Untitled graph',
          deepState: { graphId: id, graphName: name },
        },
      });
    },
    [onOpenGraph, trackRecent],
  );

  // ── Validate schema then open the Run Import modal ─────────────
  // Two-gate flow:
  //   1. Compile the catalog — this runs the full extract → validate
  //      → compile pipeline server-side and returns every diagnostic.
  //   2. Count errors (level='error'). Warnings pass through — they're
  //      informational and shouldn't block a user who wants to import.
  //   3a. Zero errors → open the RunImportModal.
  //   3b. One or more errors → surface a warm-amber Sonner toast that
  //       tells the user exactly how many node / edge errors exist and
  //       asks them to fix the schema before importing.
  //
  // While the pipeline runs, `validatingId` is set so the card's
  // Import menu item can swap its icon to a spinner.
  const validateAbortRef = useRef<AbortController | null>(null);

  const handleImport = useCallback(
    async (graphId: string, graphName: string) => {
      if (!userId || validatingId) return;

      // Cancel any stale in-flight validation.
      validateAbortRef.current?.abort();
      const ctrl = new AbortController();
      validateAbortRef.current = ctrl;

      setValidatingId(graphId);

      // Progressive toast — visible from the first frame so the user
      // knows the system is working. Sonner's `toast.loading` returns
      // a stable id we can later dismiss or replace in-place.
      const toastId = toast.loading('Validating schema…', {
        description: 'Checking nodes and edges before import.',
      });

      try {
        const catalog = await compileCatalog(graphId, userId, {
          signal: ctrl.signal,
        });

        if (ctrl.signal.aborted) {
          toast.dismiss(toastId);
          return;
        }

        const diagnostics = Array.isArray(catalog.diagnostics)
          ? catalog.diagnostics
          : [];
        const errors = diagnostics.filter(
          (d: Diagnostic) => d.level === 'error',
        );

        if (errors.length === 0) {
          // All green — dismiss toast, open the import modal.
          toast.dismiss(toastId);
          // Flush the dismiss before opening — React batches state
          // updates inside async callbacks, so we yield a microtask
          // to guarantee the render cycle completes before setting
          // the new state that mounts the modal.
          await new Promise((r) => setTimeout(r, 0));
          setImportTarget({ id: graphId, name: graphName, catalogId: catalog.id });
        } else {
          // Summarise node vs edge errors so the user knows where to look.
          const nodeErrs = errors.filter((d) => d.target.kind === 'node').length;
          const edgeErrs = errors.filter((d) => d.target.kind === 'edge').length;

          const parts: string[] = [];
          if (nodeErrs > 0) parts.push(`${nodeErrs} node${nodeErrs !== 1 ? 's' : ''}`);
          if (edgeErrs > 0) parts.push(`${edgeErrs} edge${edgeErrs !== 1 ? 's' : ''}`);
          const breakdown = parts.join(' and ');

          toast.error(
            `${errors.length} schema error${errors.length !== 1 ? 's' : ''} found`,
            {
              id: toastId,
              description: `Fix ${breakdown} with errors before importing. Open the graph to see details.`,
              duration: 5000,
              style: VALIDATION_TOAST_STYLE,
              icon: (
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#f59e0b" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M8 1.5L1 14h14L8 1.5z" />
                  <path d="M8 6v4" />
                  <circle cx="8" cy="12" r="0.5" fill="#f59e0b" stroke="none" />
                </svg>
              ),
            },
          );
        }
      } catch (err) {
        if (isAbortError(err)) {
          toast.dismiss(toastId);
          return;
        }
        const msg = err instanceof Error ? err.message : 'Network error';
        toast.error('Could not validate schema', {
          id: toastId,
          description: msg,
          duration: 4200,
          style: VALIDATION_TOAST_STYLE,
        });
      } finally {
        if (!ctrl.signal.aborted) setValidatingId(null);
      }
    },
    [userId, validatingId],
  );

  return (
    <div className={styles.root}>
      {/* ── Persistent top nav ── */}
      <div className={styles.topNav}>
        <span className={styles.topNavIcon}>
          {renderIconByName('graph', 20, GRAPH_ICON_COLOR)}
        </span>
        <span className={styles.topNavTitle}>Graphs</span>
      </div>

      <div className={styles.pageWrap}>
        <div className={styles.pageInner}>

          {/* ── Header ── */}
          <div className={styles.head}>
            <div>
              <h1 className={styles.title}>Graphs</h1>
              <p className={styles.sub}>
                Build navigable graphs over your data.
              </p>
            </div>
          </div>

          {/* ── Tabs ── */}
          <div className={styles.tabs}>
            {(['instances', 'explore', 'jobs'] as HomeTab[]).map(t => (
              <button
                key={t}
                type="button"
                className={`${styles.tab} ${tab === t ? styles.tabActive : ''}`}
                onClick={() => setTab(t)}
              >
                {TAB_LABELS[t]}
              </button>
            ))}
          </div>

          {tab === 'instances' && (
            <>
              {/* ── Actions: search + new — scoped to the instances tab,
                    since explore doesn't operate on the graph list. ── */}
              <div className={styles.actions}>
                <div className={styles.searchBox}>
                  {renderIconByName('search', 14, 'currentColor')}
                  <input
                    className={styles.searchInput}
                    placeholder="Search graphs…"
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                  />
                </div>
                <div className={styles.actionsDivider} />
                <button className={styles.btnPrimary} type="button" onClick={() => setShowCreateModal(true)}>
                  New graph instance
                </button>
              </div>

              {/* ── Toolbar: count ── */}
              <div className={styles.toolbar}>
                <span className={styles.count}>
                  {filtered.length} graph{filtered.length !== 1 ? 's' : ''}
                </span>
              </div>

              {/* ── Grid ── */}
              {loading ? (
                <div className={styles.empty}>
                  <span className={styles.emptyText}>Loading graphs…</span>
                </div>
              ) : error ? (
                <div className={styles.empty}>
                  <span className={styles.emptyText}>Couldn't load graphs</span>
                  <span className={styles.emptyHint}>{error}</span>
                </div>
              ) : filtered.length === 0 ? (
                <div className={styles.empty}>
                  {renderIconByName('graph', 46, GRAPH_ICON_COLOR)}
                  <span className={styles.emptyText}>
                    {search.trim() ? 'No graphs match your search' : 'No graphs yet'}
                  </span>
                  <span className={styles.emptyHint}>
                    Create your first graph to start exploring your data as a
                    navigable network.
                  </span>
                </div>
              ) : (
                <div className={styles.grid}>
                  {filtered.map(g => (
                    <GraphCard
                      key={g.id}
                      graph={g}
                      isRemoving={removingIds.has(g.id)}
                      isValidating={validatingId === g.id}
                      onOpen={() => handleOpenGraph(g.id, g.name)}
                      onImport={() => handleImport(g.id, g.name)}
                      onRemove={() => handleRemoveGraph(g.id)}
                    />
                  ))}
                </div>
              )}
            </>
          )}

          {tab === 'explore' && (
            <div className={styles.exploreSection}>
              {explorerCount === 0 ? (
                <>
                  <h2 className={styles.exploreTitle}>Graph Explorer</h2>
                  <div className={styles.empty}>
                    {renderIconByName('graph', 46, GRAPH_ICON_COLOR)}
                    <span className={styles.emptyText}>No graph data yet</span>
                    <span className={styles.emptyHint}>
                      Import at least one graph instance to unlock the explorer.
                    </span>
                    <button
                      type="button"
                      className={styles.btnSecondary}
                      onClick={() => setTab('instances')}
                    >
                      Go to Instances
                    </button>
                  </div>
                </>
              ) : schemaLoading || !schemaView ? (
                <>
                  <h2 className={styles.exploreTitle}>Graph Explorer</h2>
                  <div className={styles.empty}>
                    <span className={styles.emptyText}>Loading schema…</span>
                  </div>
                </>
              ) : (
                <>
                  <div className={styles.exploreHeader}>
                    <div>
                      <h2 className={styles.exploreTitle}>Graph Explorer</h2>
                      <p className={styles.exploreSub}>
                        {schemaView.totalInstances} instance{schemaView.totalInstances !== 1 ? 's' : ''} merged
                        — {schemaView.totalNodeLabels} node label{schemaView.totalNodeLabels !== 1 ? 's' : ''},
                        {' '}{schemaView.totalEdgeLabels} edge label{schemaView.totalEdgeLabels !== 1 ? 's' : ''},
                        {' '}{schemaView.totalProperties} properties
                      </p>
                    </div>
                  </div>

                  {/* ── Schema-level cards ── */}
                  <div className={styles.schemaGrid}>
                    {/* Node labels */}
                    {schemaView.nodeLabels.map(nl => (
                      <div key={`n-${nl.label}`} className={styles.schemaCard}>
                        <div className={styles.schemaCardHead}>
                          <span className={styles.schemaNodeDot} />
                          <span className={styles.schemaCardLabel}>{nl.label}</span>
                          {nl.instanceCount > 1 && (
                            <span className={styles.schemaCardBadge}>
                              {nl.instanceCount} instances
                            </span>
                          )}
                        </div>
                        <div className={styles.schemaCardBody}>
                          <div className={styles.schemaCardStats}>
                            <span>{nl.properties.length} properties</span>
                            <span className={styles.metaDot}>·</span>
                            <span>{nl.idColumns.length} ID col{nl.idColumns.length !== 1 ? 's' : ''}</span>
                            <span className={styles.metaDot}>·</span>
                            <span>{nl.datasetIds.length} dataset{nl.datasetIds.length !== 1 ? 's' : ''}</span>
                          </div>
                          <div className={styles.schemaCardProps}>
                            {nl.properties.slice(0, 6).map(p => (
                              <span
                                key={p.name}
                                className={`${styles.schemaPropTag} ${p.isId ? styles.schemaPropId : ''}`}
                              >
                                {p.name}
                                <span className={styles.schemaPropType}>{p.dataType}</span>
                              </span>
                            ))}
                            {nl.properties.length > 6 && (
                              <span className={styles.schemaPropMore}>
                                +{nl.properties.length - 6}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}

                    {/* Edge labels */}
                    {schemaView.edgeLabels.map(el => (
                      <div key={`e-${el.label}-${el.sourceLabel}-${el.targetLabel}`} className={`${styles.schemaCard} ${styles.schemaCardEdge}`}>
                        <div className={styles.schemaCardHead}>
                          <span className={styles.schemaEdgeDot} />
                          <span className={styles.schemaCardLabel}>{el.label}</span>
                          {el.instanceCount > 1 && (
                            <span className={styles.schemaCardBadge}>
                              {el.instanceCount} instances
                            </span>
                          )}
                        </div>
                        <div className={styles.schemaCardBody}>
                          <div className={styles.schemaCardDirection}>
                            <span>{el.sourceLabel}</span>
                            <svg width="14" height="10" viewBox="0 0 14 10" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M1 5h12M9 1l4 4-4 4" />
                            </svg>
                            <span>{el.targetLabel}</span>
                          </div>
                          <div className={styles.schemaCardStats}>
                            <span>{el.properties.length} properties</span>
                            <span className={styles.metaDot}>·</span>
                            <span>{el.datasetIds.length} dataset{el.datasetIds.length !== 1 ? 's' : ''}</span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {tab === 'jobs' && (
            <div className={styles.jobsSection}>
              <div className={styles.jobsHeader}>
                <h2 className={styles.jobsTitle}>Import jobs</h2>
                <span className={styles.jobsBadge}>
                  {importRuns.length} job{importRuns.length !== 1 ? 's' : ''}
                </span>
              </div>

              {runsLoading ? (
                <div className={styles.empty}>
                  <span className={styles.emptyText}>Loading jobs…</span>
                </div>
              ) : importRuns.length === 0 ? (
                <div className={styles.empty}>
                  <svg width="46" height="46" viewBox="0 0 24 24" fill="none" stroke={GRAPH_ICON_COLOR} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 3v12" />
                    <path d="M8 11l4 4 4-4" />
                    <path d="M4 17v2a1 1 0 001 1h14a1 1 0 001-1v-2" />
                  </svg>
                  <span className={styles.emptyText}>No import jobs yet</span>
                  <span className={styles.emptyHint}>
                    When you run an import from a graph instance, it will appear
                    here so you can track its progress and history.
                  </span>
                  <button
                    type="button"
                    className={styles.btnSecondary}
                    onClick={() => setTab('instances')}
                  >
                    Go to Instances
                  </button>
                </div>
              ) : (
                <div className={styles.jobsList}>
                  {/* ── Column headers ── */}
                  <div className={styles.jobsColHeaders}>
                    <span className={styles.jobsColStatus}>Status</span>
                    <span className={styles.jobsColSource}>Data source</span>
                    <span className={styles.jobsColInstance}>Instance</span>
                    <span className={styles.jobsColSchema}>Schema</span>
                    <span className={styles.jobsColDate}>Date</span>
                    <span className={styles.jobsColDuration}>Duration</span>
                  </div>
                  {importRuns.map(run => (
                    <ImportRunRow key={run.id} run={run} />
                  ))}
                </div>
              )}
            </div>
          )}

        </div>
      </div>

      {/* ── Run import modal ── */}
      {importTarget && userId && (
        <RunImportModal
          userId={userId}
          graphId={importTarget.id}
          graphName={importTarget.name}
          catalogId={importTarget.catalogId}
          onClose={() => setImportTarget(null)}
          onRun={() => { setTab('jobs'); setImportTarget(null); }}
        />
      )}

      {/* ── Create graph modal ── */}
      {showCreateModal && userId && (
        <CreateGraphModal
          userId={userId}
          onClose={() => setShowCreateModal(false)}
          onCreated={(g) => {
            // Optimistically prepend the new graph to the list so the
            // user sees it immediately, then close the modal and open
            // the editor on the freshly created id.
            setGraphs(prev => [
              {
                id: g.id,
                name: g.name,
                updatedAt: new Date().toISOString(),
                nodeCount: 0,
                edgeCount: 0,
                isEmpty: true,
              },
              ...prev,
            ]);
            setShowCreateModal(false);
            handleOpenGraph(g.id, g.name);
          }}
        />
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// GraphCard — single graph "window"
// ─────────────────────────────────────────────────────────────────

function GraphCard({
  graph,
  isRemoving = false,
  isValidating = false,
  onOpen,
  onImport,
  onRemove,
}: {
  graph: GraphItem;
  isRemoving?: boolean;
  isValidating?: boolean;
  onOpen?: () => void;
  onImport?: () => void;
  onRemove?: () => void;
}) {
  // Local menu state — kept inside the card so each card's dropdown
  // is independent and the grid doesn't re-render when one opens.
  const [menuOpen, setMenuOpen] = useState(false);
  const menuWrapRef = useRef<HTMLDivElement>(null);

  // Close on outside click + Esc. The listener only mounts while the
  // menu is open so the rest of the time the grid stays event-cheap.
  useEffect(() => {
    if (!menuOpen) return;
    const onDocPointer = (e: MouseEvent) => {
      const wrap = menuWrapRef.current;
      if (wrap && !wrap.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDocPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  return (
    <div
      className={`${styles.window} ${isRemoving ? styles.windowRemoving : ''}`}
      onClick={isRemoving ? undefined : onOpen}
      aria-hidden={isRemoving || undefined}
    >
      {/* ── Title bar (macOS dots) ── */}
      <div className={styles.windowBar}>
        <div className={styles.windowDots}>
          <span className={styles.dotRed} />
          <span className={styles.dotYellow} />
          <span className={styles.dotGreen} />
        </div>
        <span className={styles.windowBarTitle}>{graph.name}</span>
        <div
          ref={menuWrapRef}
          className={styles.windowMenuWrap}
          onClick={e => e.stopPropagation()}
        >
          <button
            type="button"
            className={`${styles.windowMenuBtn} ${menuOpen ? styles.windowMenuBtnActive : ''}`}
            title="Options"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(o => !o)}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
              <circle cx="4" cy="8" r="1.2" />
              <circle cx="8" cy="8" r="1.2" />
              <circle cx="12" cy="8" r="1.2" />
            </svg>
          </button>
          {menuOpen && (
            <div className={styles.windowMenu} role="menu">
              <button
                type="button"
                role="menuitem"
                className={styles.windowMenuItem}
                disabled={isValidating}
                onClick={() => {
                  setMenuOpen(false);
                  onImport?.();
                }}
              >
                {isValidating ? (
                  <span className={styles.spinner} />
                ) : (
                  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M8 2v8" />
                    <path d="M5 7l3 3 3-3" />
                    <path d="M2 12v1.5a1 1 0 001 1h10a1 1 0 001-1V12" />
                  </svg>
                )}
                {isValidating ? 'Validating…' : 'Import'}
              </button>
              <button
                type="button"
                role="menuitem"
                className={styles.windowMenuDanger}
                onClick={() => {
                  setMenuOpen(false);
                  onRemove?.();
                }}
              >
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 4h10" />
                  <path d="M5 4V2.5A1 1 0 016 1.5h4a1 1 0 011 1V4" />
                  <path d="M4 4l.7 9a1 1 0 001 .9h4.6a1 1 0 001-.9L12 4" />
                </svg>
                Remove
              </button>
            </div>
          )}
        </div>
      </div>

      {/* ── Preview body — live SVG miniature when nodes exist,
            otherwise the brand graph icon as the empty state. ── */}
      <div className={styles.windowBody}>
        {graph.previewNodes && graph.previewNodes.length > 0 ? (
          <div className={styles.thumbPreviewWrap}>
            <GraphPreview
              nodes={graph.previewNodes}
              edges={graph.previewEdges}
              className={styles.thumbPreview}
            />
          </div>
        ) : (
          <div className={styles.thumbIconWrap}>
            {renderIconByName('graph', 56, GRAPH_ICON_COLOR)}
          </div>
        )}
      </div>

      {/* ── Footer ── */}
      <div className={styles.windowFooter}>
        <div className={styles.windowName}>{graph.name}</div>
        <div className={styles.windowMeta}>
          <span>{graph.nodeCount} nodes</span>
          <span className={styles.metaDot}>•</span>
          <span>{graph.edgeCount} edges</span>
          <span className={styles.metaDot}>•</span>
          <span>{formatRelative(graph.updatedAt)}</span>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// ImportRunRow — single import job row
// ─────────────────────────────────────────────────────────────────

const STATUS_META: Record<
  ImportRun['status'],
  { label: string; className: string }
> = {
  queued: { label: 'Queued', className: styles.statusQueued },
  pending: { label: 'Pending', className: styles.statusPending },
  running: { label: 'Running', className: styles.statusRunning },
  success: { label: 'Success', className: styles.statusSuccess },
  failed: { label: 'Failed', className: styles.statusFailed },
};

function ImportRunRow({ run }: { run: ImportRun }) {
  const sm = STATUS_META[run.status] ?? STATUS_META.success;
  const sourceDef = run.service
    ? IntegrationRegistry.getById(run.service)
    : null;
  const sourceName = sourceDef?.name
    ?? (run.service
      ? run.service.charAt(0).toUpperCase() + run.service.slice(1)
      : '—');
  const sourceLogo = sourceDef?.logo ?? (run.service ? `/logos/${run.service}.svg` : null);

  const dateStr = run.started_at || run.created_at;
  const date = new Date(dateStr);
  const formattedDate = date.toLocaleDateString(undefined, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const formattedTime = date.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });

  const durationStr = run.duration_ms != null
    ? run.duration_ms < 1000
      ? `${run.duration_ms}ms`
      : `${(run.duration_ms / 1000).toFixed(1)}s`
    : '—';

  return (
    <div className={`${styles.jobRow} ${run.status === 'failed' ? styles.jobRowFailed : ''}`}>
      {/* Status */}
      <div className={styles.jobCellStatus}>
        <span className={`${styles.statusDot} ${sm.className}`} />
        <span className={styles.statusLabel}>{sm.label}</span>
      </div>

      {/* Data source */}
      <div className={styles.jobCellSource}>
        {sourceLogo && (
          <span className={styles.jobSourceLogo}>
            <Image src={sourceLogo} alt="" fill style={{ objectFit: 'contain' }} />
          </span>
        )}
        <span className={styles.jobSourceName}>{sourceName}</span>
      </div>

      {/* Instance name */}
      <div className={styles.jobCellInstance}>
        <span className={styles.jobInstanceName}>{run.graph_name}</span>
      </div>

      {/* Schema stats */}
      <div className={styles.jobCellSchema}>
        <span>{run.node_label_count} nodes</span>
        <span className={styles.metaDot}>·</span>
        <span>{run.edge_label_count} edges</span>
        <span className={styles.metaDot}>·</span>
        <span>{run.property_count} props</span>
      </div>

      {/* Date */}
      <div className={styles.jobCellDate}>
        <span className={styles.jobDateMain}>{formattedDate}</span>
        <span className={styles.jobDateSub}>{formattedTime}</span>
      </div>

      {/* Duration */}
      <div className={styles.jobCellDuration}>
        <span>{durationStr}</span>
      </div>

      {/* Error tooltip row */}
      {run.status === 'failed' && run.error && (
        <div className={styles.jobErrorRow}>
          <span className={styles.jobErrorText}>{run.error}</span>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────

const TAB_LABELS: Record<HomeTab, string> = {
  instances: 'Instances',
  explore: 'Explore',
  jobs: 'Import jobs',
};

function formatRelative(iso: string): string {
  const then = new Date(iso).getTime();
  const now = Date.now();
  const diffMin = Math.round((now - then) / 60000);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffH = Math.round(diffMin / 60);
  if (diffH < 24) return `${diffH}h ago`;
  const diffD = Math.round(diffH / 24);
  if (diffD < 7) return `${diffD}d ago`;
  return new Date(iso).toLocaleDateString();
}

