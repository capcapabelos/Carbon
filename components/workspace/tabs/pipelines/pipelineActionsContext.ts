'use client';

// components/workspace/tabs/pipelines/pipelineActionsContext.ts
// ═══════════════════════════════════════════════════════════════════
// Leaf module for the canvas↔node bridge contexts. Extracted out of
// PipelineCanvas so the custom node components (PipelineModelNode,
// PipelineTransformPathNode, …) can consume `usePipelineActions` /
// `useHoverIsland` WITHOUT importing PipelineCanvas back.
//
// Why this exists: PipelineCanvas imports every node component (to build
// NODE_TYPES), and the nodes used to import the hooks from PipelineCanvas
// — a hard runtime import cycle. Adding a new member to `PipelineActions`
// (e.g. `openModelInputs`) would then leave Turbopack/Fast-Refresh in a
// partially-updated state: the node module reloads while the mounted
// PipelineCanvasInner keeps a STALE `pipelineActions` object missing the
// new key, so `actions?.openModelInputs?.(id)` silently no-ops. Having
// the contexts in a dependency-free leaf breaks the cycle so HMR swaps a
// node cleanly without dragging the canvas along.
// ═══════════════════════════════════════════════════════════════════

import { createContext, useContext } from 'react';
import type { JoinDatasetEntry } from './PipelineJoinPrompt';
import type { ReadMode } from '@/lib/pipelines/readMode';
import type { CheckpointStrategy } from '@/lib/pipelines/checkpointStrategy';

// ── Bridge from custom nodes back to the canvas-level modal state ──
// Custom node types are instantiated by ReactFlow with only the `data`
// they were saved with. They have no direct access to canvas-level
// callbacks, so the context exposes the few imperative actions the
// floating menu inside `PipelineSourceNode` needs to trigger.
export interface SourceConnectionPayload {
  credentialId: string;
  sourceFileId: string | null;
  credentials: Record<string, any>;
}

export interface PipelineActions {
  /** Open the modal directly at the credentials step for the source artifact
   *  with the given node id. Pre-fills the form from any saved credentials
   *  so the user doesn't see an empty editor on a previously-configured
   *  source. */
  openConfigureForSource: (sourceNodeId: string) => void;
  /** Open the modal directly at the explore (tables + preview + sync panel)
   *  step. Reuses the saved credentialId on the node to skip the connect
   *  round-trip; falls back to the inline "Source not configured" error
   *  when the source has never been wired up yet. */
  openExploreForSource: (sourceNodeId: string) => void;
  /** Open the per-source "Import data" picker — only datasets that came
   *  from this source's syncs are listed. Selecting + confirming spawns
   *  dataset nodes on the canvas as a shortcut. */
  openImportDataForSource: (sourceNodeId: string) => void;
  /** Persist the connection identifiers + the credentials snapshot back on
   *  the source node so future Explore/Configure calls don't start empty. */
  attachSourceConnection: (sourceNodeId: string, payload: SourceConnectionPayload) => void;

