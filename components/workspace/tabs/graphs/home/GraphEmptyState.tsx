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
import AppTopBar from '@/components/workspace/shared/AppTopBar';
import ArtifactBreadcrumb from '@/components/workspace/shared/ArtifactBreadcrumb';
import AppMenuBar from '@/components/workspace/shared/AppMenuBar';
import InlineRename from '@/components/workspace/shared/InlineRename';
import MoveArtifactModal from '@/components/workspace/shared/MoveArtifactModal';
import ShareResourceModal from '@/components/workspace/shared/ShareResourceModal';
import FavoriteStar from '@/components/workspace/shared/FavoriteStar';
import ConfirmDialog from '@/components/workspace/shared/ConfirmDialog';
import { checkArtifactNameAvailable } from '@/lib/projects/nameAvailability';
import { useArtifactFavorite } from '@/lib/projects/useArtifactFavorite';
import { useArtifactTrash } from '@/lib/projects/useArtifactTrash';
import { BacklinksButton } from '@/components/workspace/shared/BacklinksButton';
import GraphCanvas from '../canvas/GraphCanvas';
import GraphSourcePicker, { type PickerSource } from '../canvas/GraphSourcePicker';
import SchemaGenerationProgress, {
  type SchemaGenPhase,
  type SchemaGenSuccess,
} from './SchemaGenerationProgress';
import {
  loadGraph,
  patchGraph,
  isAbortError,
  compileCatalog,
  type GraphStartMode,
  type Diagnostic,
  type CatalogStatus,
} from '@/lib/graphs/persistence';
import {
  generateGraphFromSchema,
  type DatasetForGenerator,
} from '@/lib/graphs/generate-from-schema';
import RunImportModal from './RunImportModal';
import styles from './graphEmptyState.module.css';

const GRAPH_ICON_COLOR = '#2d72d2';

