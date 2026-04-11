// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/graphs/home/GraphEmptyState.tsx
// ═══════════════════════════════════════════════════════════════════
// Landing surface for an opened graph. Mirrors the three-mode
// onboarding pattern from graph editors like Hasura/PuppyGraph: the
// user picks how to bootstrap their model and lands on the live
// Sigma canvas. All three options route to the same GraphCanvas for
// now — generation/AI logic is wired in subsequent passes.
//
// Modes:
//   1. Define manually   — always unlocked. Empty canvas, user
//      sketches by hand.
//   2. Bind a data source — hosts the same picker the canvas drawer
//      uses. Picking persists credential_id + service through
//      patchGraph (the binding is of full right, indistinguishable
//      from one made later in the canvas) AND unlocks modes 3-4
//      below. It does NOT auto-transition to the canvas — the user
//      still has to explicitly choose a start mode.
//   3. Generate from schema — visible always, locked until a source
//      has been picked from card #2 in this session.
//   4. Generate with AI — same lock semantics as #3.
//
// Persistence: the picked mode is stored in graphs.start_mode (one
// row per project_files entry). On reopen we load the row and skip
// straight to the canvas if a row exists at all (any prior interaction
// — start_mode, credential_id or autosaved state — implies the user
// already started this graph and the picker should be skipped).
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useUser } from '@clerk/nextjs';
import { toast } from 'sonner';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import GraphCanvas from '../canvas/GraphCanvas';
import GraphSourcePicker, { type PickerSource } from '../canvas/GraphSourcePicker';
import {
  loadGraph,
  patchGraph,
  isAbortError,
  compileCatalog,
  type GraphStartMode,
  type Diagnostic,
} from '@/lib/graphs/persistence';
import {
  generateGraphFromSchema,
  type DatasetForGenerator,
} from '@/lib/graphs/generate-from-schema';
import styles from './graphEmptyState.module.css';

const GRAPH_ICON_COLOR = '#2d72d2';

interface Props {
  /** project_files row id of the opened graph (passed through to canvas). */
  graphId?: string;
  /** Display name shown in the top nav. */
  graphName?: string;
  /** Fires when the user wants to return to the home grid. */
  onBack?: () => void;
}

/**
 * Render state machine. Phases:
 *
 *   loading    — first paint after mount, while loadGraph resolves the
 *                persisted row. Quiet placeholder so we never flash
 *                the picker for a graph that's already been started.
 *   picker     — show the four mode cards. Default for fresh graphs
 *                and the rollback target for any generate failure.
 *   generating — "Generate from schema" is running. Pure compute is
 *                fast (the generator is sync) but the /api/datasets
 *                fetch can take a few hundred ms on big sources, so
 *                we show a centred spinner + status to keep the user
 *                oriented during the wait.
 *   started    — live canvas mounted. The graph either has user-
 *                drawn state (manual / ai paths) or auto-generated
 *                state (schema path) — the canvas doesn't care
 *                which, it just hydrates whatever lives in `state`.
 */
type Phase = 'loading' | 'picker' | 'generating' | 'started';

/**
 * Defensive: returns true when the loaded row has any real canvas
 * work persisted (nodes or edges in `state`). Used by the picker-vs-
 * started decision to recover legacy / partial rows that somehow got
 * autosaved content without a `start_mode` being written first.
 *
 * `state` is JSONB and *almost* always comes back parsed, but a few
 * client configurations leak the raw string through — handle both so
 * an upstream change doesn't silently dump such users back into the
 * picker on reopen.
 */
function hasPersistedWork(row: { state?: unknown } | null): boolean {
  if (!row) return false;
  let state: unknown = row.state;
  if (typeof state === 'string' && state.length > 0) {
    try {
      state = JSON.parse(state);
    } catch {
      return false;
    }
  }
  if (!state || typeof state !== 'object') return false;
  const { nodes, edges } = state as { nodes?: unknown; edges?: unknown };
  return (
    (Array.isArray(nodes) && nodes.length > 0) ||
    (Array.isArray(edges) && edges.length > 0)
  );
}