  /** Dataset-scoped versions of the toolbar chips. Triggered from the
   *  hover-island menu on each dataset node so the action targets THAT
   *  specific dataset, regardless of canvas selection. Display text is
   *  passed in for the surfaces that render it (Join prompt). */
  openTransformForDataset: (datasetId: string) => void;
  openSplitForDataset:     (datasetId: string) => void;
  /** Open the Join configurator with the given entry as Left input.
   *  Accepts a full JoinDatasetEntry so the caller can mark the kind
   *  (dataset / transform_path / pipeline_join / pipeline_split) and
   *  the split branch — the prompt renders the right family icon +
   *  branch suffix without having to introspect canvas state. */
  openJoinForDataset:      (entry: JoinDatasetEntry) => void;
  openOutputForDataset:    (datasetId: string) => void;
  /** Output-type creators — Foundry-style endpoints. The hover island
   *  flips into "outputs mode" when the user clicks Output, exposing
   *  these three actions. Each materialises a different downstream
   *  artefact from the source dataset:
   *    - Dataset:    persists as a regular dataset on the canvas.
   *    - ObjectType: opens the object-type builder pre-bound to the
   *                  dataset (column → property mapping starts there).
   *  Optional — pipeline shells that don't surface outputs can omit
   *  them; the hover island gracefully no-ops when the callback is
   *  missing. */
  createDatasetOutput?:      (sourceNodeId: string, datasetId: string) => void;
  createObjectTypeOutput?:   (sourceNodeId: string, datasetId: string) => void;
  /** Re-open the detail view for an existing output node (typically
   *  on double-click of the canvas node). Currently only wired for
   *  object_type — dataset builder is a follow-up. */
  openObjectTypeBuilder?:    (outputNodeId: string) => void;
  /** Open the Outputs rail panel directly on the detail view for the
   *  given output. Used by the Edit pill on dataset outputs — opens
   *  the panel if closed and routes it to the right card. */
  openOutputDetail?:         (outputId: string) => void;
  /** Phase C — open the widget editor for an existing transform_path,
   *  pre-populated with its persisted snapshot. Triggered by clicking
   *  the transform_path node on the canvas. Wiring + editor mount
   *  lives in Phase D. Optional so consumers that don't render
   *  transform_path nodes don't need to implement it. */
  openTransformPath?:      (transformPathId: string) => void;
  /** Pipeline Joins MVP — open the join builder for an existing join
   *  transform_path (the row's `source_dataset_right IS NOT NULL`).
   *  The builder re-hydrates from `widget_snapshot` as a JoinSpec and
   *  Apply reuses the same TP id so re-applies stay update-in-place. */
  openJoin?:               (transformPathId: string) => void;
  /** Open the model-inputs editor for a connected model node. Resolves
   *  the model signature (by alias / latest) and the upstream input
   *  dataset (off the node's wired target edge) so the overlay can map
   *  each model-API input to a column / expression / value. */
  openModelInputs?:        (modelNodeId: string) => void;
  /** Hover-island "Trained model" affordance — spawn / attach a trained
   *  model that consumes this dataset. Optional; the island no-ops when
   *  the host pipeline doesn't wire it. */
  createModelForDataset?:  (datasetId: string) => void;
  /** Hover-island "Explain" affordance — open an AI explanation of the
   *  dataset / artifact behind this island. Optional; no-ops unwired. */
  explainForDataset?:      (datasetId: string) => void;
  /** Edit pill on a manual-table node — re-open the full-screen table editor
   *  seeded with the node's schema + rows. Apply updates the node in place and
   *  re-persists under the same producedDatasetId. */
  editManualTable?:        (manualNodeId: string) => void;
}

export const PipelineActionsContext = createContext<PipelineActions | null>(null);

export function usePipelineActions(): PipelineActions | null {
  return useContext(PipelineActionsContext);
}

/** Hover-island state — at most one island is open at a time across
 *  the canvas. The island used to popup on mouse-hover; the new model
 *  is click-to-open + click-outside-to-close. `openId` is the canvas
 *  node id whose island is currently visible; null means none. The
 *  global mousedown listener (declared in PipelineCanvasInner) clears
 *  it when the click lands inside the canvas shell but outside any
 *  open island. Clicks outside the shell (top bar, bottom panel,
 *  modals) are intentionally ignored. */
export interface HoverIslandState {
  openId: string | null;
  setOpenId: (id: string | null) => void;
}
export const HoverIslandContext = createContext<HoverIslandState | null>(null);

export function useHoverIsland(): HoverIslandState {
  const ctx = useContext(HoverIslandContext);
  // Safe fallback for consumers rendered outside the provider (tests,
  // standalone storybooks). Returns a no-op shape so call sites don't
  // need to defend against null on every read.
  return ctx ?? { openId: null, setOpenId: () => {} };
}

// ── Propagated read mode (computation mode) per node ──────────────────
// The canvas resolves every artifact's mode from the leaf datasets'
// requested modes + the DAG topology (see `propagateReadModes`) and
// exposes the result here. Nodes read their own mode by id to render a
// consistent indicator — derived, never persisted, so it stays out of
// node.data / the saved spec.
export const ReadModeContext = createContext<Map<string, ReadMode>>(new Map());

export function useNodeReadMode(nodeId: string): ReadMode {
  return useContext(ReadModeContext).get(nodeId) ?? 'snapshot';
}

// ── Checkpoint set ────────────────────────────────────────────────────
// Node ids marked as checkpoints via the artifact menu. Provided by the
// canvas (derived from the persisted `checkpointNodeIds`); transform /
// split / join / model nodes read their own flag by id to render the
// checkpoint badge on their card.
export const CheckpointContext = createContext<Set<string>>(new Set());

export function useNodeIsCheckpoint(nodeId: string): boolean {
  return useContext(CheckpointContext).has(nodeId);
}

// Per-node checkpoint STRATEGY (the storage tier). Sparse — only nodes
// the user explicitly configured have an entry; missing = the default
// tier (resolveCheckpointStrategy). Drives the flag badge's tooltip.
export const CheckpointStrategyContext = createContext<Map<string, CheckpointStrategy>>(new Map());

export function useNodeCheckpointStrategy(nodeId: string): CheckpointStrategy | undefined {
  return useContext(CheckpointStrategyContext).get(nodeId);
}