interface Props {
  /** project_files row id of the opened graph (passed through to canvas). */
  graphId?: string;
  /** Display name shown in the top nav. */
  graphName?: string;
  /** Fires when the user wants to return to the home grid. */
  onBack?: () => void;
  /** Fires after a successful import — navigates back to home jobs tab. */
  onImportDone?: () => void;
  /** File ▸ New graph — returns home and pops CreateGraphModal. */
  onNewGraph?: () => void;
  /** Propagate a committed rename up so the parent's active-graph name + the
   *  home list stay in sync. */
  onRenamed?: (name: string) => void;
  /** Breadcrumb deep-link — opens Project & Files at the project root or a folder. */
  onOpenInFiles?: (projectId: string, folderId?: string | null) => void;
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

/**
 * Shape of what the catalog-validation pipeline produces, as needed
 * by the canvas and by the graph config persistence. Narrower than
 * the full `CompiledCatalog` because the canvas only needs the ID
 * sets + the diagnostics list to render ticks and error badges.
 */
interface CatalogValidationOutcome {
  catalogId: string;
  status: CatalogStatus;
  diagnostics: Diagnostic[];
  validatedNodeIds: string[];
  validatedEdgeIds: string[];
}

/**
 * Run the catalog compile pipeline for a graph, transform the result
 * into the shape the canvas consumes as props, and fire a
 * best-effort persistence of the same data into graph config so the
 * ticks survive page reloads.
 *
 * Pure data flow — NO React state touched, NO toasts, NO exceptions
 * swallowed. The caller owns every UX concern:
 *   • deciding which component state to update
 *   • deciding which toast to show (success / warning / error)
 *   • deciding how to react to a thrown error (rollback? continue?)
 *
 * Single source of truth for the "extract validated sets" logic,
 * shared between:
 *   • `handleExport` — user clicks the Export button on the top nav
 *   • `handleGenerateFromSchema` — auto-validate after generating a
 *      graph from the source schema (Sprint 3 feature)
 *
 * The config persistence runs fire-and-forget because it's a
 * best-effort refresh — if it fails the canvas still renders
 * correctly from the in-memory state, and the next export will
 * rewrite it anyway.
 */
async function runAndPersistCatalogValidation(
  userId: string,
  graphId: string,
  signal?: AbortSignal,
): Promise<CatalogValidationOutcome> {
  const catalog = await compileCatalog(graphId, userId, { signal });

  // Build the "validated" sets — union of two concepts:
  //   • nodes/edges the compiler successfully turned into labels
  //     (catalog.nodeLabels / catalog.edgeLabels)
  //   • nodes/edges the compiler emitted a diagnostic against
  //     (catalog.diagnostics[].target.id)
  // Anything NOT in these sets was never inspected by this run and
  // must render with no badge — neither a check nor an error.
  const vNodes = new Set<string>();
  for (const n of catalog.nodeLabels) vNodes.add(n.canvasNodeId);
  for (const d of catalog.diagnostics) {
    if (d.target.kind === 'node' && d.target.id) vNodes.add(d.target.id);
  }
  const vEdges = new Set<string>();
  for (const e of catalog.edgeLabels) vEdges.add(e.canvasEdgeId);
  for (const d of catalog.diagnostics) {
    if (d.target.kind === 'edge' && d.target.id) vEdges.add(d.target.id);
  }

  const outcome: CatalogValidationOutcome = {
    catalogId: catalog.id,
    status: catalog.status,
    diagnostics: catalog.diagnostics,
    validatedNodeIds: Array.from(vNodes),
    validatedEdgeIds: Array.from(vEdges),
  };

  // Fire-and-forget persistence. Errors swallowed (best-effort).
  // The signal propagates so an aborted generate won't leave a
  // stray PATCH in flight.
  patchGraph(
    {
      userId,
      fileId: graphId,
      config: {
        catalogStatus: outcome.status,
        catalogDiagnostics: outcome.diagnostics,
        catalogValidatedNodes: outcome.validatedNodeIds,
        catalogValidatedEdges: outcome.validatedEdgeIds,
      },
    },
    { signal },
  ).catch(() => {
    /* best-effort */
  });

  return outcome;
}

export default function GraphEmptyState({ graphId, graphName, onBack, onImportDone, onNewGraph, onRenamed, onOpenInFiles }: Props) {
  const { user } = useUser();
  const userId = user?.id;

  // If we have no user or no graphId we can't persist anything — fall
  // back to picker (preserves the legacy in-memory behaviour).
  const canPersist = !!userId && !!graphId;

  const [phase, setPhase] = useState<Phase>(canPersist ? 'loading' : 'picker');

  // ── File ▸ Rename — inline edit of the graph (project_files) name ──
  // displayName mirrors the prop but updates instantly on a committed
  // rename; it also re-syncs if the parent swaps the open graph.
  const [displayName, setDisplayName] = useState(graphName || 'Untitled graph');
  useEffect(() => { setDisplayName(graphName || 'Untitled graph'); }, [graphName]);
  const [renaming, setRenaming] = useState(false);
  const [moving, setMoving] = useState(false);
  const [sharing, setSharing] = useState(false);
  const trash = useArtifactTrash(graphId);
  const [confirmAction, setConfirmAction] = useState<'trash' | 'restore' | null>(null);
  useEffect(() => { setRenaming(false); setMoving(false); setSharing(false); setConfirmAction(null); }, [graphId]);
  // Favourite (pinned) — shared by the top-bar star + File ▸ Favorite item.
  const fav = useArtifactFavorite(graphId);

  const handleRename = async (next: string) => {
    if (!graphId) throw new Error('This graph has not been saved yet.');
    const resp = await fetch('/api/projects', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: graphId, type: 'file', updates: { name: next } }),
    });
    if (!resp.ok) {
      const body = await resp.json().catch(() => ({}));
      throw new Error(typeof body?.error === 'string' ? body.error : `HTTP ${resp.status}`);
    }
    setDisplayName(next);
    onRenamed?.(next);
  };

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
  // pipeline (fetch → generate → persist → validate) so the user
  // always knows what's happening during the network wait. This is
  // the DYNAMIC subtitle — richer than the static per-phase fallback
  // that `SchemaGenerationProgress` uses when we pass an empty string.
  const [generatingStatus, setGeneratingStatus] = useState<string>('');
  // Current phase of the generate pipeline, driving the dot list +
  // progress bar in the SchemaGenerationProgress overlay. Reset on
  // entry to the generating phase; left as-is when rolled back to
  // picker (the overlay unmounts anyway so the value doesn't leak).
  const [genPhase, setGenPhase] = useState<SchemaGenPhase>('loading-datasets');
  // Flips to `true` when the pipeline finishes successfully. Triggers
  // the success overlay (animated circle + stats) which is held for
  // ~2.4s before we transition to the live canvas, matching the
  // cadence of the pair-generation progress surface in studio.
  const [genShowSuccess, setGenShowSuccess] = useState(false);
  const [genSuccessResult, setGenSuccessResult] =
    useState<SchemaGenSuccess | null>(null);
  const [exporting, setExporting] = useState(false);
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  // IDs of nodes/edges the validator actually looked at during the
  // last export. Anything NOT in these lists has never been through
  // the validator (e.g. nodes added after the last export) and must
  // render with no badge at all — neither error nor check.
  const [validatedNodes, setValidatedNodes] = useState<string[]>([]);
  const [validatedEdges, setValidatedEdges] = useState<string[]>([]);
  const [showImportModal, setShowImportModal] = useState(false);
  const [importCatalogId, setImportCatalogId] = useState<string | null>(null);
  const loadAbortRef = useRef<AbortController | null>(null);
  const patchAbortRef = useRef<AbortController | null>(null);

  const handleExport = async () => {
    if (!graphId || !userId) return;
    setExporting(true);
    try {
      // Same helper the auto-validate path uses — extract + validate +
      // compile + persist config, all in one. Guaranteed to produce
      // the same node/edge badge state the Generate path does.
      const outcome = await runAndPersistCatalogValidation(userId, graphId);

      setDiagnostics(outcome.diagnostics);
      setValidatedNodes(outcome.validatedNodeIds);
      setValidatedEdges(outcome.validatedEdgeIds);

      if (outcome.status === 'valid') {
        toast.success('Schema is valid');
        setImportCatalogId(outcome.catalogId);
        setShowImportModal(true);
      } else {
        const errCount = outcome.diagnostics.filter(
          (d: Diagnostic) => d.level === 'error',
        ).length;
        toast.error(
          `${errCount} schema error${errCount !== 1 ? 's' : ''} found`,
        );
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
    if (mode === 'ai') {
      await handleGenerateWithAI();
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

    // Reset the progress UI state in case the user is retrying after
    // a previous rollback. `genShowSuccess` and `genSuccessResult`
    // must start clean so the overlay renders the loading layout
    // on the very first frame.
    setGenPhase('loading-datasets');
    setGenShowSuccess(false);
    setGenSuccessResult(null);
    setGeneratingStatus('Reading datasets and their constraints…');
    setPhase('generating');

    // Wall-clock start so the success overlay can show the
    // "Completed in X.Xs" footer at the end, mirroring the pair
    // generation surface.
    const pipelineStartMs = Date.now();

    patchAbortRef.current?.abort();
    const ctrl = new AbortController();
    patchAbortRef.current = ctrl;

    try {
      // ── Phase 1: loading-datasets ──
      // Cache: 'no-store' because we want fresh metadata at every
      // generate (the user might have re-synced the source between
      // opening the empty state and clicking generate). Cheap call —
      // it's a single SELECT against the datasets table, not the
      // source database.
      const url =
        `/api/datasets?` +
        `&credentialId=${encodeURIComponent(pickedSource.credentialId)}`;
      const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error || `HTTP ${res.status}`);
      }
      const data = await res.json();
      const datasets = (data?.datasets || []) as DatasetForGenerator[];

      if (ctrl.signal.aborted) return;

      // ── Phase 2: building-graph ──
      setGenPhase('building-graph');
      setGeneratingStatus(
        `Deriving nodes and edges from ${datasets.length} table${datasets.length !== 1 ? 's' : ''}…`,
      );
      const { nodes, edges, stats } = generateGraphFromSchema({ datasets });

      // Edge total sums THREE buckets from the generator:
      //   • real FK edges (catalog-backed constraints)
      //   • soft FK edges (inferred from naming conventions, Sprint 2)
      //   • junction-derived edges (collapsed N:M bridges)
      const edgeTotal =
        stats.edgesFromForeignKeys +
        stats.edgesFromSoftFks +
        stats.joinTablesDetected;

      // ── Phase 3: saving-graph ──
      // Patch state AND start_mode together so the empty-state reopen
      // rule (`start_mode != null OR hasPersistedWork`) flips to
      // "started" in a single round-trip — no intermediate state.
      setGenPhase('saving-graph');
      setGeneratingStatus(
        `Persisting ${stats.nodesCreated} node${stats.nodesCreated !== 1 ? 's' : ''}` +
          ` and ${edgeTotal} edge${edgeTotal !== 1 ? 's' : ''}…`,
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

      // ── Phase 4: validating ──
      // Auto-validate so ticks are visible from the first frame. The
      // generator is designed to produce validator-clean output, so
      // this should always succeed with status='valid'. We still nest
      // the try so a transient validation failure doesn't rollback
      // the whole generate — the graph is already persisted and the
      // user can click Export manually to retry validation.
      let validationOutcome: CatalogValidationOutcome | null = null;
      let validationErrorMessage: string | null = null;
      try {
        setGenPhase('validating');
        setGeneratingStatus('Running the catalog validator…');
        validationOutcome = await runAndPersistCatalogValidation(
          userId,
          graphId,
          ctrl.signal,
        );
        if (ctrl.signal.aborted) return;
        setDiagnostics(validationOutcome.diagnostics);
        setValidatedNodes(validationOutcome.validatedNodeIds);
        setValidatedEdges(validationOutcome.validatedEdgeIds);
      } catch (validationErr) {
        if (isAbortError(validationErr)) return;
        validationErrorMessage =
          validationErr instanceof Error
            ? validationErr.message
            : 'Network error';
        console.warn(
          '[GraphEmptyState] auto-validation failed',
          validationErr,
        );
      }

      // ── Phase 5: complete → success overlay → transition ──
      // Build the success result object the overlay reads. The
      // `errorCount` here is strictly from the validator's *error*-level
      // diagnostics — warnings don't count, so a schema with only
      // DATASET_EMPTY warnings shows the green success header.
      const errorCount = validationOutcome
        ? validationOutcome.diagnostics.filter((d) => d.level === 'error').length
        : 0;

      const successResult: SchemaGenSuccess = {
        nodesCreated: stats.nodesCreated,
        edgesTotal: edgeTotal,
        edgesFromForeignKeys: stats.edgesFromForeignKeys,
        edgesFromSoftFks: stats.edgesFromSoftFks,
        joinTablesDetected: stats.joinTablesDetected,
        errorCount,
        durationMs: Date.now() - pipelineStartMs,
      };

      // Fire the summary toast BEFORE swapping to the success overlay,
      // so sonner has time to mount while the animations play out.
      // Description priority is unchanged from the previous flow:
      //   1. Validation failure (rare but actionable)
      //   2. Schema errors found (defensive)
      //   3. Dangling references (user hint about unsynced tables)
      //   4. Soft FK inference (transparency)
      //   5. Junction collapse (transparency)
      //   6. Clean happy path — "Schema validated ✓"
      const description = validationErrorMessage
        ? `Graph saved, but auto-validation failed: ${validationErrorMessage}. Click Export to retry.`
        : errorCount > 0
        ? `${errorCount} schema error${errorCount !== 1 ? 's' : ''} found — open the node or edge to inspect.`
        : stats.danglingReferencesSkipped > 0
        ? `${stats.danglingReferencesSkipped} reference${
            stats.danglingReferencesSkipped !== 1 ? 's' : ''
          } skipped — they point to tables not in this source.`
        : stats.edgesFromSoftFks > 0
        ? `${stats.edgesFromSoftFks} relationship${
            stats.edgesFromSoftFks !== 1 ? 's' : ''
          } inferred from naming conventions (no formal FK in the schema).`
        : stats.joinTablesDetected > 0
        ? `${stats.joinTablesDetected} join table${
            stats.joinTablesDetected !== 1 ? 's' : ''
          } collapsed into direct relationships.`
        : validationOutcome?.status === 'valid'
        ? 'Schema validated — every node and edge passed checks.'
        : undefined;

      const headline =
        `Generated ${stats.nodesCreated} node${stats.nodesCreated !== 1 ? 's' : ''}` +
        ` and ${edgeTotal} edge${edgeTotal !== 1 ? 's' : ''}`;

      if (validationErrorMessage || errorCount > 0) {
        toast.error(headline, description ? { description } : undefined);
      } else {
        toast.success(headline, description ? { description } : undefined);
      }

      // Swap the overlay into its success state and hold for 2.4s —
      // same cadence as the pair generation progress surface. Total
      // budget: 0.5s circle draw + 0.3s check pop + 0.3s title fade +
      // 0.3s stats fade + 0.3s pills fade + 0.3s time fade + ~0.4s
      // reading tail. Feels "polished" without dragging.
      setGenSuccessResult(successResult);
      setGenShowSuccess(true);

      window.setTimeout(() => {
        // Guard against the user having navigated away during the
        // hold — if the controller was aborted we're not in the
        // generating phase anymore and setPhase would fight with
        // whatever the new flow is.
        if (ctrl.signal.aborted) return;
        setGeneratingStatus('');
        setPhase('started');
      }, 2400);
    } catch (err) {
      if (isAbortError(err)) return;
      // Rollback the FULL phase machine to picker so the user can
      // retry or pick a different mode. Clear the status string and
      // reset the progress overlay state so a subsequent attempt
      // doesn't briefly flash stale phases or stats.
      setPhase('picker');
      setGeneratingStatus('');
      setGenShowSuccess(false);
      setGenSuccessResult(null);
      setGenPhase('loading-datasets');
      const message = err instanceof Error ? err.message : 'Network error';
      toast.error('Could not generate graph from schema', { description: message });
      console.warn('[GraphEmptyState] generate from schema failed', err);
    }
  };

  // ── Generate with AI ──────────────────────────────────────────
  // Same flow as handleGenerateFromSchema but delegates to
  // /api/graphs/enhance which runs the deterministic generator
  // PLUS a single Sonnet call that patches labels, cardinalities,
  // types, and suggests missing edges.
  const handleGenerateWithAI = async () => {
    if (!canPersist || !userId || !graphId) {
      setPhase('started');
      return;
    }
    if (!pickedSource?.credentialId) {
      toast.error('Pick a data source first');
      return;
    }

    setGenPhase('loading-datasets');
    setGenShowSuccess(false);
    setGenSuccessResult(null);
    setGeneratingStatus('Reading datasets and enhancing with AI…');
    setPhase('generating');

    const pipelineStartMs = Date.now();
    patchAbortRef.current?.abort();
    const ctrl = new AbortController();
    patchAbortRef.current = ctrl;

    try {
      // ── Phase 1-2: combined in the server endpoint ────────────
      setGenPhase('building-graph');
      setGeneratingStatus('Generating graph and enhancing with AI…');

      const res = await fetch('/api/graphs/enhance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          credentialId: pickedSource.credentialId,
        }),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error || `HTTP ${res.status}`);
      }
      const { nodes, edges, stats } = await res.json();

      if (ctrl.signal.aborted) return;

      // ── Phase 3: persist ──────────────────────────────────────
      const edgeTotal =
        (stats?.edgesFromForeignKeys || 0) +
        (stats?.edgesFromSoftFks || 0) +
        (stats?.joinTablesDetected || 0);

      setGenPhase('saving-graph');
      setGeneratingStatus(
        `Persisting ${stats?.nodesCreated || nodes.length} node${(stats?.nodesCreated || nodes.length) !== 1 ? 's' : ''}` +
        ` and ${edgeTotal} edge${edgeTotal !== 1 ? 's' : ''}…`,
      );

      await patchGraph(
        {
          userId,
          fileId: graphId,
          startMode: 'ai',
          state: { nodes, edges },
        },
        { signal: ctrl.signal },
      );

      if (ctrl.signal.aborted) return;

      // ── Phase 4: auto-validate ────────────────────────────────
      let validationOutcome: CatalogValidationOutcome | null = null;
      let validationErrorMessage: string | null = null;
      try {
        setGenPhase('validating');
        setGeneratingStatus('Running the catalog validator…');
        validationOutcome = await runAndPersistCatalogValidation(
          userId,
          graphId,
          ctrl.signal,
        );
        if (ctrl.signal.aborted) return;
        setDiagnostics(validationOutcome.diagnostics);
        setValidatedNodes(validationOutcome.validatedNodeIds);
        setValidatedEdges(validationOutcome.validatedEdgeIds);
      } catch (valErr) {
        if (isAbortError(valErr)) return;
        validationErrorMessage =
          valErr instanceof Error ? valErr.message : 'unknown error';
        console.warn('[GraphEmptyState] AI auto-validation failed', valErr);
      }

      if (ctrl.signal.aborted) return;

      // ── Success overlay ───────────────────────────────────────
      const errorCount = validationOutcome
        ? validationOutcome.diagnostics.filter((d: Diagnostic) => d.level === 'error').length
        : 0;
      const fkEdges = stats?.edgesFromForeignKeys || 0;
      const softEdges = stats?.edgesFromSoftFks || 0;
      const joinEdges = stats?.joinTablesDetected || 0;
      const successResult: SchemaGenSuccess = {
        nodesCreated: stats?.nodesCreated || nodes.length,
        edgesTotal: fkEdges + softEdges + joinEdges,
        edgesFromForeignKeys: fkEdges,
        edgesFromSoftFks: softEdges,
        joinTablesDetected: joinEdges,
        errorCount,
        durationMs: Date.now() - pipelineStartMs,
      };

      setGenSuccessResult(successResult);
      setGenShowSuccess(true);

      // Transition to canvas after brief delay.
      await new Promise((r) => setTimeout(r, 1800));
      if (ctrl.signal.aborted) return;
      setPhase('started');
    } catch (err) {
      if (isAbortError(err)) return;
      setPhase('picker');
      setGeneratingStatus('');
      setGenShowSuccess(false);
      setGenSuccessResult(null);
      setGenPhase('loading-datasets');
      const message = err instanceof Error ? err.message : 'Network error';
      toast.error('Could not generate graph with AI', { description: message });
      console.warn('[GraphEmptyState] generate with AI failed', err);
    }
  };

  return (
    <div className={styles.root}>
      {/* ── Top nav ── Layout: [graph icon] [← back] [graph name].
          Same icon WorkspaceShell uses for the Graphs entry —
          BpIcon name="graph" size=18 color=#2d72d2. */}
      <AppTopBar
        icon="graph"
        iconColor={GRAPH_ICON_COLOR}
        shadedIcon
        onIconClick={onBack}
        content={
          <>
            <ArtifactBreadcrumb
              fileId={graphId}
              name={displayName}
              fallbackRoot="Graphs"
              onOpenInFiles={onOpenInFiles}
              onRootClick={onBack}
              renameNode={renaming && graphId ? (
                <InlineRename
                  value={displayName}
                  onSubmit={handleRename}
                  onClose={() => setRenaming(false)}
                  checkAvailability={(n) => checkArtifactNameAvailable(graphId, n)}
                  width={220}
                />
              ) : undefined}
              trailing={graphId ? <FavoriteStar pinned={fav.pinned} onToggle={fav.toggle} /> : undefined}
            />

            {/* File / Help — right after the route, mirroring the saved-Map top bar */}
            <AppMenuBar
              resourceNoun="graph"
              pathLabel={`Graphs / ${displayName}`}
              fileId={graphId}
              onNew={onNewGraph ?? onBack}
              onOpen={onBack}
              onRename={graphId ? () => setRenaming(true) : undefined}
              onMove={graphId && userId ? () => setMoving(true) : undefined}
              onShare={graphId ? () => setSharing(true) : undefined}
              favorite={fav.pinned}
              onToggleFavorite={graphId ? fav.toggle : undefined}
              trashed={trash.trashed}
              onTrash={graphId ? () => setConfirmAction('trash') : undefined}
              onRestore={graphId ? () => setConfirmAction('restore') : undefined}
              leadingDivider
            />

            <div style={{ flex: 1 }} />
            {graphId && (
              <div style={{ display: 'flex', alignItems: 'center', marginRight: phase === 'started' ? 12 : 0 }}>
                <BacklinksButton resourceId={graphId} resourceType="graph" />
              </div>
            )}

            {phase === 'started' && (
              <button
                type="button"
                className={styles.exportBtn}
                onClick={handleExport}
                disabled={exporting}
                title="Compile and export graph schema"
                style={{ marginLeft: 0 }}
              >
                {exporting ? 'Importing…' : 'Import'}
              </button>
            )}
          </>
        }
      />

      {moving && graphId && userId && (
        <MoveArtifactModal
          userId={userId}
          fileId={graphId}
          name={displayName}
          fileType="graph"
          onClose={() => setMoving(false)}
        />
      )}
      {sharing && graphId && (
        <ShareResourceModal
          fileId={graphId}
          name={displayName}
          fileType="graph"
          onClose={() => setSharing(false)}
        />
      )}
      {confirmAction === 'trash' && graphId && (
        <ConfirmDialog
          icon="warning-sign"
          iconColor="#d9822b"
          title={<>Move <strong>{displayName}</strong> to trash?</>}
          body="You will be able to restore it later from this menu."
          confirmLabel="Move to trash"
          onConfirm={async () => { await trash.trash(); setConfirmAction(null); }}
          onClose={() => setConfirmAction(null)}
        />
      )}
      {confirmAction === 'restore' && graphId && (
        <ConfirmDialog
          title={<>Do you want to restore <strong>{displayName}</strong> from the trash?</>}
          confirmLabel="Restore"
          onConfirm={async () => { await trash.restore(); setConfirmAction(null); }}
          onClose={() => setConfirmAction(null)}
        />
      )}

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
        // Active loading state for "Generate from schema". Renders the
        // SchemaGenerationProgress component which calques the pair-
        // generation UI from studio (phase dots, progress bar,
        // animated circle + check on success). The component is
        // purely presentational — all state transitions are driven
        // by handleGenerateFromSchema via the props below.
        <div className={styles.canvas} aria-busy={!genShowSuccess}>
          <SchemaGenerationProgress
            currentPhase={genPhase}
            subtitle={generatingStatus}
            showSuccess={genShowSuccess}
            successResult={genSuccessResult}
          />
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
                desc="Define a graph model and data mapping automatically from datasets and constraints."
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
      {showImportModal && graphId && userId && importCatalogId && (
        <RunImportModal
          userId={userId}
          graphId={graphId}
          graphName={graphName || 'Untitled graph'}
          catalogId={importCatalogId}
          onClose={() => setShowImportModal(false)}
          onRun={() => { setShowImportModal(false); onImportDone?.(); }}
        />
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
  return <>{renderIconByName('data-cloud', 42, 'var(--ws-text-tertiary, #8b949e)')}</>;
}

function SchemaIcon() {
  return <>{renderIconByName('th', 42, '#43a047')}</>;
}

function AiIcon() {
  return <img src="/logos/claude.svg" alt="Claude" width={42} height={42} />;
}