export default function GraphEmptyState({ graphId, graphName, onBack }: Props) {
  const { user } = useUser();
  const userId = user?.id;

  // If we have no user or no graphId we can't persist anything — fall
  // back to picker (preserves the legacy in-memory behaviour).
  const canPersist = !!userId && !!graphId;

  const [phase, setPhase] = useState<Phase>(canPersist ? 'loading' : 'picker');
  // The full PickerSource resolved by the empty-state GraphSourcePicker.
  // Stays in sync with the picker via its `onSourceChange` callback,
  // which fires on initial load (reconciling persisted credential_id),
  // user picks, and switches. We hold the FULL source object — not just
  // a boolean — because the schema generator needs `credentialId` and
  // `integrationId` to fetch the right datasets. The "is the source
  // bound?" gate the schema/AI cards use is derived from this state via
  // `sourceBound = pickedSource !== null`, keeping a single source of
  // truth instead of two parallel pieces of state that could drift.
  const [pickedSource, setPickedSource] = useState<PickerSource | null>(null);
  const sourceBound = pickedSource !== null;
  // Human-readable status line shown inside the `generating` phase
  // overlay. Updated synchronously between each step of the generate
  // pipeline (fetch → generate → persist) so the user always knows
  // what's happening during the network wait.
  const [generatingStatus, setGeneratingStatus] = useState<string>('');
  const [exporting, setExporting] = useState(false);
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  // IDs of nodes/edges the validator actually looked at during the
  // last export. Anything NOT in these lists has never been through
  // the validator (e.g. nodes added after the last export) and must
  // render with no badge at all — neither error nor check.
  const [validatedNodes, setValidatedNodes] = useState<string[]>([]);
  const [validatedEdges, setValidatedEdges] = useState<string[]>([]);
  const loadAbortRef = useRef<AbortController | null>(null);
  const patchAbortRef = useRef<AbortController | null>(null);

  const handleExport = async () => {
    if (!graphId || !userId) return;
    setExporting(true);
    try {
      const catalog = await compileCatalog(graphId, userId);

      // Union of "nodes/edges the validator processed" — anything that
      // was either successfully compiled into a label OR reported via
      // a diagnostic. Everything else is untouched by this export and
      // must stay badge-free until the next one.
      const vNodes = new Set<string>();
      catalog.nodeLabels.forEach((n) => vNodes.add(n.canvasNodeId));
      catalog.diagnostics.forEach((d) => {
        if (d.target.kind === 'node' && d.target.id) vNodes.add(d.target.id);
      });
      const vEdges = new Set<string>();
      catalog.edgeLabels.forEach((e) => vEdges.add(e.canvasEdgeId));
      catalog.diagnostics.forEach((d) => {
        if (d.target.kind === 'edge' && d.target.id) vEdges.add(d.target.id);
      });
      const vNodesArr = Array.from(vNodes);
      const vEdgesArr = Array.from(vEdges);

      setDiagnostics(catalog.diagnostics);
      setValidatedNodes(vNodesArr);
      setValidatedEdges(vEdgesArr);

      // Persist catalog state in graph config so it survives refresh.
      patchGraph({
        userId,
        fileId: graphId,
        config: {
          catalogStatus: catalog.status,
          catalogDiagnostics: catalog.diagnostics,
          catalogValidatedNodes: vNodesArr,
          catalogValidatedEdges: vEdgesArr,
        },
      }).catch(() => {/* best-effort */});

      if (catalog.status === 'valid') {
        toast.success('Schema is valid');
      } else {
        const errCount = catalog.diagnostics.filter((d: Diagnostic) => d.level === 'error').length;
        toast.error(`${errCount} schema error${errCount > 1 ? 's' : ''} found`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      toast.error('Export failed', { description: msg });
    } finally {
      setExporting(false);
    }
  };

  // ── Load persisted start_mode on mount / graph change ────────────
  useEffect(() => {
    if (!canPersist || !userId || !graphId) {
      setPhase('picker');
      return;
    }

    setPhase('loading');
    loadAbortRef.current?.abort();
    const ctrl = new AbortController();
    loadAbortRef.current = ctrl;

    loadGraph(userId, graphId, { signal: ctrl.signal })
      .then((row) => {
        if (ctrl.signal.aborted) return;
        // ── Picker rule ───────────────────────────────────────────
        //    The `graphs` satellite row is now created by THREE
        //    independent paths, so its bare existence no longer
        //    proves the user has actively started the graph:
        //
        //      • handlePick           → sets `start_mode`
        //      • GraphSourcePicker    → sets `credential_id` ONLY
        //      • GraphCanvas autosave → writes `state.nodes/edges`
        //
        //    Binding a source from the empty-state picker creates
        //    the row but the user hasn't picked a start mode yet,
        //    so on reload we must keep showing the picker (with
        //    the source already reconciled into it). Therefore:
        //
        //      started ⇔ start_mode is set
        //                OR state already has nodes/edges
        //
        //    The state-presence branch is purely defensive: it
        //    catches any legacy/partial row that somehow got real
        //    canvas work persisted without a start_mode being
        //    written first, so we don't bump that user back to the
        //    picker and lose the visual continuity of their work.
        const started = !!row?.start_mode || hasPersistedWork(row);
        setPhase(started ? 'started' : 'picker');
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        // Persistence is best-effort on load — fall back to the picker
        // so a transient network blip doesn't lock the user out of
        // their own graph.
        console.warn('[GraphEmptyState] load failed', err);
        setPhase('picker');
      });

    return () => ctrl.abort();
  }, [canPersist, userId, graphId]);

  // ── Pick a mode — optimistic + rollback + toast on real failure ──
  // Routing rules:
  //   • 'manual' / 'ai' → just persist start_mode and transition. No
  //     state seeding, no datasets fetch — the canvas mounts empty
  //     and the user (or, eventually, the AI flow) builds it.
  //   • 'schema'        → delegate to handleGenerateFromSchema, which
  //     fetches the source's datasets, runs the pure generator, and
  //     PATCHes both `state` AND `start_mode` in a single call.
  //
  // Both branches share the same rollback contract: any failure pulls
  // the user back to the picker with a toast, so a transient hiccup
  // never silently locks them out of their graph.
  const handlePick = async (mode: GraphStartMode) => {
    if (mode === 'schema') {
      await handleGenerateFromSchema();
      return;
    }

    setPhase('started');

    if (!canPersist || !userId || !graphId) return;

    patchAbortRef.current?.abort();
    const ctrl = new AbortController();
    patchAbortRef.current = ctrl;

    try {
      await patchGraph(
        { userId, fileId: graphId, startMode: mode },
        { signal: ctrl.signal },
      );
    } catch (err) {
      if (isAbortError(err)) return;
      // Roll back to the picker so the user knows the choice didn't
      // stick — otherwise next reopen would silently dump them back
      // here, which feels broken.
      setPhase('picker');
      const message = err instanceof Error ? err.message : 'Network error';
      toast.error('Could not save your choice', { description: message });
      console.warn('[GraphEmptyState] persist failed', err);
    }
  };

  // ── Generate from schema — orchestrates Capa 1 (datasets API) +
  //    Capa 2 (pure generator) + persistence ──
  // Pipeline:
  //   1. Validate preconditions (userId, graphId, picked source with
  //      a credentialId — the source/AI cards being clickable already
  //      implies sourceBound, but defensive checks here keep the
  //      function self-contained and unit-testable in the future).
  //   2. Transition to `generating` phase (overlay swaps in).
  //   3. Fetch /api/datasets?credentialId=… — the existing endpoint
  //      now includes `foreign_keys` per row thanks to Capa 1's
  //      additive migration, so no new endpoint is needed.
  //   4. Run the pure generator (sync, deterministic). Any failure
  //      to read the response throws and rolls back.
  //   5. PATCH `state: { nodes, edges }` AND `startMode: 'schema'`
  //      in ONE call. This is critical: the empty-state load logic
  //      uses `start_mode != null OR hasPersistedWork` to decide
  //      "started" — patching both fields together makes the
  //      reopen path deterministic from the very next render.
  //   6. Toast a quick summary (nodes/edges/dangling refs) so the
  //      user understands what was generated, then transition to
  //      `started` and the canvas mounts.
  // Any error along the way: rollback to `picker`, clear status,
  // toast the error. The picker UI is unchanged so the user can
  // retry immediately or pick a different mode.
  const handleGenerateFromSchema = async () => {
    if (!canPersist || !userId || !graphId) {
      // No persistence — fall back to the legacy behaviour: just flip
      // to started so the user gets the empty canvas. Without
      // persistence we can't seed state anyway.
      setPhase('started');
      return;
    }

    if (!pickedSource?.credentialId) {
      // Defensive: the schema card is supposed to be disabled until
      // sourceBound is true, but a stale render could let this fire.
      // Surface the missing dependency instead of silently no-oping.
      toast.error('Pick a data source first');
      return;
    }

    setGeneratingStatus('Loading datasets…');
    setPhase('generating');

    patchAbortRef.current?.abort();
    const ctrl = new AbortController();
    patchAbortRef.current = ctrl;

    try {
      // ── 1. Fetch datasets for the bound credential ──
      // Cache: 'no-store' because we want fresh metadata at every
      // generate (the user might have re-synced the source between
      // opening the empty state and clicking generate). Cheap call —
      // it's a single SELECT against the datasets table, not the
      // source database.
      const url =
        `/api/datasets?userId=${encodeURIComponent(userId)}` +
        `&credentialId=${encodeURIComponent(pickedSource.credentialId)}`;
      const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error || `HTTP ${res.status}`);
      }
      const data = await res.json();
      const datasets = (data?.datasets || []) as DatasetForGenerator[];

      if (ctrl.signal.aborted) return;

      // ── 2. Run the pure generator ──
      setGeneratingStatus(
        `Building graph from ${datasets.length} table${datasets.length !== 1 ? 's' : ''}…`,
      );
      const { nodes, edges, stats } = generateGraphFromSchema({ datasets });

      // ── 3. Persist BOTH state AND startMode in one PATCH ──
      // The empty-state load uses `start_mode != null OR hasPersistedWork`
      // to decide "started", so writing both atomically guarantees the
      // reopen path skips the picker on the very next render.
      setGeneratingStatus(
        `Saving ${stats.nodesCreated} node${stats.nodesCreated !== 1 ? 's' : ''}` +
          ` and ${stats.edgesFromForeignKeys + stats.joinTablesDetected} edge` +
          `${stats.edgesFromForeignKeys + stats.joinTablesDetected !== 1 ? 's' : ''}…`,
      );

      await patchGraph(
        {
          userId,
          fileId: graphId,
          startMode: 'schema',
          state: { nodes, edges },
        },
        { signal: ctrl.signal },
      );

      if (ctrl.signal.aborted) return;

      // ── 4. Summary toast + transition ──
      // Composing the description conditionally so users with a clean
      // schema (no dangling refs) get a single-line success and users
      // with partial syncs get a clear hint about what was skipped.
      const edgeTotal = stats.edgesFromForeignKeys + stats.joinTablesDetected;
      const description =
        stats.danglingReferencesSkipped > 0
          ? `${stats.danglingReferencesSkipped} reference${
              stats.danglingReferencesSkipped !== 1 ? 's' : ''
            } skipped — they point to tables not in this source.`
          : stats.joinTablesDetected > 0
          ? `${stats.joinTablesDetected} join table${
              stats.joinTablesDetected !== 1 ? 's' : ''
            } collapsed into direct relationships.`
          : undefined;

      toast.success(
        `Generated ${stats.nodesCreated} node${stats.nodesCreated !== 1 ? 's' : ''}` +
          ` and ${edgeTotal} edge${edgeTotal !== 1 ? 's' : ''}`,
        description ? { description } : undefined,
      );

      setGeneratingStatus('');
      setPhase('started');
    } catch (err) {
      if (isAbortError(err)) return;
      // Rollback the FULL phase machine to picker so the user can
      // retry or pick a different mode. Clear the status string so a
      // subsequent attempt doesn't briefly flash the previous one.
      setPhase('picker');
      setGeneratingStatus('');
      const message = err instanceof Error ? err.message : 'Network error';
      toast.error('Could not generate graph from schema', { description: message });
      console.warn('[GraphEmptyState] generate from schema failed', err);
    }
  };

  return (
    <div className={styles.root}>
      {/* ── Top nav ── Layout: [graph icon] [← back] [graph name].
          Same icon WorkspaceShell uses for the Graphs entry —
          BpIcon name="graph" size=18 color=#2d72d2. */}
      <div className={styles.topNav}>
        <span className={styles.topNavIcon}>
          {renderIconByName('graph', 18, GRAPH_ICON_COLOR)}
        </span>
        <button
          type="button"
          className={styles.backBtn}
          onClick={onBack}
          aria-label="Back to graphs"
          title="Back to graphs"
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 14 14"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <path d="M9 3.5L5 7l4 3.5" />
          </svg>
        </button>
        <span className={styles.topNavTitle}>{graphName || 'Untitled graph'}</span>
        <button
          type="button"
          className={styles.exportBtn}
          onClick={handleExport}
          disabled={exporting || phase !== 'started'}
          title="Compile and export graph schema"
        >
          {exporting ? 'Exporting…' : 'Export'}
        </button>
      </div>

      {/* ── Body — loading | picker | live canvas ── */}
      {phase === 'started' && (
        <GraphCanvas
          graphId={graphId}
          diagnostics={diagnostics}
          validatedNodes={validatedNodes}
          validatedEdges={validatedEdges}
        />
      )}

      {phase === 'loading' && (
        // Quiet placeholder while we resolve start_mode. Most loads
        // are <100ms so a spinner would feel jumpy — keep the surface
        // calm and let the real content take over when it's ready.
        <div className={styles.canvas} aria-busy="true" />
      )}

      {phase === 'generating' && (
        // Active loading state for "Generate from schema". Unlike the
        // `loading` phase (which is a passive read), generation has
        // user-perceptible network + compute steps so we show a real
        // spinner + the live status string the handler updates between
        // each pipeline step.
        <div className={styles.canvas} aria-busy="true">
          <div className={styles.generating} role="status" aria-live="polite">
            <div className={styles.generatingSpinner} aria-hidden />
            <h2 className={styles.generatingTitle}>Building your graph</h2>
            <p className={styles.generatingStatus}>
              {generatingStatus || 'Working…'}
            </p>
            <p className={styles.generatingHint}>
              Reading your tables and constraints to assemble a starting model.
              You can rearrange and refine everything once it loads.
            </p>
          </div>
        </div>
      )}

      {phase === 'picker' && (
        <div className={styles.canvas}>
          <div className={styles.modePicker}>
            <div className={styles.modePickerHead}>
              <h2 className={styles.pickerTitle}>How do you want to start?</h2>
              <p className={styles.pickerSub}>
                Pick a starting point. You can switch later — graphs evolve as
                you explore.
              </p>
            </div>

            <div className={styles.modeGrid}>
              <ModeCard
                mode="manual"
                title="Define manually"
                desc="Start with an empty canvas and sketch your model and data mapping manually."
                icon={<ManualIcon />}
                onPick={() => handlePick('manual')}
                primary
              />
              {/* Source binding card — hosts the same picker the canvas
                  drawer uses. Picking here persists credential_id +
                  service through patchGraph (so the binding is of full
                  right, indistinguishable from one made later in the
                  canvas) and flips `sourceBound` so the schema / AI
                  cards below unlock. We deliberately do NOT transition
                  to the canvas on pick — the user still has to choose
                  a start mode (manual / schema / AI) explicitly. */}
              <div className={`${styles.modeCard} ${styles.modeCardStatic}`}>
                <div className={styles.modeCardHead}>
                  <h3 className={styles.modeCardTitle}>Bind a data source</h3>
                  <span className={styles.modeCardIcon}>
                    <SourceIcon />
                  </span>
                </div>
                <p className={styles.modeCardDesc}>
                  Pick a data source to feed this graph. 
                </p>
                <div className={styles.modeCardPicker}>
                  <GraphSourcePicker
                    graphId={graphId}
                    triggerId="ges-source-trigger"
                    onSourceChange={(source) => setPickedSource(source)}
                  />
                </div>
              </div>
              <ModeCard
                mode="schema"
                title="Generate from schema"
                desc="Define a graph model and data mapping automatically from tables and constraints."
                icon={<SchemaIcon />}
                onPick={() => handlePick('schema')}
                disabled={!sourceBound}
                lockedHint="Pick a data source to unlock"
              />
              <ModeCard
                mode="ai"
                title="Generate with AI"
                desc="Define a graph model and data mapping automatically using AI on data source metadata."
                icon={<AiIcon />}
                onPick={() => handlePick('ai')}
                badge="Always review the accuracy of AI generated output"
                disabled={!sourceBound}
                lockedHint="Pick a data source to unlock"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// ModeCard — single starting-mode card
// ─────────────────────────────────────────────────────────────────

function ModeCard({
  mode,
  title,
  desc,
  icon,
  badge,
  primary,
  disabled,
  lockedHint,
  onPick,
}: {
  mode: GraphStartMode;
  title: string;
  desc: string;
  icon: React.ReactNode;
  badge?: string;
  primary?: boolean;
  /** When true the card is rendered greyed-out and the click handler
      is suppressed via the native `disabled` attribute. */
  disabled?: boolean;
  /** Replacement for the badge slot while disabled — explains why the
      card is locked. */
  lockedHint?: string;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      data-mode={mode}
      className={`${styles.modeCard} ${primary ? styles.modeCardPrimary : ''} ${
        disabled ? styles.modeCardLocked : ''
      }`}
      disabled={disabled}
      title={disabled && lockedHint ? lockedHint : undefined}
      onClick={onPick}
    >
      <div className={styles.modeCardHead}>
        <h3 className={styles.modeCardTitle}>{title}</h3>
        <span className={styles.modeCardIcon}>{icon}</span>
      </div>
      <p className={styles.modeCardDesc}>{desc}</p>
      {disabled && lockedHint ? (
        <span className={styles.modeCardLockHint}>
          <svg
            width="11"
            height="11"
            viewBox="0 0 14 14"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <rect x="3" y="6.5" width="8" height="6" rx="1" />
            <path d="M5 6.5V4.5a2 2 0 014 0v2" />
          </svg>
          {lockedHint}
        </span>
      ) : (
        badge && <span className={styles.modeCardBadge}>{badge}</span>
      )}
    </button>
  );
}

// ─────────────────────────────────────────────────────────────────
// Inline mode icons (line-art, monochrome — colour comes from CSS)
// ─────────────────────────────────────────────────────────────────

function ManualIcon() {
  return (
    <svg width="42" height="42" viewBox="0 0 42 42" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="21" cy="21" r="13" />
      <line x1="21" y1="16" x2="21" y2="26" />
      <line x1="16" y1="21" x2="26" y2="21" />
    </svg>
  );
}

function SourceIcon() {
  // Stylised data-cloud / database glyph — same vocabulary as the
  // canvas sidebar's "Data sources" header so the two surfaces feel
  // like the same feature.
  return (
    <svg width="42" height="42" viewBox="0 0 42 42" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <ellipse cx="21" cy="13" rx="10" ry="3.5" />
      <path d="M11 13v8c0 1.93 4.48 3.5 10 3.5s10-1.57 10-3.5v-8" />
      <path d="M11 21v8c0 1.93 4.48 3.5 10 3.5s10-1.57 10-3.5v-8" />
    </svg>
  );
}

function SchemaIcon() {
  return (
    <svg width="42" height="42" viewBox="0 0 42 42" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <rect x="9" y="11" width="24" height="20" rx="1.5" />
      <line x1="9" y1="17" x2="33" y2="17" />
      <line x1="9" y1="24" x2="33" y2="24" />
      <line x1="17" y1="11" x2="17" y2="31" />
      <line x1="25" y1="11" x2="25" y2="31" />
    </svg>
  );
}

function AiIcon() {
  return (
    <svg width="42" height="42" viewBox="0 0 42 42" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 8l2.4 6 6 2.4-6 2.4L21 25l-2.4-6-6-2.4 6-2.4L21 8z" />
      <path d="M31 28l1 2.6 2.6 1-2.6 1-1 2.6-1-2.6-2.6-1 2.6-1 1-2.6z" />
      <path d="M11 27l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8.8-2z" />
    </svg>
  );
}
