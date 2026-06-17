'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactFlow, {
  Background,
  BackgroundVariant,
  ConnectionLineType,
  ReactFlowProvider,
  SelectionMode,
  addEdge,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type EdgeTypes,
  type Node,
  type NodeTypes,
  type ReactFlowInstance,
} from 'reactflow';
import 'reactflow/dist/style.css';
import {
  ChevronDown,
  ChevronsDown,
  ChevronsUp,
  Plus,
  Minus,
  Maximize2,
  Download,
  Upload,
  Info,
  Database,
  PlusCircle,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useUser } from '@clerk/nextjs';
import { useDarkMode } from '@/context/DarkModeContext';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import PipelineDatasetNode, { type PipelineDatasetNodeData } from './PipelineDatasetNode';
import PipelineTransformPathNode, { type PipelineTransformPathNodeData } from './PipelineTransformPathNode';
import PipelineJoinNode, { type PipelineJoinNodeData } from './PipelineJoinNode';
import PipelineSplitNode, { type PipelineSplitNodeData } from './PipelineSplitNode';
import PipelineOutputNode, {
  makeDefaultOutputName,
  type PipelineOutputKind,
  type PipelineOutputNodeData,
} from './PipelineOutputNode';
import { findFreePosition } from './layoutHelpers';
import PipelineEdge from './PipelineEdge';
import { transformPathArtifact, type TransformPathRow } from './artifacts/transformPath';
import { splitArtifact, type SplitPairRow } from './artifacts/split';
import { buildArtifactCopyPayload } from '@/lib/pipelines/copyPayload';
import { type ClipboardImport, DATASET_RID_RE } from '@/lib/pipelines/parseClipboardImport';
import { resolveReadMode, propagateReadModes, type ReadMode } from '@/lib/pipelines/readMode';
import { resolveCheckpointStrategy, type CheckpointStrategy } from '@/lib/pipelines/checkpointStrategy';
import { diffSpecToEvents, emitPipelineEvents, type AuditSpecSnapshot } from '@/lib/pipelines/auditEvents';
import ReadModeExampleModal from './ReadModeExampleModal';
import CheckpointStrategyModal from './CheckpointStrategyModal';
import type { JoinSpec } from '@/lib/pipelines/joinSpec';
import { useArtifactSync } from './artifacts/useArtifactSync';
import { findSourceNode } from './artifacts/findSourceNode';
import PipelineModelNode, { type PipelineModelNodeData, type ModelInputIssue } from './PipelineModelNode';
import { compileModelInputProjection, type ModelSignatureInput } from '@/lib/pipelines/modelInputCompiler';
import { planModelOutputColumns, buildModelOutputSchema, type ModelOutputColumn } from '@/lib/ml/inference/predictionOutput';
import { deriveTaskFromAlgorithm, isSupportedAlgorithm } from '@/lib/ml/registry/predict-helpers';
import PipelineModelInputsView from './PipelineModelInputsView';
import type { ConditionValue } from './PipelineConditionInput';
import PipelineSourceNode, { type PipelineSourceNodeData } from './PipelineSourceNode';
import BottomPanelDatasetView from './BottomPanelDatasetView';
import BottomPanelSplitView from './BottomPanelSplitView';
import BottomPanelOperatorView, { type OperatorPreviewData } from './BottomPanelOperatorView';
import BottomPanelPipelineErrorsView, { type PipelineErrorEntry, type Issue as PipelineIssue } from './BottomPanelPipelineErrorsView';
import PipelineEditorExitDialog from './PipelineEditorExitDialog';
import PipelineTransformView from './PipelineTransformView';
import PipelineSplitView from './PipelineSplitView';
import PipelineOutputObjectTypeView from './PipelineOutputObjectTypeView';
import PipelineJoinPrompt, { type JoinDatasetEntry } from './PipelineJoinPrompt';
import PipelineModelSelectPrompt, { type ImportableModel } from './PipelineModelSelectPrompt';
import PipelineTrainedModelsModal from './PipelineTrainedModelsModal';
import PipelineExplainMenu from './PipelineExplainMenu';
import {
  PipelineActionsContext,
  HoverIslandContext,
  ReadModeContext,
  CheckpointContext,
  CheckpointStrategyContext,
} from './pipelineActionsContext';
import PipelineMediaSetNode, { type PipelineMediaSetNodeData, type UnstructuredColumn } from './PipelineMediaSetNode';
import BottomPanelUnstructuredDatasetView from './BottomPanelUnstructuredDatasetView';
import ManualTableEditor, { type ManualTableResult } from './ManualTableEditor';
import BottomPanelMediaSetView from './BottomPanelMediaSetView';
import { setMediaSetPreview } from './mediaSetPreviewStore';
import { MEDIA_SET_SCHEMA } from '@/lib/pipelines/mediaSetSchema';
import type {
  PipelineActions,
  SourceConnectionPayload,
  HoverIslandState,
} from './pipelineActionsContext';
import PipelineJoinView from './PipelineJoinView';
import {
  getFieldErrors,
  getTransformSpec,
  type WidgetState,
} from '@/lib/pipelines/transformSpecs';
import { splitHasAdvisories } from '@/lib/pipelines/splitSpec';
import {
  cleanupProducedArtifact,
  deletionConfirmMessage,
  inferProducedArtifact,
  type ProducedArtifactDescriptor,
} from '@/lib/pipelines/cleanup-produced-artifact';
import PipelineNodeContextMenu, { type PipelineContextMenuItem } from './PipelineNodeContextMenu';
import PipelineArtifactMenu, { type ArtifactKind } from './PipelineArtifactMenu';
import { downloadDatasetCsv } from './downloadDatasetCsv';
import RenameModal from './RenameModal';
import AddDataModal, { type SelectedDataset } from './AddDataModal';
import { isIntermediateMetadata } from '@/lib/datasets/intermediate';
import AddDataToNodeModal from './AddDataToNodeModal';
import SourceDataModal from './SourceDataModal';
import UploadFilesModal from '../projects/UploadFilesModal';
import type { IntegrationDefinition } from '@/app/(app)/[slug]/integraciones/lib/registry';
import styles from './pipelineCanvas.module.css';
// Search-match paint lives on ArtifactCard (header/border), so the trigger
// classes are sourced from its module and stamped onto the node wrapper.
import acStyles from './artifact/artifactCard.module.css';
import AppTopBar from '@/components/workspace/shared/AppTopBar';
import InlineRename from '@/components/workspace/shared/InlineRename';
import MoveArtifactModal from '@/components/workspace/shared/MoveArtifactModal';
import ShareResourceModal from '@/components/workspace/shared/ShareResourceModal';
import FavoriteStar from '@/components/workspace/shared/FavoriteStar';
import PipelineLegend, { type ColorGroup } from './PipelineLegend';
import PipelineColorsMenu from './PipelineColorsMenu';
import PipelineCollapsedGroupNode, { EXPAND_GROUP_EVENT, COLLAPSE_GROUP_EVENT } from './PipelineCollapsedGroupNode';
import ConfirmDialog from '@/components/workspace/shared/ConfirmDialog';
import { checkArtifactNameAvailable } from '@/lib/projects/nameAvailability';
import { copyArtifactFullPath } from '@/lib/projects/artifactPath';
import ArtifactBreadcrumb from '@/components/workspace/shared/ArtifactBreadcrumb';
import { useArtifactFavorite } from '@/lib/projects/useArtifactFavorite';
import { useArtifactTrash } from '@/lib/projects/useArtifactTrash';
import type { PipelineRow } from './PipelinesTab';
import { RIGHT_RAIL_PANELS } from './rightRail/panels';
import { RailPanelHost } from './rightRail/RailPanelHost';
import { PipelineCanvasProvider, EMPTY_FILE_TREE, type OutputDataPatch, type PipelineSearchNode, type PipelineFileTree } from './pipelineCanvasContext';
import { validateColumn as validateOutputColumn } from './rightRail/columnValidation';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';

interface Props {
  pipeline: PipelineRow;
  onBack: () => void;
  /** Data Connection "Subir datos estáticos" hand-off: when true, the canvas
   *  pops the Upload-files modal once on top of its (empty) first paint. */
  autoOpenUpload?: boolean;
  /** Data Connection "Generar datos de prueba" hand-off: when true, the canvas
   *  pops the Enter-data-manually editor once on top of its first paint. */
  autoOpenManualTable?: boolean;
  /** File ▸ New pipeline — routes to the dedicated CreatePipelineView. */
  onNew?: () => void;
  /** File ▸ Rename — persist the new name + sync the parent list. Throws on failure. */
  onRename?: (next: string) => Promise<void> | void;
  /** Breadcrumb deep-link — opens Project & Files at the project root (no
   *  folderId) or at a specific folder. Threaded from the tab so the canvas
   *  stays decoupled from the shell's navigation context. */
  onOpenInFiles?: (projectId: string, folderId?: string | null) => void;
  /** Artifact menu ▸ Open — switches to the Datasets app with this dataset
   *  pre-selected. Threaded from the tab (same decoupling as onOpenInFiles). */
  onOpenDataset?: (datasetId: string) => void;
  /** Artifact menu ▸ Open for a media set / unstructured upload node — opens
   *  the dedicated DataAssetView gallery for the backing artifact,
   *  kind-discriminated (mirrors openProjectFile's media_set / unstructured
   *  cases). The canvas resolves the file id from the backing dataset. */
  onOpenMediaSet?: (opts: {
    kind: 'media_set' | 'unstructured_dataset';
    fileId: string | null;
    name: string;
    datasetId: string;
    projectId: string | null;
  }) => void;
  /** Artifact menu ▸ Actions ▸ Analyze in Jupyter — creates/reuses a notebook
   *  seeded with the dataset and opens the Jupyter app on it. */
  onAnalyzeInJupyter?: (datasetId: string, datasetName: string) => void;
  /** Artifact menu ▸ Actions ▸ Create new pipeline — opens the creation view
   *  with this dataset seeded as the new pipeline's first node. */
  onCreatePipelineWithDataset?: (datasetNode: { id: string; type: string; position: { x: number; y: number }; data: Record<string, unknown> }) => void;
  /** Artifact menu ▸ Actions ▸ Create new object type — opens the Ontology
   *  Manager with the create-object-type wizard, dataset pre-selected. The
   *  shape matches the wizard's SourceSelection. */
  onCreateObjectType?: (source: {
    sourceId: string; sourceName: string; sourceIcon: string;
    sourceService: string; datasetId: string; datasetName: string;
  }) => void;
  /** Artifact menu ▸ Actions ▸ Explore in canvas — opens the data-lineage
   *  canvas as an unsaved scratch sheet with this dataset placed as a node. */
  onExploreInCanvas?: (dataset: { datasetId: string; table: string; schema?: string; columnCount?: number }) => void;
  /** Artifact menu ▸ Actions ▸ Train in Training Studio — opens the Studio's
   *  normal create flow; the post-create wizard opens with this dataset
   *  pre-selected. The shape matches the wizard's BrowsedItem. */
  onTrainInStudio?: (dataset: {
    id: string; name: string; displayName: string; type: string;
    projectId: string; projectName: string; sourceId?: string;
    metadata?: Record<string, unknown>;
  }) => void;
}

type FlowNode = Node;
type FlowEdge = Edge;

interface PipelineSpec {
  nodes?: FlowNode[];
  edges?: FlowEdge[];
  /** Trained models imported into THIS Pipeline Builder via the
   *  "Trained models" modal. Persisted so the modal + select-prompt
   *  dropdown survive refresh (the registered model itself lives in the
   *  ML tables; this is just the per-pipeline curated set). */
  importedModels?: ImportableModel[];
  /** Rail File-tree panel's folder/grouping overlay. Pure organisation —
   *  doesn't touch the DAG. Persisted here so folders + drag-drops
   *  survive reloads. */
  fileTree?: PipelineFileTree;
  /** Legend color groups (swatch + name + painted node ids). Persisted
   *  here so the Legend survives reload, mirroring how the graph editor
   *  stores them in graph_data.colorGroups. */
  colorGroups?: ColorGroup[];
  /** Node ids hidden via the artifact menu's "Hide nodes" (hides a
   *  node's downstream). Persisted so the hidden set + the "Show N
   *  hidden nodes" affordance survive reload, including for artifact-
   *  table nodes that re-hydrate without their `hidden` flag. */
  hiddenNodeIds?: string[];
  /** Node ids marked as checkpoints (transform / split / join / model).
   *  Persisted so the checkpoint flag badge survives reload, including
   *  for artifact-table nodes that re-hydrate without node-level state. */
  checkpointNodeIds?: string[];
  /** Per-checkpoint storage strategy (the tier). Sparse — keyed by node
   *  id, only for nodes the user explicitly configured. Persisted in
   *  spec (no migration — schemaless JSONB), consumed by the deploy
   *  worker from P2 onward. */
  checkpointStrategies?: Record<string, CheckpointStrategy>;
}

const NODE_TYPES: NodeTypes = {
  dataset:        PipelineDatasetNode,
  source:         PipelineSourceNode,
  // Uploaded media set (Data Connection "Subir datos estáticos"). A leaf
  // input like a dataset — lives purely in spec.nodes, emits a right handle.
  media_set:      PipelineMediaSetNode,
  // ML model artifact — bootstrapped into the canvas by the MLClassic
  // "Create a pipeline" CTA. Has both target (left) and source (right)
  // handles since a model sits mid-DAG: takes an input dataset, emits
  // predictions. Visual + handlers live in PipelineModelNode; data
  // shape in PipelineModelNodeData. Persisted in spec.nodes (not the
  // transform_paths table) — the spec round-trip is enough for now.
  model:          PipelineModelNode,
  // Phase C — new artifact: the operation node produced by Apply.
  // Visual + handlers live in PipelineTransformPathNode; data is
  // hydrated from the transform_paths table at canvas mount time
  // (Phase D).
  transform_path: PipelineTransformPathNode,
  // Pipeline Joins MVP — same table (transform_paths) but rendered
  // with a distinct visual (purple header, two left handles labelled
  // "Left dataset" / "Right dataset"). The transformPathArtifact
  // descriptor discriminates by `source_dataset_right` nullability
  // and routes rows through `makeJoinNode` when applicable.
  pipeline_join:  PipelineJoinNode,
  // Pipeline Splits MVP — also stored in transform_paths but as a
  // PAIR of rows distinguished by `output_branch`. splitArtifact
  // groups the pair into a single synthetic row and renders one
  // node with two source handles (matched / unmatched).
  pipeline_split: PipelineSplitNode,
  // Output endpoints — Foundry-style terminal nodes. One component
  // handles both kinds (dataset / object_type) discriminated by
  // `data.kind`. Created via the hover island's outputs mode;
  // persisted as part of `spec.nodes` so the canvas restores them
  // on reload.
  pipeline_output: PipelineOutputNode,
  // Collapsed color group — the single card standing in for a whole
  // group's artifacts while collapsed. Both handles (mid-DAG): external
  // edges crossing the group boundary reroute through it.
  collapsed_group: PipelineCollapsedGroupNode,
};

// Pipeline Joins MVP — single custom edge for the whole canvas. Bezier
// curves ("elastic") + a centred `+` affordance that's inert until a
// consumer wires `data.onInsert`. Applied uniformly to every edge via
// `defaultEdgeOptions.type` so additions stay consistent without
// per-call boilerplate at the artifact descriptors.
const EDGE_TYPES: EdgeTypes = {
  pipelineEdge: PipelineEdge,
};

// ── Bridge from custom nodes back to the canvas-level modal state ──
// The contexts + hooks (`PipelineActions`, `SourceConnectionPayload`,
// `usePipelineActions`, `HoverIslandState`, `useHoverIsland`) now live in
// the dependency-free leaf module `./pipelineActionsContext`, so node
// components can consume them WITHOUT importing PipelineCanvas back. That
// breaks the import cycle that previously left Fast Refresh serving a
// stale `pipelineActions` object (missing newly-added members). The
// Provider values are still built + supplied below by PipelineCanvasInner.

const FILE_MENU_ITEMS: PipelineContextMenuItem[] = [
  { id: 'new', label: 'New pipeline' },
  { id: 'open', label: 'Open pipeline…' },
  { id: 'div-1', label: '', divider: true },
  { id: 'rename', label: 'Rename', iconName: 'text-highlight' },
  { id: 'move', label: 'Move…', iconName: 'circle-arrow-right' },
  { id: 'copy-path', label: 'Copy full path', iconName: 'duplicate' },
  { id: 'div-2', label: '', divider: true },
  { id: 'share', label: 'Share…', iconName: 'people' },
  { id: 'favorite', label: 'Favorite', iconName: 'star' },
  { id: 'div-3', label: '', divider: true },
  { id: 'trash', label: 'Move to trash…', iconName: 'trash' },
];

const HELP_MENU_ITEMS: PipelineContextMenuItem[] = [
  { id: 'tour', label: 'Take a tour', iconName: 'route' },
  { id: 'hotkeys', label: 'View hotkeys', iconName: 'key', shortcut: '?' },
  { id: 'div-1', label: '', divider: true },
  { id: 'aip', label: 'Ask Ciro', iconName: 'predictive-analysis' },
  { id: 'docs', label: 'Open documentation', iconName: 'book' },
  { id: 'updates', label: 'View app updates', iconName: 'box' },
  { id: 'div-2', label: '', divider: true },
  { id: 'issue', label: 'Report issue', iconName: 'issue' },
  { id: 'feedback', label: 'Send feedback', iconName: 'comment', submenu: true },
];

function deserializeSpec(spec: Record<string, unknown> | null | undefined): PipelineSpec {
  if (!spec || typeof spec !== 'object') return { nodes: [], edges: [] };
  const out: PipelineSpec = {};
  if (Array.isArray((spec as PipelineSpec).nodes)) out.nodes = (spec as PipelineSpec).nodes;
  if (Array.isArray((spec as PipelineSpec).edges)) out.edges = (spec as PipelineSpec).edges;
  if (Array.isArray((spec as PipelineSpec).importedModels)) out.importedModels = (spec as PipelineSpec).importedModels;
  if (Array.isArray((spec as PipelineSpec).colorGroups)) out.colorGroups = (spec as PipelineSpec).colorGroups;
  if (Array.isArray((spec as PipelineSpec).hiddenNodeIds)) out.hiddenNodeIds = (spec as PipelineSpec).hiddenNodeIds;
  if (Array.isArray((spec as PipelineSpec).checkpointNodeIds)) out.checkpointNodeIds = (spec as PipelineSpec).checkpointNodeIds;
  const cps = (spec as PipelineSpec).checkpointStrategies;
  if (cps && typeof cps === 'object' && !Array.isArray(cps)) out.checkpointStrategies = cps;
  const ft = (spec as PipelineSpec).fileTree;
  if (ft && typeof ft === 'object' && Array.isArray(ft.folders) && ft.assignments && typeof ft.assignments === 'object') {
    out.fileTree = { folders: ft.folders, assignments: ft.assignments };
  }
  return out;
}

// Strip ephemeral ReactFlow state (selection, drag flags, measured rect)
// before persisting. Keeps the saved spec deterministic AND prevents the
// auto-save effect from firing on every click — selecting a node mutates
// `nodes[i].selected`, which would otherwise look like a real change.
function serializeNodesForSave(nodes: FlowNode[]): FlowNode[] {
  return nodes.map((n) => {
    const out: any = {
      id: n.id,
      type: n.type,
      position: n.position,
      data: n.data,
    };
    if (n.parentNode) out.parentNode = n.parentNode;
    if (n.extent) out.extent = n.extent;
    if (n.width != null) out.width = n.width;
    if (n.height != null) out.height = n.height;
    // Collapsed color groups hide their members via ReactFlow's `hidden`
    // flag — persist it so the collapsed state survives a reload.
    if (n.hidden) out.hidden = true;
    return out as FlowNode;
  });
}

function nodesEqualForSave(a: FlowNode[], b: FlowNode[]): boolean {
  if (a.length !== b.length) return false;
  const sa = serializeNodesForSave(a);
  const sb = serializeNodesForSave(b);
  return JSON.stringify(sa) === JSON.stringify(sb);
}

function parseDatasetName(name: string): { schema?: string; table: string } {
  const m = name.match(/^"?([^".]+)"?\."?([^"]+)"?$/);
  if (m) return { schema: m[1], table: m[2] };
  return { table: name };
}

/** Structural source dataset id a checkpoint's 'output' strategy spawns its
 *  deliberate pipeline_output from. transform/join expose `outputDatasetId`,
 *  model exposes `producedDatasetId`. Returns null when not yet applied (no
 *  id) or for splits (two branch datasets — output-as-checkpoint for splits
 *  is a follow-up). */
function checkpointSourceDatasetId(node: Node | undefined): string | null {
  if (!node) return null;
  const d = (node.data ?? {}) as { outputDatasetId?: string | null; producedDatasetId?: string | null };
  switch (node.type) {
    case 'transform_path':
    case 'pipeline_join':
      return d.outputDatasetId ?? null;
    case 'model':
      return d.producedDatasetId ?? null;
    default:
      return null;
  }
}

type SaveState = 'idle' | 'pending' | 'saving' | 'saved' | 'error';

/** Resolve the output dataset id of the artifact wired into a model
 *  node's input handle (dataset / transform / join / split branch).
 *  Shared by `openModelInputs` (drives the editor) and the upstream-
 *  schema prefetch effect (feeds the column picker via the canvas-wide
 *  cache) so the model node consumes its input columns the same way
 *  every other artifact does — no bespoke fetch. */
function resolveModelUpstreamDatasetId(
  modelNodeId: string,
  nodes: Array<{ id: string; type?: string; data?: unknown }>,
  edges: Array<{ source: string; target: string; sourceHandle?: string | null }>,
): string | null {
  const inEdge = edges.find((e) => e.target === modelNodeId);
  if (!inEdge) return null;
  const src = nodes.find((n) => n.id === inEdge.source);
  const sd = (src?.data ?? {}) as Record<string, unknown>;
  switch (src?.type) {
    case 'dataset':
      return (sd.datasetId as string | undefined) ?? null;
    case 'transform_path':
    case 'pipeline_join':
      return (sd.outputDatasetId as string | undefined) ?? null;
    case 'pipeline_split':
      return inEdge.sourceHandle === 'unmatched'
        ? (sd.unmatchedOutputDatasetId as string | undefined) ?? null
        : (sd.matchedOutputDatasetId as string | undefined) ?? null;
    case 'media_set':
      return (sd.producedDatasetId as string | undefined) ?? null;
    default:
      return null;
  }
}

/** Parse a structured upload's columns for the "unstructured dataset" flow.
 *  CSV/TSV → header columns (all string). A photo / binary / anything else →
 *  null, which the node renders as "No schema". Reads only the first 64 KB. */
async function detectUnstructuredSchema(file: File | undefined): Promise<UnstructuredColumn[] | null> {
  if (!file) return null;
  const dot = file.name.lastIndexOf('.');
  const ext = dot >= 0 ? file.name.slice(dot + 1).toLowerCase() : '';
  if (ext !== 'csv' && ext !== 'tsv') return null;
  try {
    const head = await file.slice(0, 65536).text();
    const line = head.split(/\r?\n/)[0] ?? '';
    const delim = ext === 'tsv' ? '\t' : ',';
    const cols = line.split(delim).map((c) => c.trim().replace(/^"|"$/g, '')).filter(Boolean);
    if (cols.length) return cols.map((name) => ({ name, type: 'string', nullable: true }));
  } catch { /* unreadable → no schema */ }
  return null;
}

// Resolve a canvas node to a join-input entry — used SYMMETRICALLY for the Left
// (handleOpenJoin) and Right (joinRight) slots, so every artifact kind joins
// identically on either side. Returns null when the node has no resolved output
// dataset yet (an unapplied transform/split/join). A split resolves to the given
// branch; the prompt lets the user flip it on the Right.
function resolveJoinEntry(
  n: { type?: string; data?: unknown },
  splitBranch: 'matched' | 'unmatched',
): JoinDatasetEntry | null {
  switch (n.type) {
    case 'dataset': {
      const d = n.data as PipelineDatasetNodeData | undefined;
      if (!d?.datasetId) return null;
      return { id: d.datasetId, display: d.schema ? `"${d.schema}"."${d.table}"` : d.table, kind: 'dataset' };
    }
    case 'media_set': {
      const d = n.data as PipelineMediaSetNodeData | undefined;
      if (!d?.producedDatasetId) return null;
      return { id: d.producedDatasetId, display: d.name || 'Media set', kind: 'dataset' };
    }
    case 'transform_path': {
      const d = n.data as PipelineTransformPathNodeData | undefined;
      if (!d?.outputDatasetId) return null;
      return { id: d.outputDatasetId, display: d.name ?? 'Transform path', kind: 'transform_path' };
    }
    case 'pipeline_join': {
      const d = n.data as PipelineJoinNodeData | undefined;
      if (!d?.outputDatasetId) return null;
      return { id: d.outputDatasetId, display: d.name ?? 'Join', kind: 'pipeline_join' };
    }
    case 'pipeline_split': {
      const d = n.data as PipelineSplitNodeData | undefined;
      if (!d) return null;
      const dsId = splitBranch === 'matched' ? d.matchedOutputDatasetId : d.unmatchedOutputDatasetId;
      if (!dsId) return null;
      return {
        id: dsId,
        display: `${d.name} · ${splitBranch === 'matched' ? 'True' : 'False'}`,
        kind: 'pipeline_split',
        sourceHandle: splitBranch,
      };
    }
    case 'model': {
      const d = n.data as PipelineModelNodeData | undefined;
      if (!d?.producedDatasetId) return null;
      return { id: d.producedDatasetId, display: d.modelName ?? 'Model', kind: 'model' };
    }
    default:
      return null;
  }
}

function PipelineCanvasInner({ pipeline, autoOpenUpload, autoOpenManualTable, onBack, onNew, onRename, onOpenInFiles, onOpenDataset, onOpenMediaSet, onAnalyzeInJupyter, onCreatePipelineWithDataset, onCreateObjectType, onExploreInCanvas, onTrainInStudio }: Props) {
  const initialSpec = useMemo(() => deserializeSpec(pipeline.spec), [pipeline.spec]);
  const { user } = useUser();
  const userId = user?.id ?? '';
  const { darkMode } = useDarkMode();

  // Artifact node types are still excluded from `initialNodesSanitised`
  // because the descriptors below are the source of truth for their
  // `data` (status, counts, errors, etc — those come from the DB row,
  // not the spec). But we DO lift their positions out of the spec
  // into `savedArtifactPositions` so a user-dragged layout survives
  // refresh. Same idea for edges: filter only stale artifact refs (ids
  // no longer canonical), preserving anything that points at a
  // currently-live artifact id — that's how the Split branch swap,
  // and any other user-edited artifact edge, persists.
  const ARTIFACT_NODE_TYPES = new Set([
    'transform_path', 'pipeline_join', 'pipeline_split',
  ]);

  // Compute the rows + pairs first so we can derive the canonical
  // artifact ids the descriptors will emit on this mount. The filter
  // below needs that set to distinguish "stale ref to a removed
  // artifact" (drop) from "live ref to a currently-rendered artifact"
  // (keep).
  const initialAllRows = (pipeline.transformPaths ?? []) as unknown as TransformPathRow[];
  const initialTransformPathRows = initialAllRows.filter((r) => !r.output_branch);
  const initialSplitPairRows: SplitPairRow[] = (() => {
    const byKey = new Map<string, { matched?: TransformPathRow; unmatched?: TransformPathRow }>();
    for (const row of initialAllRows) {
      if (!row.output_branch) continue;
      const key = `${pipeline.id}_${row.source_dataset_id}`;
      const slot = byKey.get(key) ?? {};
      slot[row.output_branch] = row;
      byKey.set(key, slot);
    }
    const out: SplitPairRow[] = [];
    for (const [key, slot] of byKey) {
      if (!slot.matched || !slot.unmatched) continue;
      const status =
        slot.matched.status === 'error'    || slot.unmatched.status === 'error'    ? 'error'
        : slot.matched.status === 'running' || slot.unmatched.status === 'running' ? 'running'
        : slot.matched.status === 'pending' || slot.unmatched.status === 'pending' ? 'pending'
        : 'success';
      out.push({
        key,
        pipelineId: pipeline.id,
        sourceDatasetId: slot.matched.source_dataset_id,
        name: slot.matched.name.replace(/ — matched$/, ''),
        status,
        columnCount: slot.matched.column_count,
        errorMessage: slot.matched.error_message ?? slot.unmatched.error_message ?? null,
        matched: slot.matched,
        unmatched: slot.unmatched,
      });
    }
    return out;
  })();

  const currentArtifactNodeIds = new Set<string>();
  for (const row of initialTransformPathRows) {
    currentArtifactNodeIds.add(transformPathArtifact.nodeId(row));
  }
  for (const pair of initialSplitPairRows) {
    currentArtifactNodeIds.add(splitArtifact.nodeId(pair));
  }

  // Persisted positions for artifact nodes, keyed by their canonical
  // id from spec.nodes. Empty on first ever load (no spec yet);
  // populated thereafter every time the user drags an artifact and
  // the auto-save fires.
  const savedArtifactPositions = new Map<string, { x: number; y: number }>();
  for (const n of initialSpec.nodes ?? []) {
    if (ARTIFACT_NODE_TYPES.has(n.type as string) && n.position) {
      savedArtifactPositions.set(n.id, n.position);
    }
  }

  const initialNodesSanitised = (initialSpec.nodes ?? []).filter(
    (n) => !ARTIFACT_NODE_TYPES.has(n.type as string),
  );

  const initialEdgesSanitised = (initialSpec.edges ?? [])
    .filter((e) => {
      // Refs to artifact-prefixed ids are kept ONLY when that id is
      // still canonical for one of the live artifacts on this mount.
      // Legacy/stale ids (e.g. an artifact whose row was deleted, or a
      // join id format that migrated) get dropped so they don't leave
      // dangling visuals.
      const refsArtifactPrefix = (id: string | undefined) =>
        !!id && (
          id.startsWith('transform_path_') ||
          id.startsWith('pipeline_join_') ||
          id.startsWith('pipeline_split_')
        );
      if (refsArtifactPrefix(e.source) && !currentArtifactNodeIds.has(e.source as string)) {
        return false;
      }
      if (refsArtifactPrefix(e.target) && !currentArtifactNodeIds.has(e.target as string)) {
        return false;
      }
      return true;
    })
    .map((e) => ({ ...e, type: 'pipelineEdge' }));

  // Shape key for de-dup against descriptor-emitted edges. Two edges
  // with the same (source, sourceHandle, target, targetHandle) are
  // semantically equivalent regardless of edge id — that's how a
  // user-created edge persisted in spec.edges wins over the
  // descriptor's auto-synthesised one for the same connection.
  const edgeShapeKey = (e: { source?: string | null; sourceHandle?: string | null; target?: string | null; targetHandle?: string | null }) =>
    `${e.source ?? ''}|${e.sourceHandle ?? ''}|${e.target ?? ''}|${e.targetHandle ?? ''}`;
  const persistedEdgeShapes = new Set<string>(
    initialEdgesSanitised.map((e) => edgeShapeKey(e)),
  );

  // Pre-hydrate artifact nodes/edges inline so they appear on first
  // paint (same UX as spec.nodes entries). Each ctx carries the
  // saved position (when persisted) so the descriptor can honour it
  // verbatim; and we skip any descriptor-emitted edge whose shape
  // already exists in the persisted set.
  const initialArtifactNodes: FlowNode[] = [];
  const initialArtifactEdges: FlowEdge[] = [];
  for (const row of initialTransformPathRows) {
    const nodeId = transformPathArtifact.nodeId(row);
    const ctx = {
      nodes: initialNodesSanitised,
      nodeId,
      savedPosition: savedArtifactPositions.get(nodeId),
    };
    initialArtifactNodes.push(transformPathArtifact.toNode(row, ctx));
    for (const edge of transformPathArtifact.toEdges(row, ctx)) {
      if (persistedEdgeShapes.has(edgeShapeKey(edge as any))) continue;
      initialArtifactEdges.push(edge);
    }
  }
  for (const pair of initialSplitPairRows) {
    const nodeId = splitArtifact.nodeId(pair);
    const ctx = {
      nodes: initialNodesSanitised,
      nodeId,
      savedPosition: savedArtifactPositions.get(nodeId),
    };
    initialArtifactNodes.push(splitArtifact.toNode(pair, ctx));
    for (const edge of splitArtifact.toEdges(pair, ctx)) {
      if (persistedEdgeShapes.has(edgeShapeKey(edge as any))) continue;
      initialArtifactEdges.push(edge);
    }
  }

  const [nodes, setNodes, onNodesChange] = useNodesState<any>(
    [...initialNodesSanitised, ...initialArtifactNodes],
  );
  const [edges, setEdges, onEdgesChange] = useEdgesState(
    [...initialEdgesSanitised, ...initialArtifactEdges],
  );

  const defaultEdgeOptions = useMemo(
    () => ({
      type: 'pipelineEdge',
      style: {
        strokeWidth: 1.25,
        stroke: darkMode ? 'rgba(255,255,255,0.32)' : 'rgba(15,23,42,0.28)',
      },
    }),
    [darkMode],
  );

  // Focus mode — when one or more nodes are selected, fade everything
  // that isn't either the selection itself or directly connected to
  // it. Mirrors the LineageGraph paradigm: selection becomes the
  // user's intent, and the surrounding context relaxes visually so
  // the eye can hold onto what matters. Nodes fade via CSS `:has()`;
  // edges need JS because CSS can't traverse "edge's source/target
  // matches a selected node" relationships.
  const focusedNodeIds = useMemo(() => {
    const set = new Set<string>();
    for (const n of nodes) if (n.selected) set.add(n.id);
    return set;
  }, [nodes]);

  // Stable handler for the edge "+" — kept in a ref so it can be injected
  // into the render-only edges (below) without the real handler (defined
  // far later, after the refs it needs) being in scope here, and WITHOUT
  // a function ever leaking into the persisted `edges`/spec.edges.
  const edgeInsertRef = useRef<(edgeId: string) => void>(() => {});
  const onEdgeInsert = useCallback((edgeId: string) => edgeInsertRef.current(edgeId), []);
  const edgesWithFocus = useMemo(() => {
    const focusing = focusedNodeIds.size > 0;
    // data.onInsert is injected at render time ONLY — never written into
    // `edges` state, which auto-saves into spec.edges (a function would
    // serialize to {} / be lost).
    return edges.map((e) => {
      const touchesSelection =
        focusedNodeIds.has(e.source as string) ||
        focusedNodeIds.has(e.target as string);
      const dimmed = focusing && !touchesSelection;
      return {
        ...e,
        // The "+" insert affordance is shown ONLY on edges connected to
        // the currently-selected artifact — not on every edge. With no
        // selection (`focusedNodeIds` empty) `touchesSelection` is false
        // everywhere, so no "+" renders at all.
        data: { ...(e.data ?? {}), onInsert: touchesSelection ? onEdgeInsert : undefined },
        style: dimmed ? { ...(e.style ?? {}), opacity: 0.55 } : e.style,
      };
    });
  }, [edges, focusedNodeIds, onEdgeInsert]);
  const connectionLineStyle = useMemo(
    () => ({
      strokeWidth: 1.25,
      stroke: darkMode ? 'rgba(255,255,255,0.45)' : 'rgba(15,23,42,0.4)',
    }),
    [darkMode],
  );

  // Search highlight — the rail's Search panel pushes the live set of
  // node ids matching its query (null when no query / no hit). Stored
  // here so the render-time `nodesWithSearch` mapping can mark hits and
  // dim misses. A pure presentation signal: never written into `nodes`
  // state, so it can't trip the spec auto-save or leak into spec.nodes.
  const [searchMatchIds, setSearchMatchIds] = useState<Set<string> | null>(null);
  const setSearchMatches = useCallback((ids: string[] | null) => {
    // An empty match set reads the same as "no search" — both leave the
    // canvas un-dimmed. Only a non-empty set engages the highlight mode.
    const next = ids && ids.length > 0 ? ids : null;
    setSearchMatchIds((prev) => {
      if (next === null) return prev === null ? prev : null;
      // The panel re-derives its match array on ANY canvas churn (node
      // select, drag, heal effects), not just keystrokes — so it pushes an
      // equal-but-fresh array often. De-dupe by membership and keep the
      // old Set reference so those republishes hit React's bail-out and
      // never re-render the canvas / remap nodes.
      if (prev && prev.size === next.length && next.every((id) => prev.has(id))) return prev;
      return new Set(next);
    });
  }, []);
  // Inject the match / miss className onto each node ONLY while a search
  // is live. Mirrors `edgesWithFocus`: the className rides into ReactFlow
  // at render time and never touches the persisted node objects. The
  // classes come from artifactCard.module.css — a match PAINTS the card
  // (amber header + border), a miss dims it. When no search is active we
  // return `nodes` by reference — zero overhead and no ReactFlow churn.
  const nodesWithSearch = useMemo(() => {
    if (!searchMatchIds) return nodes;
    return nodes.map((n) => ({
      ...n,
      className: [n.className, searchMatchIds.has(n.id) ? acStyles.searchMatch : acStyles.searchMiss]
        .filter(Boolean)
        .join(' '),
    }));
  }, [nodes, searchMatchIds]);
  const [rfInstance, setRfInstance] = useState<ReactFlowInstance | null>(null);
  const [zoom, setZoom] = useState(1);
  const [showAddData, setShowAddData] = useState(false);
  const [showAddDataToNode, setShowAddDataToNode] = useState(false);
  // Upload-files modal popped on top of the empty canvas for the Data
  // Connection "Subir datos estáticos" entry path.
  const [showUploadStatic, setShowUploadStatic] = useState(false);
  // "Enter data manually" full-screen table editor.
  const [showManualTable, setShowManualTable] = useState(false);
  // Non-null when the manual-table editor is open in EDIT mode (re-opened via
  // the artifact's Edit pill) — Apply then updates that node in place.
  const [editingManualNodeId, setEditingManualNodeId] = useState<string | null>(null);
  // One-shot: open it once when the canvas was reached via that hand-off. A
  // ref guard means later prop churn or a dismiss won't re-pop it.
  const autoUploadConsumedRef = useRef(false);
  useEffect(() => {
    if (autoOpenUpload && !autoUploadConsumedRef.current) {
      autoUploadConsumedRef.current = true;
      setShowUploadStatic(true);
    }
  }, [autoOpenUpload]);
  // Same one-shot hand-off for "Generar datos de prueba" — open the manual
  // table editor once on the freshly-created pipeline's first paint.
  const autoManualConsumedRef = useRef(false);
  useEffect(() => {
    if (autoOpenManualTable && !autoManualConsumedRef.current) {
      autoManualConsumedRef.current = true;
      setShowManualTable(true);
    }
  }, [autoOpenManualTable]);
  const [colorGroups, setColorGroups] = useState<ColorGroup[]>(initialSpec.colorGroups ?? []);
  const [activeColorGroupId, setActiveColorGroupId] = useState<string | null>(null);
  // Ids hidden via "Hide nodes" (a node's downstream). Source of truth
  // for the hidden set + the "Show N hidden nodes" pill; node.hidden is
  // the matching ReactFlow render flag, re-applied from this on mount.
  const [hiddenNodeIds, setHiddenNodeIds] = useState<string[]>(initialSpec.hiddenNodeIds ?? []);
  // Checkpointed node ids (transform/split/join/model). Drives the flag
  // badge via CheckpointContext; toggled from the artifact menu.
  const [checkpointNodeIds, setCheckpointNodeIds] = useState<string[]>(initialSpec.checkpointNodeIds ?? []);
  const checkpointSet = useMemo(() => new Set(checkpointNodeIds), [checkpointNodeIds]);
  // Per-node checkpoint strategy (the storage tier). Sparse map persisted
  // in spec; drives the flag badge tooltip + the modal's pre-selection.
  const [checkpointStrategies, setCheckpointStrategies] = useState<Record<string, CheckpointStrategy>>(initialSpec.checkpointStrategies ?? {});
  const checkpointStrategyMap = useMemo(
    () => new Map(Object.entries(checkpointStrategies)) as Map<string, CheckpointStrategy>,
    [checkpointStrategies],
  );
  const setCheckpointStrategy = useCallback((nodeId: string, strategy: CheckpointStrategy) => {
    setCheckpointStrategies((prev) => ({ ...prev, [nodeId]: strategy }));
  }, []);

  // nodeId → group color, derived from the legend groups' nodeIds. Drives
  // both the per-node paint (below) and the "Color nodes" menu's check.
  const nodeColorById = useMemo(() => {
    const m = new Map<string, string>();
    for (const g of colorGroups) for (const id of g.nodeIds) m.set(id, g.color);
    return m;
  }, [colorGroups]);

  // Layer the legend paint over `nodesWithSearch`: stamp `.coloredNode`
  // + the `--ac-paint` custom property onto painted nodes so the card
  // draws its colour ring (artifactCard.module.css). Returns the search
  // array by reference when nothing is painted — zero ReactFlow churn.
  const nodesDecorated = useMemo(() => {
    if (nodeColorById.size === 0) return nodesWithSearch;
    return nodesWithSearch.map((n) => {
      const paint = nodeColorById.get(n.id);
      if (!paint) return n;
      return {
        ...n,
        className: [n.className, acStyles.coloredNode].filter(Boolean).join(' '),
        style: { ...n.style, '--ac-paint': paint } as React.CSSProperties,
      };
    });
  }, [nodesWithSearch, nodeColorById]);

  // Paint the given node with a color group (or null to clear). The node
  // belongs to at most one group, so we drop it from every other group
  // first. Persists via the spec auto-save (colorGroups is a saved field).
  const paintNodeColor = useCallback((nodeId: string, groupId: string | null) => {
    setColorGroups((prev) => prev.map((g) => {
      const has = g.nodeIds.includes(nodeId);
      if (g.id === groupId) return has ? g : { ...g, nodeIds: [...g.nodeIds, nodeId] };
      return has ? { ...g, nodeIds: g.nodeIds.filter((id) => id !== nodeId) } : g;
    }));
  }, []);

  // Create a new legend group from the "Color nodes ▸ New color" picker and
  // paint the node with it (dropping it from any prior group first).
  const createColorForNode = useCallback((nodeId: string, name: string, color: string) => {
    setColorGroups((prev) => {
      const cleaned = prev.map((g) => g.nodeIds.includes(nodeId) ? { ...g, nodeIds: g.nodeIds.filter((id) => id !== nodeId) } : g);
      return [...cleaned, { id: `cg-${Date.now()}-${prev.length + 1}`, name, color, nodeIds: [nodeId] }];
    });
  }, []);

  // ── Color inheritance ──────────────────────────────────────────────
  // A node CREATED from a painted node inherits its colour group; nodes
  // that already existed downstream when their parent was painted are NOT
  // swept (the paint stays on the single clicked node). We track which ids
  // we've seen: any id appearing AFTER the first commit is a fresh
  // creation and adopts the group of its upstream (incoming-edge) parent,
  // if painted. A pending map tolerates the node landing one commit before
  // its edge (the spawn handlers batch them, but the sync layer may not).
  const seenNodeIdsRef = useRef<Set<string> | null>(null);
  const pendingInheritRef = useRef<Map<string, number>>(new Map());
  useEffect(() => {
    // First commit: seed the baseline so pre-existing nodes (spec +
    // artifact rows, all present synchronously) are never back-filled.
    if (seenNodeIdsRef.current === null) {
      seenNodeIdsRef.current = new Set(nodes.map((n) => n.id));
      return;
    }
    const seen = seenNodeIdsRef.current;
    for (const n of nodes) {
      if (seen.has(n.id)) continue;
      seen.add(n.id);
      // Roots have no upstream to inherit from.
      if (n.type !== 'dataset' && n.type !== 'source') pendingInheritRef.current.set(n.id, 0);
    }
    if (pendingInheritRef.current.size === 0) return;

    const groupOf = new Map<string, string>();
    for (const g of colorGroups) for (const id of g.nodeIds) groupOf.set(id, g.id);
    const liveIds = new Set(nodes.map((n) => n.id));

    const inherit: Array<{ nodeId: string; groupId: string }> = [];
    for (const [nodeId, waited] of Array.from(pendingInheritRef.current.entries())) {
      if (!liveIds.has(nodeId) || groupOf.has(nodeId)) { pendingInheritRef.current.delete(nodeId); continue; }
      const incoming = edges.filter((e) => e.target === nodeId);
      if (incoming.length > 0) {
        const parentGroupId = incoming.map((e) => groupOf.get(e.source)).find(Boolean);
        if (parentGroupId) inherit.push({ nodeId, groupId: parentGroupId });
        pendingInheritRef.current.delete(nodeId); // lineage established — resolve either way
      } else if (waited >= 2) {
        pendingInheritRef.current.delete(nodeId); // no edge ever arrived — give up
      } else {
        pendingInheritRef.current.set(nodeId, waited + 1);
      }
    }
    if (inherit.length === 0) return;

    setColorGroups((prev) => prev.map((g) => {
      const add = inherit.filter((i) => i.groupId === g.id).map((i) => i.nodeId).filter((id) => !g.nodeIds.includes(id));
      return add.length ? { ...g, nodeIds: [...g.nodeIds, ...add] } : g;
    }));
  }, [nodes, edges, colorGroups]);
  const [contextMenu, setContextMenu] = useState<{
    nodeId: string;
    kind: string;
    position: { x: number; y: number };
  } | null>(null);
  // Artifact "Rename" modal target — current name pre-filled from the node.
  const [renameTarget, setRenameTarget] = useState<{ nodeId: string; name: string } | null>(null);
  // Dataset ▸ Read mode ▸ Example help modal.
  const [readModeExampleOpen, setReadModeExampleOpen] = useState(false);
  // Node whose Checkpoint ▸ Configure strategy modal is open (UI-only).
  const [checkpointStrategyNodeId, setCheckpointStrategyNodeId] = useState<string | null>(null);
  const [bottomExpanded, setBottomExpanded] = useState(true);
  const [bottomTab, setBottomTab] = useState<ActiveBottomTab>({ kind: 'selection' });

  // Hover island — single canvas-wide open state (at most one island
  // visible at a time). Click on a node opens its island; click on
  // any other canvas-shell element (background, ActionBar, another
  // node) closes it. Clicks outside the canvas shell (top bar, bottom
  // panel, modals) intentionally don't close — the user may be
  // navigating other surfaces while keeping the island in view.
  const [hoverIslandOpenId, setHoverIslandOpenId] = useState<string | null>(null);
  useEffect(() => {
    if (!hoverIslandOpenId) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (!target) return;
      // Inside an open island → keep open (button clicks inside the
      // island reach this handler too, but they should keep the
      // island visible so the user can still hop modes / chain).
      if (target.closest('[data-hover-island]')) return;
      // Outside the canvas shell → ignore. Top bar, bottom panel,
      // modals all live above/below the viewport in DOM and shouldn't
      // count as "clicking away" for the purposes of dismiss.
      if (!target.closest('[data-canvas-shell]')) return;
      setHoverIslandOpenId(null);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [hoverIslandOpenId]);
  const hoverIslandValue = useMemo<HoverIslandState>(
    () => ({ openId: hoverIslandOpenId, setOpenId: setHoverIslandOpenId }),
    [hoverIslandOpenId],
  );
  // Computation mode propagated through the DAG: leaf datasets carry
  // their requested read mode, every downstream artifact inherits it
  // (incremental only when ALL its inputs are incremental). Derived from
  // the live graph, exposed to nodes via context — never persisted.
  //
  // Memoised on a SIGNATURE of only the propagation-relevant shape (node
  // id/type/mode + edges), not the whole nodes array — so selection /
  // drag / position changes don't churn the context Map and re-render
  // every node each frame. The Map ref only changes when a mode or the
  // topology actually changes.
  const readModeSig = useMemo(
    () =>
      nodes.map((n) => `${n.id} ${n.type ?? ''} ${(n.data as { defaultReadMode?: string } | undefined)?.defaultReadMode ?? ''}`).join('')
      + ''
      + edges.map((e) => `${e.source} ${e.target}`).join(''),
    [nodes, edges],
  );
  const propagatedReadModes = useMemo(
    () => propagateReadModes(nodes, edges),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [readModeSig],
  );
  // Mirror into a ref so imperative callbacks (commitTransformPath, the
  // deploy trigger) can read the current propagated mode without taking
  // the map as a dependency.
  const propagatedReadModesRef = useRef(propagatedReadModes);
  propagatedReadModesRef.current = propagatedReadModes;
  const [pinnedTabs, setPinnedTabs] = useState<PinnedTab[]>([]);

  // Persistence — pinned tabs + active tab survive page refresh per
  // pipeline. localStorage (not DB) since this is per-device UI state;
  // moving to a `pipeline_ui_state` table later is a strict superset
  // of this shape. Key is namespaced by pipeline so switching pipelines
  // doesn't leak pins across them. `hydratedKey` gates the persist
  // effect — without it, the persist would race the hydrate setters
  // and overwrite restored state with the initial empty defaults.
  const bottomPanelStorageKey = `pipeline:${pipeline.id}:bottomPanel`;
  const [bottomPanelHydratedKey, setBottomPanelHydratedKey] = useState<string | null>(null);

  useEffect(() => {
    try {
      const raw = typeof window !== 'undefined' ? window.localStorage.getItem(bottomPanelStorageKey) : null;
      if (raw) {
        const parsed = JSON.parse(raw);
        setPinnedTabs(Array.isArray(parsed?.pinnedTabs) ? parsed.pinnedTabs : []);
        setBottomTab(
          parsed?.activeTab && typeof parsed.activeTab === 'object' && 'kind' in parsed.activeTab
            ? (parsed.activeTab as ActiveBottomTab)
            : { kind: 'selection' },
        );
      } else {
        setPinnedTabs([]);
        setBottomTab({ kind: 'selection' });
      }
    } catch {
      setPinnedTabs([]);
      setBottomTab({ kind: 'selection' });
    }
    setBottomPanelHydratedKey(bottomPanelStorageKey);
  }, [bottomPanelStorageKey]);

  useEffect(() => {
    if (bottomPanelHydratedKey !== bottomPanelStorageKey) return;
    try {
      if (typeof window === 'undefined') return;
      window.localStorage.setItem(
        bottomPanelStorageKey,
        JSON.stringify({ pinnedTabs, activeTab: bottomTab }),
      );
    } catch {}
  }, [bottomPanelHydratedKey, bottomPanelStorageKey, pinnedTabs, bottomTab]);
  const [bottomPanelHeight, setBottomPanelHeight] = useState(260);
  const [bottomResizing, setBottomResizing] = useState(false);
  const [transformDatasetId, setTransformDatasetId] = useState<string | null>(null);
  // Phase D — id of the transform_path the editor is currently bound
  // to. `null` means "first Apply on a fresh editor session" (the API
  // will create the TP atomically on Apply); a non-null id means the
  // user opened an existing TP via the canvas node click and Apply
  // re-runs in-place against that TP.
  const [editingTransformPathId, setEditingTransformPathId] = useState<string | null>(null);
  // Local in-memory widgets being edited in the current session.
  // Widgets are persisted on Apply into `transform_paths.widget_snapshot`
  // (BD = source of truth). The canvas spec only stores graph topology
  // (nodes/edges) — no parallel widget cache. Re-opening an existing
  // transform_path goes through `openTransformPath`, which fetches the
  // row and reads `widget_snapshot` directly.
  const [editingWidgets, setEditingWidgets] = useState<WidgetState[]>([]);
  // Insert-transform-on-edge: when the user clicks the "+" on edge A->B,
  // we open a fresh transform on A's output and remember B so that a
  // successful Apply re-points B onto the new transform (A->T->B).
  const [pendingInsert, setPendingInsert] = useState<{
    edgeId: string;
    aNodeId: string;
    aDatasetId: string;
    bNodeId: string;
    bKind: string;
    bTargetHandle: string | null;
  } | null>(null);
  const pendingInsertRef = useRef(pendingInsert);
  useEffect(() => { pendingInsertRef.current = pendingInsert; }, [pendingInsert]);
  // Confirmation modal shown when the user attempts to close the
  // editor while at least one widget is still unapplied. The modal
  // owns no decisions — it just routes the user's choice back into
  // the canvas's close machinery.
  const [exitConfirmOpen, setExitConfirmOpen] = useState(false);
  const [splitDatasetId, setSplitDatasetId] = useState<string | null>(null);
  // Right rail — which side-panel is open. Toggling the same rail
  // button closes it; opening a different one swaps the panel.
  const [activeRailPanel, setActiveRailPanel] = useState<string | null>(null);
  const toggleRailPanel = (id: string) =>
    setActiveRailPanel((prev) => {
      const next = prev === id ? null : id;
      // Closing the panel drops any detail selection so re-opening
      // lands on the list view, not on a stale card.
      if (next === null) setSelectedOutputId(null);
      // Leaving Search clears the canvas highlight NOW instead of waiting
      // for the panel's unmount cleanup — on the close path that cleanup is
      // gated behind the rail's 280ms exit animation, which would leave the
      // graph dimmed with no panel to explain it.
      if (prev === 'search' && next !== 'search') setSearchMatchIds(null);
      return next;
    });
  const activePanelDef = activeRailPanel
    ? RIGHT_RAIL_PANELS.find((p) => p.id === activeRailPanel) ?? null
    : null;
  // Selected output for the Outputs panel detail view. Lives here
  // (not in the panel) so the Edit pill on the canvas can navigate
  // straight to a specific card without coupling to the panel mount.
  const [selectedOutputId, setSelectedOutputId] = useState<string | null>(null);

  // Detail-view → canvas-spec patch path. Mutating an output node's
  // data here flows through the canvas's debounced auto-save so the
  // user's edits (type overrides, excluded columns, eventual rename)
  // persist with the rest of the pipeline spec — no separate
  // endpoint, no parallel state in the panel.
  //
  // Auto-reset of `normalizedAt`: any patch that touches one of the
  // user-driven override fields invalidates the previous "I've
  // normalised this stack" assertion. The caller can override the
  // auto-reset by including `normalizedAt` explicitly in the patch —
  // that's exactly how the "Use upstream schema" button stamps the
  // current time without unsetting itself in the same tick.
  const updateOutputData = useCallback((outputId: string, patch: OutputDataPatch) => {
    const touchesOverrides =
      'typeOverrides' in patch || 'excludedColumns' in patch || 'addedColumns' in patch;
    const shouldResetNormalised = touchesOverrides && !('normalizedAt' in patch);
    setNodes((prev) => prev.map((n) => {
      if (n.type !== 'pipeline_output') return n;
      const d = n.data as PipelineOutputNodeData;
      if (d.outputId !== outputId) return n;
      const nextData = { ...d, ...patch };
      if (shouldResetNormalised) nextData.normalizedAt = null;
      return { ...n, data: nextData };
    }));
  }, [setNodes]);

  // Canvas-wide upstream-schema cache. Detail views, the node's
  // red-border check, and the bottom-panel error collector all read
  // from here so a column override only triggers ONE fetch per
  // unique sourceDatasetId regardless of how many surfaces are open.
  const [upstreamSchemas, setUpstreamSchemas] = useState<Map<string, SchemaColumn[]>>(
    () => new Map(),
  );
  // Canvas-wide model-signature cache, keyed `${modelId}::${alias}`.
  // Feeds the LIVE model-input validation below (the same verdict the
  // deploy uses) so a connected model loads its error state without an
  // explicit Apply — parity with how transform/split errors surface.
  const [modelSignatures, setModelSignatures] = useState<Map<string, ModelSignatureInput[]>>(
    () => new Map(),
  );
  // Canvas-wide model OUTPUT-columns cache, keyed `${modelId}::${alias}`.
  // The predicted columns (planModelOutputColumns over the model's task +
  // signature outputs) — design-time-computable, no run needed. Combined
  // with the upstream features they seed the model's producedDatasetId
  // schema below, so a downstream artifact reads the model's output the
  // moment it's wired, before any deploy.
  const [modelOutputCols, setModelOutputCols] = useState<Map<string, ModelOutputColumn[]>>(
    () => new Map(),
  );
  // Object-type output builder — open when the user spawns a new
  // object_type output OR re-opens an existing one from the canvas.
  // Holds the output node id so the view can read the upstream
  // dataset + persisted state from it.
  const [objectTypeBuilder, setObjectTypeBuilder] = useState<{
    outputNodeId: string;
    sourceDatasetId: string;
    initialName: string;
  } | null>(null);

  // Model-inputs editor (PipelineModelInputsView). Set by the model
  // node's Edit pill via the `openModelInputs` action; carries the
  // node id + everything the overlay needs to resolve the model
  // signature and the upstream input dataset.
  const [modelInputsView, setModelInputsView] = useState<{
    modelNodeId: string;
    modelId: string;
    modelName: string;
    alias: string | null;
    inputDatasetId: string | null;
    initialMappings: Record<string, ConditionValue>;
  } | null>(null);
  // Join uses a Left/Right two-slot prompt — Left is the dataset/
  // artifact that was selected when Join was clicked, Right is the
  // next-clicked node on the graph. Start enables once Right is filled.
  const [joinMode, setJoinMode] = useState<{ left: JoinDatasetEntry } | null>(null);
  // When the user picks a Split as the Right input, this branch state
  // disambiguates True (matched) vs False (unmatched). Defaults to
  // matched on first selection and can be flipped via the inline ▾
  // toggle in the prompt. Reset whenever joinMode itself resets so a
  // fresh join always starts at the canonical branch.
  const [joinSplitBranch, setJoinSplitBranch] = useState<'matched' | 'unmatched'>('matched');
  useEffect(() => {
    if (!joinMode) setJoinSplitBranch('matched');
  }, [joinMode]);

  // Trained-model import — the "Select a model to use" top prompt, the
  // model twin of joinMode. `modelSelect` holds the launching artifact's
  // output dataset so Start can wire the dropped model node back to it.
  // `trainedModelsOpen` toggles the larger "Trained models" modal opened
  // by the prompt's "Import a model" link.
  const [modelSelect, setModelSelect] = useState<{ anchorDatasetId: string } | null>(null);
  const [modelSelectChoice, setModelSelectChoice] = useState<string | null>(null);
  // Imported set — starts EMPTY and grows ONLY via the Trained models
  // modal's "Import model" (which browses Project & Files for model-kind
  // items). The prompt dropdown + the modal list both read this set; we
  // never auto-load the workspace registry.
  const [importableModels, setImportableModels] = useState<ImportableModel[]>(initialSpec.importedModels ?? []);
  // Rail File-tree panel's folder/grouping overlay. Lives here (not in the
  // panel) so it folds into the same debounced spec auto-save as nodes/
  // edges — folder creates + drag-drops persist across reloads.
  const [fileTree, setFileTree] = useState<PipelineFileTree>(initialSpec.fileTree ?? EMPTY_FILE_TREE);
  // Prune folder assignments whose node was deleted from the canvas so the
  // persisted overlay can't accumulate orphans. Returns the SAME object
  // when nothing's stale (React bails out — no re-render, no save), so this
  // is a cheap no-op on the common select/drag churn and only fires a save
  // when an orphan is actually removed.
  useEffect(() => {
    const liveIds = new Set(nodes.map((n) => n.id));
    setFileTree((prev) => {
      const keys = Object.keys(prev.assignments);
      if (keys.length === 0 || keys.every((nid) => liveIds.has(nid))) return prev;
      const assignments: Record<string, string> = {};
      for (const [nid, fid] of Object.entries(prev.assignments)) {
        if (liveIds.has(nid)) assignments[nid] = fid;
      }
      return { ...prev, assignments };
    });
  }, [nodes]);
  const [trainedModelsOpen, setTrainedModelsOpen] = useState(false);
  // "Explain" (AIP) menu — floats below the toolbar; target is the live
  // canvas selection (rotates as the user clicks artifacts while open).
  const [explainOpen, setExplainOpen] = useState(false);

  useEffect(() => { if (!modelSelect) setModelSelectChoice(null); }, [modelSelect]);

  const addImportedModel = useCallback((m: ImportableModel) => {
    setImportableModels((prev) => (prev.some((x) => x.modelId === m.modelId) ? prev : [...prev, m]));
  }, []);
  // Once Start fires, we transition into the full Join builder, seeded
  // with the Left/Right pair the user picked in the prompt.
  const [joinView, setJoinView] = useState<{
    left: JoinDatasetEntry;
    right: JoinDatasetEntry;
    /** When set, the view re-hydrates from this transform_path
     *  instead of treating itself as a brand-new join. Apply reuses
     *  the id so the same row updates in place. */
    existingTransformPathId?: string;
  } | null>(null);

  // Resolve to a dataset id only when the user has exactly one dataset
  // node selected. Anything else (no selection, multi-select, or a source
  // / non-dataset node) leaves the bottom panel in its empty state.
  const selectedDatasetPreview = useMemo<DatasetPreview | null>(() => {
    const sel = nodes.filter((n) => n.selected);
    if (sel.length !== 1) return null;
    // dataset + output both preview as a full-width dataset (rows + columns).
    return previewDatasetForNode(sel[0]);
  }, [nodes]);

  // When a Split artifact node is selected, the bottom panel switches
  // from the dataset preview to the Split selection-preview: a small
  // sidebar with the Split chip + an Output dropdown (True / False) and
  // a preview table of the chosen branch's output dataset. Same single-
  // selection rule as `selectedDatasetPreview` so multi-select doesn't
  // fight either surface.
  const selectedSplitData = useMemo<PipelineSplitNodeData | null>(() => {
    const sel = nodes.filter((n) => n.selected);
    if (sel.length !== 1) return null;
    const node = sel[0];
    if (node.type !== 'pipeline_split') return null;
    return (node.data as PipelineSplitNodeData | undefined) ?? null;
  }, [nodes]);

  // Unified memo for single-output operator artifacts (transform_path
  // AND pipeline_join). Both adapt to the same OperatorPreviewData
  // shape and render through `BottomPanelOperatorView` — they share
  // the downstream contract (one output dataset, same preview UX)
  // and only diverge in the chip icon, handled inside the view.
  const selectedOperatorData = useMemo<OperatorPreviewData | null>(() => {
    const sel = nodes.filter((n) => n.selected);
    if (sel.length !== 1) return null;
    return buildOperatorData(sel[0]);
  }, [nodes]);

  // Selected media_set artifact → the bottom panel renders its Selection
  // preview (tabular ↔ media switcher). Same single-selection gate as the
  // others so the surfaces never fight.
  const selectedMediaSetData = useMemo<{ id: string; data: PipelineMediaSetNodeData } | null>(() => {
    const sel = nodes.filter((n) => n.selected);
    if (sel.length !== 1) return null;
    const node = sel[0];
    if (node.type !== 'media_set') return null;
    return { id: node.id, data: node.data as PipelineMediaSetNodeData };
  }, [nodes]);

  // Nodes whose preview is UNAVAILABLE (Foundry parity): a trained model
  // and everything DOWNSTREAM of it. Once data flows through a model its
  // values exist only after a deploy-time inference run, so the canvas
  // can't preview them — we surface a clear "unavailable" panel instead of
  // a stale/empty table. Forward-reachability from every model node over
  // the canvas edges; the model nodes themselves are included.
  const modelTaintedNodeIds = useMemo<Set<string>>(() => {
    const modelIds = nodes.filter((n) => n.type === 'model').map((n) => n.id);
    const tainted = new Set<string>(modelIds);
    if (modelIds.length === 0) return tainted;
    const adj = new Map<string, string[]>();
    for (const e of edges) {
      const arr = adj.get(e.source); if (arr) arr.push(e.target); else adj.set(e.source, [e.target]);
    }
    const queue = [...modelIds];
    while (queue.length) {
      const cur = queue.shift()!;
      for (const next of adj.get(cur) ?? []) {
        if (!tainted.has(next)) { tainted.add(next); queue.push(next); }
      }
    }
    return tainted;
  }, [nodes, edges]);

  // Whether the single current selection's preview is unavailable.
  const selectionPreviewUnavailable = useMemo<boolean>(() => {
    const sel = nodes.filter((n) => n.selected);
    return sel.length === 1 && modelTaintedNodeIds.has(sel[0].id);
  }, [nodes, modelTaintedNodeIds]);

  // Aggregated error list — one entry per artifact node whose status
  // is 'error'. Drives the "Pipeline errors" tab (visibility + body).
  // Uses the single summary `errorMessage` on the node data; deeper
  // per-widget reports live in `pipeline_run_problems` and can be
  // pulled in later via /api/pipelines/<id>/problems.
  // Bulk-fetch every upstream schema in ONE round-trip. The
  // dedicated `/output-schemas` endpoint resolves all output nodes'
  // sourceDatasetIds server-side and returns them as a map, so the
  // bottom-panel error collector + node red-border + detail views
  // all have data the moment the canvas mounts. Re-runs whenever a
  // new output's sourceDatasetId appears (drag, rewire) — already-
  // cached ids are skipped via the ref so we never re-fetch.
  const upstreamSchemasRef = useRef(upstreamSchemas);
  useEffect(() => { upstreamSchemasRef.current = upstreamSchemas; }, [upstreamSchemas]);
  useEffect(() => {
    // Collect the sourceDatasetIds we'd still need to fetch — and
    // build the request body off them. Sending the ids explicitly
    // (instead of letting the server read pipelines.spec) closes a
    // race where a freshly-dragged output isn't in the persisted
    // spec yet (auto-save runs 400ms debounced) → server-side spec
    // read would silently miss it and the cache would stay empty
    // until the next debounce tick.
    // A model's own producedDatasetId is seeded locally (its output schema
    // is design-time-computable) — never fetched, since no datasets row
    // exists for it until deploy. Skip those ids so a downstream output
    // sourcing a model doesn't 404 the schema endpoint.
    // Ids whose schema is seeded LOCALLY (no datasets row until deploy):
    // a model's predictions output and a media set's produced output. Skip
    // them from the server fetch so a downstream artifact sourcing one
    // doesn't 404 the schema endpoint.
    const localSeededIds = new Set(
      nodes
        .filter((n) => n.type === 'model' || n.type === 'media_set')
        .map((n) => (n.data as { producedDatasetId?: string } | undefined)?.producedDatasetId)
        .filter((id): id is string => !!id),
    );
    const need: string[] = [];
    const seen = new Set<string>();
    for (const n of nodes) {
      let sid: string | null = null;
      if (n.type === 'pipeline_output') {
        sid = (n.data as PipelineOutputNodeData | undefined)?.sourceDatasetId ?? null;
      } else if (n.type === 'model') {
        // Model nodes resolve their upstream output dataset by walking the
        // input edge — the same resolver openModelInputs uses — so the
        // model editor's column picker is fed by this canvas-wide cache
        // like every other artifact, not a bespoke fetch.
        sid = resolveModelUpstreamDatasetId(n.id, nodes, edges);
      }
      if (!sid || seen.has(sid) || localSeededIds.has(sid)) continue;
      seen.add(sid);
      if (!upstreamSchemasRef.current.has(sid)) need.push(sid);
    }
    if (need.length === 0) return;

    let cancelled = false;
    (async () => {
      try {
        const r = await fetch(
          `/api/pipelines/${pipeline.id}/output-schemas`,
          {
            method: 'POST',
            cache: 'no-store',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sourceDatasetIds: need }),
          },
        );
        if (!r.ok) return;
        const j = (await r.json()) as { schemas?: Record<string, SchemaColumn[]> };
        if (cancelled || !j?.schemas) return;
        setUpstreamSchemas((prev) => {
          const next = new Map(prev);
          for (const [sid, schema] of Object.entries(j.schemas!)) {
            next.set(sid, schema);
          }
          return next;
        });
      } catch {
        // Best-effort — schema-aware errors stay hidden until next
        // re-fetch tick, but added/dropped detection still works.
      }
    })();
    return () => { cancelled = true; };
  }, [nodes, edges, pipeline.id]);

  // ── Model signature prefetch ──────────────────────────────────────
  // Fetch each connected model's input signature into the cache (same
  // GET the editor uses). Keyed by (modelId, alias) so an alias repoint
  // re-resolves. The live validation below reads from here.
  const modelSignaturesRef = useRef(modelSignatures);
  useEffect(() => { modelSignaturesRef.current = modelSignatures; }, [modelSignatures]);
  useEffect(() => {
    const need: Array<{ key: string; modelId: string; alias: string | null }> = [];
    const seen = new Set<string>();
    for (const n of nodes) {
      if (n.type !== 'model') continue;
      const md = n.data as PipelineModelNodeData | undefined;
      if (!md?.modelId) continue;
      const key = `${md.modelId}::${md.alias ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (!modelSignaturesRef.current.has(key)) need.push({ key, modelId: md.modelId, alias: md.alias ?? null });
    }
    if (need.length === 0) return;
    let cancelled = false;
    (async () => {
      for (const { key, modelId, alias } of need) {
        try {
          const r = await fetch(`/api/ml/models/${encodeURIComponent(modelId)}`, { cache: 'no-store' });
          if (!r.ok) continue;
          const j = await r.json();
          const versions: any[] = Array.isArray(j?.versions) ? j.versions : [];
          const aliases: any[] = Array.isArray(j?.aliases) ? j.aliases : [];
          let version: any = null;
          if (alias) { const a = aliases.find((x) => x.alias === alias); if (a) version = versions.find((v) => v.id === a.versionId) ?? null; }
          if (!version) version = versions[0] ?? null;
          const vInputs = Array.isArray(version?.signature?.inputs) ? version.signature.inputs : [];
          const runInputs = Array.isArray(j?.latestRunInputs) ? j.latestRunInputs : [];
          const inputs = (vInputs.length > 0 ? vInputs : runInputs) as ModelSignatureInput[];
          // Output columns — task (from the version's algorithm) + declared
          // signature outputs. The SAME planModelOutputColumns the deploy
          // materialiser uses, so the design-time schema matches deploy.
          const vOutputs = Array.isArray(version?.signature?.outputs) ? version.signature.outputs : [];
          const algo = typeof version?.algorithm === 'string' ? version.algorithm : null;
          const task = algo && isSupportedAlgorithm(algo) ? deriveTaskFromAlgorithm(algo) : '';
          const outputCols = planModelOutputColumns(task, vOutputs);
          if (cancelled) return;
          setModelSignatures((prev) => { const next = new Map(prev); next.set(key, inputs); return next; });
          setModelOutputCols((prev) => { const next = new Map(prev); next.set(key, outputCols); return next; });
        } catch { /* best-effort — validation stays as-is until next tick */ }
      }
    })();
    return () => { cancelled = true; };
  }, [nodes]);

  // ── Heal legacy model nodes (no producedDatasetId) ────────────────
  // Models authored before id-at-spawn (or only ever spawned without a
  // deploy) carry no producedDatasetId, so a downstream output wired to
  // them got sourceDatasetId '' — its columns never resolve ("Loading
  // columns…"). Mint a stable id for each such model and re-point any
  // connected pipeline_output onto it; the auto-save persists the heal and
  // the seed effect below then publishes the output schema.
  useEffect(() => {
    const producedByModel = new Map<string, string>();
    let mint = false;
    for (const n of nodes) {
      if (n.type !== 'model') continue;
      const md = n.data as PipelineModelNodeData | undefined;
      if (!md) continue;
      if (md.producedDatasetId) producedByModel.set(n.id, md.producedDatasetId);
      else { producedByModel.set(n.id, crypto.randomUUID()); mint = true; }
    }
    const repoint = new Map<string, string>();
    for (const e of edges) {
      const pid = producedByModel.get(e.source);
      if (!pid) continue;
      const target = nodes.find((n) => n.id === e.target);
      if (target?.type !== 'pipeline_output') continue;
      const od = target.data as PipelineOutputNodeData | undefined;
      if (od && od.sourceDatasetId !== pid) repoint.set(target.id, pid);
    }
    if (!mint && repoint.size === 0) return;
    setNodes((prev) => prev.map((n) => {
      if (n.type === 'model') {
        const md = n.data as PipelineModelNodeData;
        if (!md.producedDatasetId && producedByModel.has(n.id)) {
          return { ...n, data: { ...md, producedDatasetId: producedByModel.get(n.id)! } };
        }
      } else if (n.type === 'pipeline_output' && repoint.has(n.id)) {
        return { ...n, data: { ...(n.data as PipelineOutputNodeData), sourceDatasetId: repoint.get(n.id)! } };
      }
      return n;
    }));
  }, [nodes, edges]);

  // ── Seed each model's OUTPUT schema into the upstream cache ────────
  // A model's predictions dataset isn't materialised until deploy, but its
  // columns are known now from the model's contract (predicted columns +
  // correlation key — NOT the upstream features; a model's output is its
  // result, not its input). Seed them under producedDatasetId — the SAME id
  // a downstream artifact wires to — so a transform/split/join/output
  // chained off the model reads its columns at design-time. A model with no
  // declared output seeds [] → the downstream output is honestly empty.
  // buildModelOutputSchema is shared with the deploy materialiser, so what
  // the picker shows is what deploy writes.
  useEffect(() => {
    setUpstreamSchemas((prev) => {
      let next: Map<string, SchemaColumn[]> | null = null;
      for (const n of nodes) {
        if (n.type !== 'model') continue;
        const md = n.data as PipelineModelNodeData | undefined;
        const producedId = md?.producedDatasetId;
        if (!producedId || !md?.modelId) continue;
        const cols = modelOutputCols.get(`${md.modelId}::${md.alias ?? ''}`);
        if (!cols) continue;
        const schema = buildModelOutputSchema(cols) as SchemaColumn[];
        const existing = prev.get(producedId);
        if (existing && JSON.stringify(existing) === JSON.stringify(schema)) continue;
        if (!next) next = new Map(prev);
        next.set(producedId, schema);
      }
      return next ?? prev;
    });
  }, [nodes, modelOutputCols]);

  // ── Seed each media set's fixed OUTPUT schema into the upstream cache ──
  // A media set produces a fixed 4-column dataset (media_reference /
  // media_item_rid / timestamp / path). Seed it under producedDatasetId — the
  // id downstream artifacts wire to — so a transform/split/join chained off a
  // media set reads its columns at design-time, exactly like the model seed
  // above. The same SSOT (MEDIA_SET_SCHEMA) feeds the media-set-output row.
  useEffect(() => {
    setUpstreamSchemas((prev) => {
      let next: Map<string, SchemaColumn[]> | null = null;
      for (const n of nodes) {
        if (n.type !== 'media_set') continue;
        const d = n.data as PipelineMediaSetNodeData | undefined;
        const producedId = d?.producedDatasetId;
        if (!producedId) continue;
        // Media set → fixed 4-col schema; unstructured → the file's parsed
        // columns (or empty = "No schema").
        const schema = (d?.kind === 'unstructured' || d?.kind === 'manual'
          ? (d.schema ?? [])
          : MEDIA_SET_SCHEMA) as SchemaColumn[];
        const existing = prev.get(producedId);
        if (existing && JSON.stringify(existing) === JSON.stringify(schema)) continue;
        if (!next) next = new Map(prev);
        next.set(producedId, schema);
      }
      return next ?? prev;
    });
  }, [nodes]);

  // ── Live model-input validation → node.data.inputIssues ───────────
  // Compute each connected model node's issues from its signature +
  // upstream columns + mappings (compileModelInputProjection — the SAME
  // verdict the deploy materialiser uses) and sync onto the node so the
  // error ring + Pipeline errors load without an explicit Apply. Guarded
  // by a deep compare so it converges in one extra render (no loop).
  useEffect(() => {
    const updates = new Map<string, ModelInputIssue[]>();
    for (const n of nodes) {
      if (n.type !== 'model') continue;
      const md = n.data as PipelineModelNodeData | undefined;
      if (!md?.modelId) continue;
      const hasInput = edges.some((e) => e.target === n.id);
      if (!hasInput) {
        // Disconnected → the missing-input error is surfaced live by the
        // node + panel separately; just clear any stale mapping issues.
        if ((md.inputIssues?.length ?? 0) > 0) updates.set(n.id, []);
        continue;
      }
      const sig = modelSignatures.get(`${md.modelId}::${md.alias ?? ''}`);
      if (!sig) continue; // signature not loaded yet — keep prior issues
      const inputDatasetId = resolveModelUpstreamDatasetId(n.id, nodes, edges);
      const columns = inputDatasetId ? (upstreamSchemas.get(inputDatasetId) ?? []) : [];
      const { problems } = compileModelInputProjection(md.inputMappings ?? {}, sig, columns);
      const issues: ModelInputIssue[] = problems.map((p) => ({
        severity: 'error',
        message: p.inputName && p.code !== 'MISSING_REQUIRED' ? `${p.inputName}: ${p.message}` : p.message,
      }));
      // No declared output (loaded + empty) → nothing flows downstream.
      // Surface it on the node + Pipeline errors so the user fixes the model
      // (publish/deploy it or declare its outputs) instead of staring at a
      // silently empty output dataset. `undefined` = not loaded yet → skip.
      const outCols = modelOutputCols.get(`${md.modelId}::${md.alias ?? ''}`);
      if (outCols && outCols.length === 0) {
        issues.push({
          severity: 'error',
          message: 'This model declares no output — publish/deploy it or declare its outputs in the model signature.',
        });
      }
      if (JSON.stringify(md.inputIssues ?? []) !== JSON.stringify(issues)) updates.set(n.id, issues);
    }
    if (updates.size === 0) return;
    setNodes((prev) => prev.map((n) =>
      updates.has(n.id)
        ? { ...n, data: { ...(n.data as PipelineModelNodeData), inputIssues: updates.get(n.id)! } }
        : n,
    ));
  }, [nodes, edges, upstreamSchemas, modelSignatures, modelOutputCols]);

  const pipelineErrors = useMemo<PipelineErrorEntry[]>(() => {
    const out: PipelineErrorEntry[] = [];
    for (const n of nodes) {
      const d = n.data as any;
      if (!d) continue;

      // Decide whether this artifact has anything worth surfacing in
      // the Pipeline errors view. The decision uses purely sync data
      // (status + snapshot structure) so the tab strip can gate on
      // the memo without async fetches. The view does the deep,
      // schema-aware diagnosis when active.
      let isCandidate = d.status === 'error';
      let kind: PipelineErrorEntry['kind'] | null = null;
      let widgetSnapshot: PipelineErrorEntry['widgetSnapshot'] = null;
      let sourceDatasetId: string | null = null;

      if (n.type === 'transform_path') {
        kind = 'transform';
        sourceDatasetId = d.sourceDatasetId ?? null;
        const snap = Array.isArray(d.widgetSnapshot) ? d.widgetSnapshot : [];
        widgetSnapshot = { kind: 'widgets', widgets: snap };
        // Sync field-level scan — flags missing required params
        // without needing the upstream schema. Type-mismatch errors
        // are deferred to the view's async pass.
        if (!isCandidate) {
          for (const w of snap) {
            const spec = getTransformSpec(w.type);
            if (!spec) continue;
            const errs = getFieldErrors(spec, w.params);
            if (Object.keys(errs).length > 0) { isCandidate = true; break; }
            if (w.errorMessage) { isCandidate = true; break; }
          }
        }
      } else if (n.type === 'pipeline_split') {
        kind = 'split';
        sourceDatasetId = d.sourceDatasetId ?? null;
        const spec = d.widgetSnapshot;
        if (spec && spec.kind === 'split') {
          widgetSnapshot = { kind: 'split', spec };
          // splitHasAdvisories runs purely against the spec shape —
          // detects literal-vs-literal warnings without needing the
          // source schema. Column-ref errors would need a schema and
          // are surfaced by the view's async pass.
          if (!isCandidate && splitHasAdvisories(spec)) isCandidate = true;
        }
      } else if (n.type === 'pipeline_join') {
        kind = 'join';
        sourceDatasetId = d.sourceDatasetId ?? null;
        // Join snapshot is a JoinSpec — no client-side advisory
        // detector yet, so we only surface joins flagged as errored
        // server-side. (Backlog: client validateJoinSpec parity.)
      } else if (n.type === 'pipeline_output') {
        // Outputs emit ONE entry per node with every problem flattened
        // into `staticIssues`. The renderer prints them as a single
        // stacked list — one row, multiple bullets — which avoids
        // the duplicate-key warning AND the absurdity of seeing the
        // same output listed N times in a row. When the user has
        // normalised the stack, the entry is suppressed entirely —
        // they've accepted the current state as canonical.
        const od = d as PipelineOutputNodeData;
        if (od.normalizedAt) continue;
        const added = Array.isArray(od.addedColumns) ? od.addedColumns : [];
        const dropped = Array.isArray(od.excludedColumns) ? od.excludedColumns : [];
        const label = od.name || 'Output';
        const kindLabel: Record<PipelineOutputKind, string> = {
          dataset:     'dataset',
          object_type: 'object type',
        };
        const issues: PipelineIssue[] = [];

        // (a) Manually-added rows with no upstream source.
        for (const a of added) {
          issues.push({
            severity: 'error',
            message:
              `Added column "${a.name}" has no matching column in upstream schema. ` +
              `Connect it to an expression or delete the row before deploying.`,
          });
        }

        // (b) User-dropped upstream columns — aggregated into one line.
        if (dropped.length > 0) {
          issues.push({
            severity: 'warning',
            message:
              `A ${kindLabel[od.kind]} output has dropped the following columns: ${dropped.join(', ')}`,
          });
        }

        // (c) Schema-aware (mismatch / unsupported). Requires the
        //     upstream schema to have landed in the canvas cache.
        const upstreamSchema = od.sourceDatasetId
          ? upstreamSchemas.get(od.sourceDatasetId)
          : undefined;
        if (upstreamSchema) {
          const overrides = od.typeOverrides ?? {};
          const droppedSet = new Set(dropped);
          const validationKind = od.kind === 'object_type' ? 'object_type' : 'dataset';
          for (const col of upstreamSchema) {
            if (droppedSet.has(col.name)) continue;
            const effective = overrides[col.name] ?? col.type;
            const st = validateOutputColumn(validationKind, col, effective, { excluded: false });
            if (st.kind === 'mismatch' || st.kind === 'unsupported') {
              issues.push({ severity: 'error', message: st.reason });
            }
          }
        }

        if (issues.length > 0) {
          out.push({
            nodeId: n.id,
            kind: 'output',
            outputKind: od.kind,
            label,
            fallbackMessage: null,
            widgetSnapshot: null,
            sourceDatasetId: od.sourceDatasetId ?? null,
            staticIssues: issues,
          });
        }
        continue;
      } else if (n.type === 'model') {
        // Models, like outputs, emit ONE entry batching every problem
        // into `staticIssues`. Two failure modes mirror what the canvas
        // node paints: (1) no input wired to the target handle — the
        // model can't run or be edited until fed; (2) a persisted
        // errorMessage (input-vs-signature schema mismatch, or a
        // deploy-time failure).
        const md = d as PipelineModelNodeData;
        const issues: PipelineIssue[] = [];

        const hasInput = edges.some((e) => e.target === n.id);
        if (!hasInput) {
          issues.push({
            severity: 'error',
            message:
              "Missing required inputs. Click and drag the output from a dataset or transform to this node's input.",
          });
        } else {
          // Connected → surface the input-mapping validation committed on
          // Apply (required unmapped + schema/type mismatch) — the same
          // issues the editor's Errors tab shows, now in the global panel.
          for (const iss of md.inputIssues ?? []) {
            issues.push({ severity: iss.severity, message: iss.message });
          }
        }
        if (md.errorMessage) {
          issues.push({ severity: 'error', message: md.errorMessage });
        }

        if (issues.length > 0) {
          out.push({
            nodeId: n.id,
            kind: 'model',
            label: md.modelName || 'Model',
            fallbackMessage: null,
            widgetSnapshot: null,
            sourceDatasetId: null,
            staticIssues: issues,
          });
        }
        continue;
      } else {
        continue;
      }

      if (!isCandidate || !kind) continue;

      const label = d.name || (kind === 'split' ? 'Split' : kind === 'join' ? 'Join' : 'Transform path');
      out.push({
        nodeId: n.id,
        kind,
        label,
        fallbackMessage: d.status === 'error' ? (d.errorMessage || 'Apply failed') : null,
        widgetSnapshot,
        sourceDatasetId,
      });
    }
    return out;
  }, [nodes, edges, upstreamSchemas]);

  // "Go to node" — selects the target on the canvas + centres the
  // viewport on it. Used by the Pipeline errors entries' affordance.
  // Doesn't expand the bottom panel (already expanded if the user is
  // looking at the errors list) or change the active tab; the user
  // can flip to Selection preview manually if they want details.
  const handleGoToNode = useCallback((nodeId: string) => {
    const node = nodesRef.current.find((n) => n.id === nodeId);
    if (!node) return;
    setNodes((prev) => prev.map((n) => ({ ...n, selected: n.id === nodeId })));
    if (rfInstance && node.position) {
      const cx = node.position.x + ((node.width ?? 220) / 2);
      const cy = node.position.y + ((node.height ?? 80) / 2);
      rfInstance.setCenter(cx, cy, { zoom: rfInstance.getZoom(), duration: 350 });
    }
  }, [rfInstance]);

  // Transient descriptor — the bottom-panel tab strip's "ephemeral"
  // chip representing whatever single node the user has selected.
  // Disappears when selection changes or the canvas is clicked, unless
  // the user pinned it via the "+ Preview" affordance.
  const transientDescriptor = useMemo<TransientDescriptor | null>(() => {
    const sel = nodes.filter((n) => n.selected);
    if (sel.length !== 1) return null;
    const node = sel[0];
    if (node.type === 'dataset') {
      const d = node.data as PipelineDatasetNodeData | undefined;
      if (!d) return null;
      const label = d.schema ? `${d.schema}.${d.table}` : d.table;
      return { nodeId: node.id, label, variant: 'dataset' };
    }
    if (node.type === 'pipeline_split') {
      const d = node.data as PipelineSplitNodeData | undefined;
      if (!d) return null;
      return { nodeId: node.id, label: d.name || 'Split', variant: 'split' };
    }
    if (node.type === 'transform_path') {
      const d = node.data as PipelineTransformPathNodeData | undefined;
      if (!d) return null;
      return { nodeId: node.id, label: d.name || 'Transform path', variant: 'transform' };
    }
    if (node.type === 'pipeline_join') {
      const d = node.data as PipelineJoinNodeData | undefined;
      if (!d) return null;
      return { nodeId: node.id, label: d.name || 'Join', variant: 'join' };
    }
    if (node.type === 'model') {
      const d = node.data as PipelineModelNodeData | undefined;
      if (!d) return null;
      return { nodeId: node.id, label: d.modelName || 'Model', variant: 'model' };
    }
    if (node.type === 'pipeline_output') {
      const d = node.data as PipelineOutputNodeData | undefined;
      if (!d) return null;
      return { nodeId: node.id, label: d.name || 'Output', variant: 'output' };
    }
    if (node.type === 'media_set') {
      const d = node.data as PipelineMediaSetNodeData | undefined;
      if (!d) return null;
      const label = d.name || (d.kind === 'manual' ? 'Manually entered table' : d.kind === 'unstructured' ? 'Unstructured dataset' : 'Media set');
      const variant = d.kind === 'manual' ? 'manual' as const : d.kind === 'unstructured' ? 'unstructured' as const : 'media_set' as const;
      return { nodeId: node.id, label, variant };
    }
    return null;
  }, [nodes]);

  // Search-panel projection — every node flattened to { id, label,
  // variant } so the rail's Search tool can match a query against the
  // live graph and jump to a hit. Same per-type labelling as the
  // transient descriptor above, applied across all nodes instead of
  // just the selected one.
  const searchNodes = useMemo<PipelineSearchNode[]>(() => {
    const out: PipelineSearchNode[] = [];
    for (const node of nodes) {
      switch (node.type) {
        case 'dataset': {
          const d = node.data as PipelineDatasetNodeData | undefined;
          if (!d) break;
          // Input dataset — Datasets-shell green `th`, matches PipelineDatasetNode.
          out.push({ id: node.id, label: d.schema ? `${d.schema}.${d.table}` : d.table, variant: 'dataset', icon: 'th', color: '#2D8659' });
          break;
        }
        case 'source': {
          const d = node.data as PipelineSourceNodeData | undefined;
          if (!d) break;
          // Source — render the integration's brand logo (PipelineSourceNode
          // uses next/image); `icon`/`color` are the fallback if logo is absent.
          out.push({ id: node.id, label: d.connectorName || d.integrationName || 'Source', variant: 'source', icon: 'data-connection', color: '#0EA5E9', logo: d.logo || undefined });
          break;
        }
        case 'media_set': {
          const d = node.data as PipelineMediaSetNodeData | undefined;
          if (!d) break;
          const datasetLike = d.kind === 'unstructured' || d.kind === 'manual';
          out.push({ id: node.id, label: d.name || (d.kind === 'manual' ? 'Manually entered table' : d.kind === 'unstructured' ? 'Unstructured dataset' : 'Media set'), variant: 'media_set', icon: datasetLike ? 'th' : 'media', color: d.kind === 'manual' ? '#2D8659' : d.kind === 'unstructured' ? '#5c7080' : '#2d72d2' });
          break;
        }
        case 'pipeline_split': {
          const d = node.data as PipelineSplitNodeData | undefined;
          if (!d) break;
          out.push({ id: node.id, label: d.name || 'Split', variant: 'split', icon: 'split-columns', color: '#5cb87f' });
          break;
        }
        case 'transform_path': {
          const d = node.data as PipelineTransformPathNodeData | undefined;
          if (!d) break;
          out.push({ id: node.id, label: d.name || 'Transform path', variant: 'transform', icon: 'path', color: '#7C3AED' });
          break;
        }
        case 'pipeline_join': {
          const d = node.data as PipelineJoinNodeData | undefined;
          if (!d) break;
          out.push({ id: node.id, label: d.name || 'Join', variant: 'join', icon: 'join-table', color: '#5cb87f' });
          break;
        }
        case 'model': {
          const d = node.data as PipelineModelNodeData | undefined;
          if (!d) break;
          out.push({ id: node.id, label: d.modelName || 'Model', variant: 'model', icon: 'learning', color: '#8B5CF6' });
          break;
        }
        case 'pipeline_output': {
          const d = node.data as PipelineOutputNodeData | undefined;
          if (!d) break;
          // Mirror PipelineOutputNode glyph resolution exactly:
          //   dataset     → green  th-add (pending) → th (deployed)
          //   object_type → amber  cube-add (pending) → cube (deployed),
          //                 overridden by the user's custom iconName/iconColor.
          const isDeployed = d.buildState !== 'running' && d.status === 'deployed';
          let icon: string;
          let color: string;
          if (d.kind === 'object_type') {
            color = d.iconColor || '#E07B39';
            icon = d.iconName || (isDeployed ? 'cube' : 'cube-add');
          } else {
            color = '#2D8659';
            icon = isDeployed ? 'th' : 'th-add';
          }
          out.push({ id: node.id, label: d.name || 'Output', variant: 'output', icon, color });
          break;
        }
      }
    }
    return out;
  }, [nodes]);

  // Resolved data for the currently-active pinned tab (if any). Looks
  // the pin's nodeId up in the live `nodes` array each render so the
  // preview reflects the latest artifact state, not a snapshot frozen
  // at pin time. Returns null if the pin's target no longer exists —
  // the stale-cleanup effect below uses this to auto-close.
  const activePinnedResolution = useMemo<PinnedResolution>(() => {
    if (bottomTab.kind !== 'pinned') return null;
    const pin = pinnedTabs.find((p) => p.pinId === bottomTab.pinId);
    if (!pin) return { kind: 'missing' };
    const node = nodes.find((n) => n.id === pin.nodeId);
    if (!node) return { kind: 'missing' };
    // Models + their downstream subgraph aren't previewable (Foundry parity).
    if (modelTaintedNodeIds.has(node.id)) return { kind: 'unavailable' };
    if (node.type === 'pipeline_split') {
      const d = node.data as PipelineSplitNodeData | undefined;
      return d ? { kind: 'split', data: d } : { kind: 'missing' };
    }
    if (node.type === 'media_set') {
      const d = node.data as PipelineMediaSetNodeData | undefined;
      return d ? { kind: 'media_set', nodeId: node.id, data: d } : { kind: 'missing' };
    }
    // dataset + output preview as a full-width dataset (the content, no deploy).
    const datasetPreview = previewDatasetForNode(node);
    if (datasetPreview) return { kind: 'dataset', ...datasetPreview };
    // transform_path / pipeline_join adapt to the operator surface.
    const operator = buildOperatorData(node);
    if (operator) return { kind: 'operator', data: operator };
    return { kind: 'missing' };
  }, [bottomTab, pinnedTabs, nodes, modelTaintedNodeIds]);

  // Tracks whether the canvas has finished hydrating from the server
  // at least once. Used to gate the stale-pinned-tab cleanup so that
  // a fresh page-load (where `nodes` is briefly empty while artifacts
  // load) doesn't nuke pins restored from localStorage.
  const canvasHydratedRef = useRef(false);
  useEffect(() => {
    if (nodes.length > 0) canvasHydratedRef.current = true;
  }, [nodes]);

  // Stale pinned-tab auto-close — when a pin's node is gone (artifact
  // deleted, chain refactored, etc.) we drop the tab per the product
  // decision. If the active tab was the one removed, fall back to
  // 'selection' so the panel doesn't render against a dangling id.
  useEffect(() => {
    if (!canvasHydratedRef.current) return;
    if (pinnedTabs.length === 0) return;
    const liveIds = new Set(nodes.map((n) => n.id));
    const survivors = pinnedTabs.filter((p) => liveIds.has(p.nodeId));
    if (survivors.length !== pinnedTabs.length) {
      const removedActive = bottomTab.kind === 'pinned' && !survivors.some((p) => p.pinId === bottomTab.pinId);
      setPinnedTabs(survivors);
      if (removedActive) setBottomTab({ kind: 'selection' });
    }
  }, [nodes, pinnedTabs, bottomTab]);

  // Pin the current transient as a sticky tab + activate it. Dedupes
  // by nodeId so clicking "+ Preview" twice on the same node just
  // re-focuses the existing pin instead of stacking duplicates.
  const pinTransient = useCallback(() => {
    if (!transientDescriptor) return;
    const existing = pinnedTabs.find((p) => p.nodeId === transientDescriptor.nodeId);
    if (existing) {
      setBottomTab({ kind: 'pinned', pinId: existing.pinId });
      return;
    }
    const pin: PinnedTab = {
      pinId: `${transientDescriptor.nodeId}::${Date.now()}`,
      nodeId: transientDescriptor.nodeId,
      label: transientDescriptor.label,
      variant: transientDescriptor.variant,
    };
    setPinnedTabs((prev) => [...prev, pin]);
    setBottomTab({ kind: 'pinned', pinId: pin.pinId });
  }, [transientDescriptor, pinnedTabs]);

  // Close a pinned tab. If it was the active tab, snap back to the
  // live selection surface (which is always available).
  const closePinned = useCallback((pinId: string) => {
    setPinnedTabs((prev) => prev.filter((p) => p.pinId !== pinId));
    setBottomTab((prev) => (prev.kind === 'pinned' && prev.pinId === pinId ? { kind: 'selection' } : prev));
  }, []);

  // True when the user's current selection already has a pin — used
  // to disable "+ Preview" (no-op pinning) and hide the transient
  // chip (would be visually redundant next to its own pinned twin).
  const transientAlreadyPinned = useMemo(
    () => !!(transientDescriptor && pinnedTabs.some((p) => p.nodeId === transientDescriptor.nodeId)),
    [transientDescriptor, pinnedTabs],
  );

  // Pinned tabs with their label resolved against the LIVE canvas
  // node. Renaming an artifact updates `node.data.name` via
  // transformPathSync.upsert; this memo picks that up so the tab
  // strip reflects the new name immediately, without rewriting the
  // persisted PinnedTab.label (snapshot stays as a fallback when the
  // node is no longer on the canvas — though stale-cleanup typically
  // pops the pin first anyway).
  const pinnedTabsForBar = useMemo(
    () =>
      pinnedTabs.map((p) => {
        const node = nodes.find((n) => n.id === p.nodeId);
        const liveName = (node?.data as { name?: string } | undefined)?.name;
        return liveName ? { ...p, label: liveName } : p;
      }),
    [pinnedTabs, nodes],
  );

  // If the user was viewing Pipeline errors and the last error gets
  // fixed (e.g. they re-Apply with a valid widget setup), the tab
  // disappears — snap back to Selection preview so we don't leave
  // the panel rendering against a tab that's no longer in the strip.
  useEffect(() => {
    if (bottomTab.kind === 'errors' && pipelineErrors.length === 0) {
      setBottomTab({ kind: 'selection' });
    }
  }, [bottomTab, pipelineErrors]);

  // True when a node usable as a downstream SOURCE is selected — a raw
  // dataset, or a model with a resolved output id. The per-source
  // operation chips (Transform/Split/Join/Output/Model) gate on this,
  // since none of them make sense without a target. A model is a
  // first-class source: its predictions output id exists from spawn.
  const hasDatasetSelected = useMemo(
    () => nodes.some((n) =>
      n.selected && (
        n.type === 'dataset'
        || (n.type === 'model' && !!(n.data as PipelineModelNodeData | undefined)?.producedDatasetId)
        || (n.type === 'media_set' && !!(n.data as PipelineMediaSetNodeData | undefined)?.producedDatasetId)
      )),
    [nodes],
  );

  // Join's Right slot — resolves the first selected node on the canvas
  // that ISN'T the pinned Left and CAN produce a dataset to join
  // against. Supports all 4 first-class artifact kinds:
  //   • dataset       → data.datasetId
  //   • transform_path → data.outputDatasetId
  //   • pipeline_join  → data.outputDatasetId
  //   • pipeline_split → data.matched|unmatchedOutputDatasetId (per joinSplitBranch)
  // Returns null while pending — e.g. an upstream artifact whose
  // output dataset hasn't materialised yet (status='error' / 'pending'),
  // or before the user has clicked anything.
  const joinRight = useMemo<JoinDatasetEntry | null>(() => {
    if (!joinMode) return null;
    for (const n of nodes) {
      if (!n.selected) continue;
      const entry = resolveJoinEntry(n, joinSplitBranch);
      if (!entry || entry.id === joinMode.left.id) continue;
      return entry;
    }
    return null;
  }, [joinMode, nodes, joinSplitBranch]);

  // A selected operator (transform / split / join) that resolves to nothing is
  // "not applied yet" — it has no output schema or data to join against. Surface
  // the reason in the Right slot instead of a silent no-op when the user clicks it.
  const joinRightBlocked = useMemo<string | null>(() => {
    if (!joinMode || joinRight) return null;
    for (const n of nodes) {
      if (!n.selected) continue;
      if (n.type !== 'transform_path' && n.type !== 'pipeline_join' && n.type !== 'pipeline_split') continue;
      if (resolveJoinEntry(n, joinSplitBranch)) continue;
      const d = n.data as { name?: string } | undefined;
      return d?.name ?? 'this artifact';
    }
    return null;
  }, [joinMode, joinRight, nodes, joinSplitBranch]);
  const [sourceDataModal, setSourceDataModal] = useState<{
    nodeId: string;
    credentialId: string | null;
    integrationName: string;
  } | null>(null);
  const [addDataInitialView, setAddDataInitialView] = useState<'select' | 'configure' | 'explore'>('select');
  const [addDataInitialIntegrationId, setAddDataInitialIntegrationId] = useState<string | null>(null);
  const [addDataInitialCredentials, setAddDataInitialCredentials] = useState<Record<string, any>>({});
  const [addDataInitialCredentialId, setAddDataInitialCredentialId] = useState<string | null>(null);
  const [addDataInitialSourceFileId, setAddDataInitialSourceFileId] = useState<string | null>(null);
  const [addDataActiveSourceNodeId, setAddDataActiveSourceNodeId] = useState<string | null>(null);
  const [, setSaveState] = useState<SaveState>('idle');

  // Read-only ref for nodes so the action handlers below stay stable across
  // every node mutation (avoids re-rendering ReactFlow with new context).
  const nodesRef = useRef(nodes);
  useEffect(() => { nodesRef.current = nodes; }, [nodes]);
  // edgesRef mirrors nodesRef — lets empty-dep action callbacks resolve
  // an artifact's wired upstream (e.g. a model's input dataset) without
  // re-subscribing on every edge change.
  const edgesRef = useRef(edges);
  useEffect(() => { edgesRef.current = edges; }, [edges]);

  // First-class artifact sync — hydrates transform_paths on mount and
  // exposes an idempotent `upsert(row)` for post-Apply refresh. Adding
  // a new artifact type is a one-liner here + a new descriptor file.
  const transformPathSync = useArtifactSync(
    transformPathArtifact,
    pipeline.id,
    nodesRef,
    setNodes,
    setEdges,
    // Tell the hook the canvas was already seeded with these rows
    // (inline-rendered above) so it skips its async mount fetch.
    // `upsert` is still exposed for post-Apply refresh and ad-hoc
    // artifact creation flows.
    { initialRows: initialTransformPathRows },
  );

  // Same wiring for Split pairs — the descriptor groups transform_paths
  // by (pipeline, source) into synthetic SplitPairRow entries and emits
  // one node per pair (with two source handles for matched/unmatched).
  const splitSync = useArtifactSync(
    splitArtifact,
    pipeline.id,
    nodesRef,
    setNodes,
    setEdges,
    { initialRows: initialSplitPairRows },
  );


  // ── Widget snapshot persistence layer ─────────────────────────────
  // Robust write-through cache for editor state. Every mutation to
  // editingWidgets (params, collapsed, errorMessage, applied) auto-
  // saves to widget_snapshot via PATCH. The TP itself is lazy-created
  // on the first save when none exists.
  //
  // Three guarantees:
  //   1. **Lazy TP creation** — first save POSTs /transform-paths;
  //      subsequent saves PATCH the existing row.
  //   2. **No data loss on close** — `flushSavePendingRef` exposes
  //      a pending-write check; close handlers await `flushSave()`
  //      before clearing local state.
  //   3. **No stale-closure bugs** — the saver reads from refs that
  //      track the latest state, not the closure values when the
  //      timer was scheduled.

  // Refs: sync access to the latest editor state from anywhere.
  const editingWidgetsRef = useRef(editingWidgets);
  const editingTpIdRef = useRef(editingTransformPathId);
  const transformDatasetIdRef = useRef(transformDatasetId);
  useEffect(() => { editingWidgetsRef.current = editingWidgets; }, [editingWidgets]);
  useEffect(() => { editingTpIdRef.current = editingTransformPathId; }, [editingTransformPathId]);
  useEffect(() => { transformDatasetIdRef.current = transformDatasetId; }, [transformDatasetId]);

  // Last persisted state (JSON-stringified) so the saver can skip
  // no-op writes (e.g. on initial load when we just hydrated from
  // the server). Updated by both the auto-saver and the explicit
  // commit path so they don't fight.
  const lastSavedSnapshotRef = useRef<string>('[]');
  // True while there are local edits not yet PATCHed. Read by
  // flushSave to decide if it needs to fire.
  const dirtyRef = useRef(false);
  // Active debounce timer (browser handle). Cleared by re-schedule
  // or manual flush.
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Active save promise — saves are serialised so a fast burst
  // doesn't race two PATCHes against each other.
  const savePromiseRef = useRef<Promise<void> | null>(null);

  // Core saver. Idempotent by snapshot identity. Lazy-creates the TP
  // if none exists yet so editor state is durable from the moment
  // the user first edits (no need to wait for an Apply).
  const saveSnapshot = useCallback(async (): Promise<void> => {
    const widgets = editingWidgetsRef.current;
    if (widgets.length === 0) return;

    const snapshot = JSON.stringify(widgets);
    if (snapshot === lastSavedSnapshotRef.current) {
      dirtyRef.current = false;
      return;
    }

    // Serialise: wait for any in-flight save before starting a new
    // one. Last-write-wins among pending callers — they'll all see
    // the same final state because they all read editingWidgetsRef.
    const prior = savePromiseRef.current;
    if (prior) {
      try { await prior; } catch { /* swallow — we'll redo */ }
    }

    const work = (async () => {
      // Lazy TP creation on first save.
      let tpId = editingTpIdRef.current;
      if (!tpId) {
        const inputDatasetId = transformDatasetIdRef.current;
        if (!inputDatasetId) return;

        const r = await fetch(`/api/pipelines/${pipeline.id}/transform-paths`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sourceDatasetId: inputDatasetId }),
        });
        if (!r.ok) {
          const body = await r.json().catch(() => ({}));
          throw new Error(body?.message || `Create failed (HTTP ${r.status})`);
        }
        const { transformPath } = (await r.json()) as { transformPath: TransformPathRow };
        tpId = transformPath.id;
        setEditingTransformPathId(tpId);
        editingTpIdRef.current = tpId;
        transformPathSync.upsert(transformPath);
      }

      // Re-read widgets at PATCH time so we always send the latest
      // state, not whatever was current when the timer was scheduled.
      const widgetsAtSave = editingWidgetsRef.current;
      const snapshotAtSave = JSON.stringify(widgetsAtSave);
      if (widgetsAtSave.length === 0) return;

      const r = await fetch(`/api/transform-paths/${tpId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ widgetSnapshot: widgetsAtSave }),
      });
      if (!r.ok) {
        const body = await r.json().catch(() => ({}));
        throw new Error(body?.message || `Save failed (HTTP ${r.status})`);
      }

      lastSavedSnapshotRef.current = snapshotAtSave;
      // Only clear dirty if no further edits happened between
      // schedule and now.
      if (snapshotAtSave === JSON.stringify(editingWidgetsRef.current)) {
        dirtyRef.current = false;
      }
    })();

    savePromiseRef.current = work;
    try {
      await work;
    } catch (err) {
      console.warn('[PipelineCanvas] saveSnapshot failed:', err);
    } finally {
      if (savePromiseRef.current === work) savePromiseRef.current = null;
    }
  }, [pipeline.id, transformPathSync]);

  // Force a save NOW (bypassing debounce). Called by close handlers
  // and by the apply commit path so the user never loses unsaved
  // changes when state transitions wipe local editor state.
  const flushSave = useCallback(async (): Promise<void> => {
    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!dirtyRef.current) return;
    await saveSnapshot();
  }, [saveSnapshot]);

  // Atomic close: flush any pending edits, then wipe local state.
  // Used by the editor's X button (when nothing's unapplied) and by
  // the exit-confirmation dialog handlers.
  const doCloseEditor = useCallback(async (): Promise<void> => {
    await flushSave();
    setExitConfirmOpen(false);
    setTransformDatasetId(null);
    setEditingTransformPathId(null);
    setEditingWidgets([]);
  }, [flushSave]);

  // Auto-save scheduler. Watches editingWidgets and editingTransformPathId
  // and schedules a debounced save when either changes. On cleanup we
  // ONLY clear the debounce timer (we never abort an in-flight fetch)
  // — that way a PATCH that's already in flight when the user closes
  // the editor still completes against the server.
  useEffect(() => {
    const snapshot = JSON.stringify(editingWidgets);
    if (snapshot === lastSavedSnapshotRef.current) {
      dirtyRef.current = false;
      return;
    }
    dirtyRef.current = true;
    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      saveSnapshot();
    }, 400);
    return () => {
      // Don't clear the timer here — let it fire if it's about to.
      // The next effect run will reschedule if needed.
    };
  }, [editingWidgets, editingTransformPathId, saveSnapshot]);

  // Final flush on tab close, refresh, or canvas unmount. Uses
  // `keepalive: true` so the browser holds the request open through
  // the unload event. Skips when there's nothing dirty or no TP yet.
  useEffect(() => {
    const flush = () => {
      if (!dirtyRef.current) return;
      const tpId = editingTpIdRef.current;
      const widgets = editingWidgetsRef.current;
      if (!tpId || widgets.length === 0) return;
      try {
        fetch(`/api/transform-paths/${tpId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ widgetSnapshot: widgets }),
          keepalive: true,
        }).catch(() => {});
        lastSavedSnapshotRef.current = JSON.stringify(widgets);
        dirtyRef.current = false;
      } catch {
        // Browser already cut us off — best-effort.
      }
    };
    window.addEventListener('beforeunload', flush);
    return () => {
      window.removeEventListener('beforeunload', flush);
      flush();
    };
  }, []);

  // Open the Transform builder for the first selected dataset node.
  // Falls back silently when no dataset is selected — the Transform chip
  // is already gated on `hasDatasetSelected`, this is just defensive.
  // Phase D — fresh editor session: clear editingTransformPathId so
  // Apply will atomically create a new transform_path artifact.
  // Ensure a model's predictions dataset exists as a real (schema-only)
  // row before a DB-backed downstream artifact (transform/split/join)
  // applies against it. A model's output id is stable from spawn, but its
  // datasets row is only minted on first downstream use (here) — then
  // reused + filled on deploy. No-op for a non-model source. Idempotent:
  // both this ref and the endpoint dedupe, so repeated opens cost nothing.
  const ensuredUpstreamRowsRef = useRef<Set<string>>(new Set());
  // Materialise the schema-only datasets row a DB-backed downstream artifact
  // (transform/split/join) needs to point its source_dataset_id at. Two leaf
  // sources have no datasets row until deploy — a model's predictions and a
  // media set's output — so both lazily ensure one here, idempotently, before
  // a downstream view fetches the source schema server-side.
  const ensureUpstreamRowIfNeeded = useCallback(async (datasetId: string): Promise<void> => {
    if (!datasetId) return;
    const match = findSourceNode(nodesRef.current, datasetId);
    if (!match) return;
    const node = match.node;
    if (node.type !== 'model' && node.type !== 'media_set') return;
    // An IMPORTED media set / unstructured dataset already has a fully-
    // materialised, first-class backing dataset at producedDatasetId. Never
    // ensure (nor, on delete, clean up) a schema-only row over it: that would
    // clobber its schema and drop the original Project & Files artifact.
    if (node.type === 'media_set' && (node.data as PipelineMediaSetNodeData | undefined)?.imported) return;
    const schema = upstreamSchemasRef.current.get(datasetId) ?? [];
    // Dedup by id + schema shape (not id alone) so a re-ensure fires when the
    // source's schema changed — the endpoint refreshes the row's schema,
    // keeping the design-time row in step.
    const key = `${datasetId}:${schema.map((c) => `${c.name}:${c.type}`).join(',')}`;
    if (ensuredUpstreamRowsRef.current.has(key)) return;
    ensuredUpstreamRowsRef.current.add(key);
    const fail = () => ensuredUpstreamRowsRef.current.delete(key);
    try {
      let r: Response;
      if (node.type === 'model') {
        const md = node.data as PipelineModelNodeData | undefined;
        if (!md?.producedDatasetId) { fail(); return; }
        r = await fetch(`/api/pipelines/${pipeline.id}/model-output`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            producedDatasetId: md.producedDatasetId,
            modelNodeId: node.id,
            modelId: md.modelId,
            name: `${md.modelName || 'Model'} predictions`,
            schema,
          }),
        });
      } else {
        const d = node.data as PipelineMediaSetNodeData | undefined;
        if (!d?.producedDatasetId) { fail(); return; }
        // Manual tables are fully materialised (schema + rows) at Apply by the
        // manual-table endpoint — nothing to ensure here.
        if (d.kind === 'manual') return;
        const unstructured = d.kind === 'unstructured';
        r = await fetch(`/api/pipelines/${pipeline.id}/media-set-output`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            producedDatasetId: d.producedDatasetId,
            mediaSetNodeId: node.id,
            name: d.name,
            service: unstructured ? 'unstructured_dataset' : 'media_set',
            schema: unstructured ? (d.schema ?? []) : MEDIA_SET_SCHEMA,
          }),
        });
      }
      if (!r.ok) fail();
    } catch {
      fail();
    }
  }, [pipeline.id]);

  // Resolve the first selected node usable as a downstream SOURCE — a raw
  // dataset OR a model's predictions output — to the dataset id its
  // downstream ops anchor on. A model carries its output id from spawn
  // (producedDatasetId), so it's a first-class source exactly like a
  // dataset; the toolbar Transform/Split/Join/Model chips accept both.
  const selectedSourceDataset = useCallback((): string | null => {
    for (const n of nodesRef.current) {
      if (!n.selected) continue;
      if (n.type === 'dataset') {
        const d = n.data as PipelineDatasetNodeData | undefined;
        if (d?.datasetId) return d.datasetId;
      } else if (n.type === 'model') {
        const d = n.data as PipelineModelNodeData | undefined;
        if (d?.producedDatasetId) return d.producedDatasetId;
      } else if (n.type === 'media_set') {
        const d = n.data as PipelineMediaSetNodeData | undefined;
        if (d?.producedDatasetId) return d.producedDatasetId;
      }
    }
    return null;
  }, []);

  const handleOpenTransform = useCallback(() => {
    const datasetId = selectedSourceDataset();
    if (!datasetId) return;
    // Ensure the schema-only row exists for leaf sources (model / media set)
    // so the transform Apply has a real source_dataset_id to compile against.
    void ensureUpstreamRowIfNeeded(datasetId);
    lastSavedSnapshotRef.current = '[]';
    dirtyRef.current = false;
    setEditingTransformPathId(null);
    setEditingWidgets([]);
    setTransformDatasetId(datasetId);
  }, [selectedSourceDataset, ensureUpstreamRowIfNeeded]);

  const handleOpenSplit = useCallback(async () => {
    const datasetId = selectedSourceDataset();
    if (!datasetId) return;
    // Await so the model's predictions row exists before the split view
    // mounts and fetches its source schema (avoids a 404/empty editor).
    await ensureUpstreamRowIfNeeded(datasetId);
    setSplitDatasetId(datasetId);
  }, [selectedSourceDataset, ensureUpstreamRowIfNeeded]);

  // Top-toolbar "Model" — mirrors Transform/Split/Join: open the model
  // select prompt anchored on the selected source (dataset or another
  // model's output) so Start drops the model wired to it. Anchoring on a
  // model's producedDatasetId yields a model→model chain (findSourceNode
  // resolves the upstream model by that id).
  const handleOpenModel = useCallback(() => {
    const datasetId = selectedSourceDataset();
    if (!datasetId) return;
    void ensureUpstreamRowIfNeeded(datasetId);
    setHoverIslandOpenId(null);
    setModelSelect({ anchorDatasetId: datasetId });
  }, [selectedSourceDataset, ensureUpstreamRowIfNeeded]);

  // Phase H.3 — ask Claude Haiku to fill in the params for a widget
  // given a free-text user prompt + the input dataset's schema.
  // Returns a partial WidgetParams that the widget merges into its
  // current state.
  const handleGenerateParams = useCallback(async (
    transformType: string,
    schema: { name: string; type: string }[],
    prompt: string,
  ) => {
    const r = await fetch(`/api/pipelines/${pipeline.id}/transforms/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transformType, schema, prompt }),
    });
    if (!r.ok) {
      const body = await r.json().catch(() => ({}));
      throw new Error(body?.message || `HTTP ${r.status}`);
    }
    const data = await r.json() as { params: Record<string, unknown> };
    return data.params;
  }, [pipeline.id]);

  // Run a read-only preview of an arbitrary stack against the source
  // dataset. Phase G — backs the per-widget Apply button so the user
  // sees the first 100 rows the chain produces before committing.
  const handlePreviewStack = useCallback(async (
    inputDatasetId: string,
    widgetsSlice: WidgetState[],
  ) => {
    const r = await fetch(`/api/pipelines/${pipeline.id}/transforms/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ inputDatasetId, widgets: widgetsSlice, limit: 100 }),
    });
    if (!r.ok) {
      const body = await r.json().catch(() => ({}));
      // Phase F2 — a 422 compile_errors response carries a per-widget
      // map. Surface the message for the widget being applied (the last
      // in the slice), falling back to the first error, instead of
      // discarding it for the generic "one or more widgets failed".
      const perWidget = body?.compileErrors as Record<string, string> | undefined;
      if (perWidget && typeof perWidget === 'object') {
        const currentId = widgetsSlice[widgetsSlice.length - 1]?.id;
        const specific =
          (currentId && perWidget[currentId]) ||
          Object.values(perWidget)[0];
        if (specific) throw new Error(specific);
      }
      throw new Error(body?.message || `HTTP ${r.status}`);
    }
    return await r.json() as { rows: Record<string, unknown>[]; schema: any[]; rowCount: number };
  }, [pipeline.id]);

  // Commit the current widget stack as the transform_path artifact.
  // Triggered by per-widget Apply (always, regardless of preview
  // outcome) and by the toolbar "Apply all" button. Guarantees the
  // artifact is on the canvas + connected to its source dataset by
  // the time the call settles, success or failure.
  //
  //   1. Resolve / create the TP. On first commit we POST and emit
  //      the pending node immediately so the artifact spawns.
  //   2. Branch by intent:
  //        • At least one widget has `applied=true` → POST /apply
  //          (compile + materialise the chain + persist snapshot).
  //        • Zero applied widgets → PATCH widgetSnapshot only
  //          (saves draft work without running the chain — work
  //          survives a re-open).
  //   3. Always re-fetch + upsert ("pase lo que pase").
  //   4. Re-throw any captured error so the widget surfaces it.
  //
  // Editor stays open — each subsequent Apply updates the same TP.
  const commitTransformPath = useCallback(async (
    inputDatasetId: string,
    widgets: WidgetState[],
    existingTpId: string | null,
  ) => {
    if (widgets.length === 0) {
      throw new Error('Stack is empty');
    }
    // If the source is a model's predictions output, materialise its
    // schema-only row first so the create + /apply below resolve it.
    await ensureUpstreamRowIfNeeded(inputDatasetId);

    // @contract: C8 — pre-emptive guard against the auto-save racing
    // this commit. /apply persists widget_snapshot itself, so any
    // pending or in-flight PATCH from the debounced auto-saver would
    // be at best redundant and at worst destructive: if a PATCH
    // carrying a stale `applied: false` snapshot lands AFTER /apply
    // (which wrote `applied: true`), it would silently revert the
    // flags and the widgets would re-appear as "Apply" on the next
    // open. We claim this snapshot as already saved, then drop the
    // pending timer. Subsequent user edits will re-dirty + re-schedule
    // normally. See PipelineTransformWidget's CONTRACT block.
    // DO NOT REMOVE without an equivalent guard in place.
    const claimedSnapshot = JSON.stringify(widgets);
    lastSavedSnapshotRef.current = claimedSnapshot;
    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    dirtyRef.current = false;

    let tpId = existingTpId;
    if (!tpId) {
      // Serialise TP creation: wait for any in-flight save (which
      // may itself be lazy-creating the TP) before posting. After
      // the wait, re-check the ref — if the parallel save just
      // created the TP we use that id instead of POSTing a duplicate.
      const prior = savePromiseRef.current;
      if (prior) {
        try { await prior; } catch { /* swallow — we'll just create */ }
      }
      tpId = editingTpIdRef.current;
    }
    if (!tpId) {
      const r = await fetch(`/api/pipelines/${pipeline.id}/transform-paths`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceDatasetId: inputDatasetId }),
      });
      if (!r.ok) {
        const body = await r.json().catch(() => ({}));
        throw new Error(body?.message || `Create failed (HTTP ${r.status})`);
      }
      const { transformPath } = (await r.json()) as { transformPath: TransformPathRow };
      tpId = transformPath.id;
      setEditingTransformPathId(tpId);
      editingTpIdRef.current = tpId;
      transformPathSync.upsert(transformPath);
    }

    const hasApplied = widgets.some((w) => w.applied);

    let opError: Error | null = null;
    try {
      if (hasApplied) {
        const r = await fetch(`/api/transform-paths/${tpId}/apply`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            widgets,
            // Propagated computation mode for this transform_path — drives
            // delta-append vs full rebuild server-side.
            readMode: propagatedReadModesRef.current.get(`transform_path_${tpId}`) ?? 'snapshot',
          }),
        });
        if (!r.ok) {
          const body = await r.json().catch(() => ({}));
          throw new Error(body?.message || `Apply failed (HTTP ${r.status})`);
        }
      } else {
        const r = await fetch(`/api/transform-paths/${tpId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ widgetSnapshot: widgets }),
        });
        if (!r.ok) {
          const body = await r.json().catch(() => ({}));
          throw new Error(body?.message || `Save failed (HTTP ${r.status})`);
        }
      }
    } catch (e) {
      opError = e instanceof Error ? e : new Error(String(e));
    }

    const refreshed = await transformPathArtifact.fetchOne(tpId);
    if (refreshed) {
      transformPathSync.upsert(refreshed);
      // @contract: C8 (post-sync half) — reconcile the auto-saver's
      // notion of "last saved" with the server's actual widget_snapshot.
      // The pre-emptive claim above is optimistic; if the POST failed
      // at the network layer the server still holds the pre-apply
      // state — re-syncing here lets the auto-saver detect the
      // divergence on the next user edit and PATCH the recovery. On
      // success, the snapshots match and this is a no-op.
      // DO NOT REMOVE — pairs with the pre-emptive claim above.
      if (Array.isArray(refreshed.widget_snapshot)) {
        lastSavedSnapshotRef.current = JSON.stringify(refreshed.widget_snapshot);
      }
    }

    if (opError) throw opError;
    // Returned so the insert-on-edge wrapper can read output_dataset_id
    // (set post-Apply) to re-point the downstream target.
    return refreshed;
  }, [pipeline.id, transformPathSync]);

  // ── Insert transform on an edge (A->B becomes A->T->B) ────────────
  // The "+" on an edge opens a fresh transform on A's produced dataset;
  // a successful Apply inserts the new transform_path between A and B.
  // Reuses the entire transform create/apply/wire machinery — the only
  // new work is re-pointing B onto T's output after Apply.

  // The dataset id a source node currently produces (inverse of
  // findSourceNode): dataset->datasetId, transform/join->outputDatasetId,
  // split->matched|unmatchedOutputDatasetId per handle, model->producedDatasetId.
  const nodeOutputDatasetId = useCallback(
    (node: Node | undefined, sourceHandle: string | null | undefined): string | null => {
      if (!node) return null;
      const d = (node.data ?? {}) as Record<string, unknown>;
      switch (node.type) {
        case 'dataset':        return (d.datasetId as string | undefined) ?? null;
        case 'transform_path':
        case 'pipeline_join':  return (d.outputDatasetId as string | undefined) ?? null;
        case 'pipeline_split': return sourceHandle === 'unmatched'
          ? (d.unmatchedOutputDatasetId as string | undefined) ?? null
          : (d.matchedOutputDatasetId as string | undefined) ?? null;
        case 'model':          return (d.producedDatasetId as string | undefined) ?? null;
        case 'media_set':      return (d.producedDatasetId as string | undefined) ?? null;
        default:               return null;
      }
    },
    [],
  );

  const handleEdgeInsert = useCallback((edgeId: string) => {
    const edge = edgesRef.current.find((e) => e.id === edgeId);
    if (!edge) return;
    const aNode = nodesRef.current.find((n) => n.id === edge.source);
    const bNode = nodesRef.current.find((n) => n.id === edge.target);
    if (!aNode || !bNode) return;
    const aDatasetId = nodeOutputDatasetId(aNode, edge.sourceHandle as string | null | undefined);
    if (!aDatasetId) {
      // A hasn't produced a dataset yet (unapplied upstream) — can't
      // anchor a transform on an unmaterialised dataset.
      console.warn('[PipelineCanvas] insert: upstream has no output dataset yet');
      return;
    }
    setPendingInsert({
      edgeId,
      aNodeId: aNode.id,
      aDatasetId,
      bNodeId: bNode.id,
      bKind: bNode.type ?? '',
      bTargetHandle: (edge.targetHandle as string | null | undefined) ?? null,
    });
    // Open a fresh transform editor on A's output (mirror openTransformForDataset).
    void ensureUpstreamRowIfNeeded(aDatasetId);
    lastSavedSnapshotRef.current = '[]';
    dirtyRef.current = false;
    setEditingTransformPathId(null);
    setEditingWidgets([]);
    setTransformDatasetId(aDatasetId);
  }, [nodeOutputDatasetId, ensureUpstreamRowIfNeeded]);
  useEffect(() => { edgeInsertRef.current = handleEdgeInsert; }, [handleEdgeInsert]);

  const repointDownstream = useCallback(async (
    pending: NonNullable<typeof pendingInsertRef.current>,
    tpNodeId: string,
    tOutputDatasetId: string,
  ) => {
    const tEdge = {
      id: `e_${tpNodeId}_${pending.bNodeId}`,
      source: tpNodeId,
      target: pending.bNodeId,
      targetHandle: pending.bTargetHandle ?? undefined,
      type: 'pipelineEdge',
    };

    // KIND 1 — spec.edges-only targets (pipeline_output, model): re-point
    // by editing canvas state; the 400ms auto-save persists it.
    if (pending.bKind === 'pipeline_output' || pending.bKind === 'model') {
      if (pending.bKind === 'pipeline_output') {
        setNodes((prev) => prev.map((n) =>
          n.id === pending.bNodeId
            ? { ...n, data: { ...(n.data as PipelineOutputNodeData), sourceDatasetId: tOutputDatasetId } }
            : n,
        ));
      }
      setEdges((prev) => [...prev.filter((e) => e.id !== pending.edgeId), tEdge]);
      return;
    }

    // KIND 2 — DB-backed targets (transform_path; join/split deferred):
    // update B's source_dataset_id + re-apply against T's output via the
    // /repoint endpoint, then drop the stale A->B edge (B's own toEdges
    // redraws T->B from its new source on the upsert below).
    if (pending.bKind === 'transform_path') {
      const bData = (nodesRef.current.find((n) => n.id === pending.bNodeId)?.data ?? {}) as Record<string, unknown>;
      const bTpId = bData.transformPathId as string | undefined;
      if (!bTpId) return;
      try {
        const r = await fetch(`/api/transform-paths/${bTpId}/repoint`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ newSourceDatasetId: tOutputDatasetId }),
        });
        if (!r.ok) {
          const body = await r.json().catch(() => ({}));
          throw new Error(body?.message || `Re-point failed (HTTP ${r.status})`);
        }
        const refreshedB = await transformPathArtifact.fetchOne(bTpId);
        if (refreshedB) transformPathSync.upsert(refreshedB);
        setEdges((prev) => prev.filter((e) => e.id !== pending.edgeId));
      } catch (err) {
        console.error('[PipelineCanvas] insert re-point failed:', err);
      }
      return;
    }

    // join: re-point ONE side (left/right by the captured target handle)
    // via /repoint, then refresh the join node. transformPathArtifact
    // owns join rows too (nodeId `pipeline_join_<id>`), so the same
    // fetchOne/upsert redraws T->join on the re-pointed side; drop the
    // stale A->join edge by its captured id (the other side is untouched).
    if (pending.bKind === 'pipeline_join') {
      const bData = (nodesRef.current.find((n) => n.id === pending.bNodeId)?.data ?? {}) as Record<string, unknown>;
      const bTpId = bData.transformPathId as string | undefined;
      if (!bTpId) return;
      const joinSide = pending.bTargetHandle === 'right' ? 'right' : 'left';
      try {
        const r = await fetch(`/api/transform-paths/${bTpId}/repoint`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ newSourceDatasetId: tOutputDatasetId, side: joinSide }),
        });
        if (!r.ok) {
          const errBody = await r.json().catch(() => ({}));
          throw new Error(errBody?.message || `Re-point failed (HTTP ${r.status})`);
        }
        const refreshedB = await transformPathArtifact.fetchOne(bTpId);
        if (refreshedB) transformPathSync.upsert(refreshedB);
        setEdges((prev) => prev.filter((e) => e.id !== pending.edgeId));
      } catch (err) {
        console.error('[PipelineCanvas] insert re-point (join) failed:', err);
      }
      return;
    }

    // split: the node id is keyed by SOURCE dataset, so re-pointing
    // changes the node identity (unlike transform_path/join, keyed by
    // row id). Re-point both pair rows server-side, then perform the
    // identity swap on the canvas: remove the old split node + every
    // edge touching it, upsert the new pair (draws T->split), and
    // re-anchor the split's downstream edges onto the new node id.
    if (pending.bKind === 'pipeline_split') {
      const bData = (nodesRef.current.find((n) => n.id === pending.bNodeId)?.data ?? {}) as Record<string, unknown>;
      const matchedTpId = bData.matchedTransformPathId as string | undefined;
      if (!matchedTpId) return;
      const oldSplitNodeId = pending.bNodeId;
      const newKey = `${pipeline.id}_${tOutputDatasetId}`;
      const newSplitNodeId = `pipeline_split_${newKey}`;
      // Capture the split's downstream edges before the swap — they
      // carry the source handle (matched/unmatched) we must preserve.
      const downstream = edgesRef.current.filter((e) => e.source === oldSplitNodeId);
      try {
        const r = await fetch(`/api/transform-paths/${matchedTpId}/repoint`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ newSourceDatasetId: tOutputDatasetId }),
        });
        if (!r.ok) {
          const errBody = await r.json().catch(() => ({}));
          throw new Error(errBody?.message || `Re-point failed (HTTP ${r.status})`);
        }
        const newPair = await splitArtifact.fetchOne(newKey);
        if (!newPair) throw new Error('Re-pointed split pair not found');
        // Drop the old node + all its edges (the incoming A->split, which
        // is the captured edgeId, plus the outgoing downstream edges).
        setNodes((prev) => prev.filter((n) => n.id !== oldSplitNodeId));
        setEdges((prev) => prev.filter((e) => e.source !== oldSplitNodeId && e.target !== oldSplitNodeId));
        // Add the new split node + its T->split input edge.
        splitSync.upsert(newPair);
        // Re-anchor the downstream edges onto the new node id, preserving
        // source handle (matched/unmatched), target + target handle.
        if (downstream.length > 0) {
          setEdges((prev) => {
            const seen = new Set(prev.map((e) => e.id));
            const rebuilt = downstream
              .map((e) => ({
                ...e,
                id: e.id.split(oldSplitNodeId).join(newSplitNodeId),
                source: newSplitNodeId,
              }))
              .filter((e) => !seen.has(e.id));
            return rebuilt.length > 0 ? [...prev, ...rebuilt] : prev;
          });
        }
      } catch (err) {
        console.error('[PipelineCanvas] insert re-point (split) failed:', err);
      }
      return;
    }

    console.warn(`[PipelineCanvas] insert: re-point for "${pending.bKind}" targets is not supported yet`);
  }, [transformPathSync, splitSync, pipeline.id]);

  const commitTransformWithInsert = useCallback(async (
    inputDatasetId: string,
    widgets: WidgetState[],
    existingTpId: string | null,
  ) => {
    const refreshed = await commitTransformPath(inputDatasetId, widgets, existingTpId);
    const pending = pendingInsertRef.current;
    if (!pending) return;
    // Insert only completes on a successful Apply (output dataset exists).
    if (!refreshed || !refreshed.output_dataset_id) return;
    await repointDownstream(pending, `transform_path_${refreshed.id}`, refreshed.output_dataset_id);
    setPendingInsert(null);
  }, [commitTransformPath, repointDownstream]);

  const handleOpenJoin = useCallback(() => {
    for (const n of nodesRef.current) {
      if (!n.selected) continue;
      // Left defaults a split to its True (matched) branch; the prompt lets the
      // user flip it on the Right. Every other kind resolves to its one output.
      const entry = resolveJoinEntry(n, 'matched');
      if (!entry) continue;
      void ensureUpstreamRowIfNeeded(entry.id);
      setJoinMode({ left: entry });
      return;
    }
  }, [ensureUpstreamRowIfNeeded]);

  const findSourceNodeData = useCallback((sourceNodeId: string): PipelineSourceNodeData | null => {
    const n = nodesRef.current.find((node) => node.id === sourceNodeId);
    if (!n || n.type !== 'source') return null;
    return n.data as PipelineSourceNodeData;
  }, []);

  // Spawn a pipeline_output node + connecting edge anchored to the
  // ORIGINATING node on the canvas (sourceNodeId), not the dataset
  // id behind it. For dataset nodes the two are the same; for
  // artifact nodes (transform_path / pipeline_join / pipeline_split)
  // the artifact's `outputDatasetId` doesn't have its own canvas
  // node — the artifact itself is the visual source of any
  // downstream edge. Using the node id directly is the only way to
  // keep the edge from being orphaned and to anchor the position
  // next to the actual artifact the user is operating on.
  const spawnOutputNode = useCallback((
    kind: PipelineOutputKind,
    sourceNodeId: string,
    datasetId: string,
    name?: string,
  ): string => {
    const sourceNode = nodesRef.current.find((n) => n.id === sourceNodeId);
    const anchor = sourceNode
      ? { x: sourceNode.position.x + 320, y: sourceNode.position.y }
      : { x: 600, y: 200 };
    // Walk away from the anchor until we hit empty space — keeps the
    // canvas legible when the user fans out multiple outputs off the
    // same source.
    const position = findFreePosition(anchor, nodesRef.current);
    const outputId = `output_${kind}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    // When the upstream is a split, the edge has to leave from the
    // specific branch handle ('matched' / 'unmatched'); single-output
    // nodes don't need a sourceHandle. Resolve via the shared lookup
    // so the wiring stays consistent with the artifact descriptors.
    const sourceMatch = findSourceNode(nodesRef.current, datasetId);
    // Leaf sources (model / media set) only have a schema-only row once
    // ensured — do it so the output's preview + deploy resolve the source.
    void ensureUpstreamRowIfNeeded(datasetId);
    const node: Node = {
      id: outputId,
      type: 'pipeline_output',
      position,
      data: {
        outputId,
        kind,
        name: name ?? makeDefaultOutputName(kind),
        sourceDatasetId: datasetId,
        status: 'pending',
      } satisfies PipelineOutputNodeData,
    };
    const edge: Edge = {
      id: `e_${sourceNodeId}_${outputId}`,
      source: sourceNodeId,
      target: outputId,
      sourceHandle: sourceMatch?.sourceHandle,
      type: 'pipelineEdge',
    };
    setNodes((prev) => [...prev, node]);
    setEdges((prev) => [...prev, edge]);
    // Drop the island after creation — the user came here to spawn
    // something, not to keep browsing the outputs menu. The detail
    // builder (object type / time series / etc.) opens on a
    // subsequent double-click of the canvas node, matching how
    // transform / split / join editors are reached.
    setHoverIslandOpenId(null);
    return outputId;
  }, [setNodes, setEdges, ensureUpstreamRowIfNeeded]);

  // Drop the chosen model as a node wired to the launching artifact.
  // The model node lives purely in spec.nodes (no DB row) — the 400ms
  // auto-save persists it. We resolve the source node from the anchor
  // dataset via findSourceNode so the input edge leaves the correct
  // (branch) handle, mirroring spawnOutputNode.
  const handleModelStart = useCallback(() => {
    const anchorDatasetId = modelSelect?.anchorDatasetId;
    const model = importableModels.find((m) => m.modelId === modelSelectChoice);
    if (!anchorDatasetId || !model) return;

    const src = findSourceNode(nodesRef.current, anchorDatasetId);
    const sourceNode = src?.node;
    const anchor = sourceNode
      ? { x: sourceNode.position.x + 320, y: sourceNode.position.y }
      : { x: 600, y: 200 };
    const position = findFreePosition(anchor, nodesRef.current);

    const modelNodeId = `model-${model.modelId}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
    const node: Node = {
      id: modelNodeId,
      type: 'model',
      position,
      data: {
        modelId: model.modelId,
        modelName: model.modelName,
        alias: model.alias,
        runId: null,
        errorMessage: null,
        // Stable output id from spawn — see PipelineModelNodeData. The
        // predictions datasets row is created under this id on deploy, so
        // downstream artifacts wire off the model before any deploy runs.
        producedDatasetId: crypto.randomUUID(),
      } satisfies PipelineModelNodeData,
    };
    setNodes((prev) => [...prev, node]);
    if (sourceNode) {
      const edge: Edge = {
        id: `e_${sourceNode.id}_${modelNodeId}`,
        source: sourceNode.id,
        target: modelNodeId,
        sourceHandle: src?.sourceHandle,
        type: 'pipelineEdge',
      };
      setEdges((prev) => [...prev, edge]);
    }
    setModelSelect(null);
  }, [modelSelect, modelSelectChoice, importableModels, setNodes, setEdges]);

  const pipelineActions = useMemo<PipelineActions>(() => ({
    openConfigureForSource: (sourceNodeId: string) => {
      const data = findSourceNodeData(sourceNodeId);
      if (!data) return;
      setAddDataInitialView('configure');
      setAddDataInitialIntegrationId(data.integrationId);
      setAddDataInitialCredentials(data.credentials ?? {});
      setAddDataInitialCredentialId(data.credentialId ?? null);
      setAddDataInitialSourceFileId(data.sourceFileId ?? null);
      setAddDataActiveSourceNodeId(sourceNodeId);
      setShowAddDataToNode(true);
    },
    openExploreForSource: (sourceNodeId: string) => {
      const data = findSourceNodeData(sourceNodeId);
      if (!data) return;
      setAddDataInitialView('explore');
      setAddDataInitialIntegrationId(data.integrationId);
      setAddDataInitialCredentials(data.credentials ?? {});
      setAddDataInitialCredentialId(data.credentialId ?? null);
      setAddDataInitialSourceFileId(data.sourceFileId ?? null);
      setAddDataActiveSourceNodeId(sourceNodeId);
      setShowAddDataToNode(true);
    },
    attachSourceConnection: (sourceNodeId: string, payload: SourceConnectionPayload) => {
      setNodes((prev) => prev.map((n) => {
        if (n.id !== sourceNodeId || n.type !== 'source') return n;
        return {
          ...n,
          data: {
            ...(n.data as PipelineSourceNodeData),
            credentialId: payload.credentialId,
            sourceFileId: payload.sourceFileId ?? undefined,
            credentials: payload.credentials,
          },
        };
      }));
    },
    openImportDataForSource: (sourceNodeId: string) => {
      const data = findSourceNodeData(sourceNodeId);
      if (!data) return;
      // The picker doesn't need a configured source to open — without a
      // credential there are simply no synced datasets to surface and the
      // user sees the empty-state. Configure happens through its own menu
      // entry.
      setSourceDataModal({
        nodeId: sourceNodeId,
        credentialId: data.credentialId ?? null,
        integrationName: data.integrationName,
      });
    },

    openTransformForDataset: (datasetId) => {
      // Fresh editor session for a brand-new transform_path. Always
      // starts with `[]` regardless of upstream — chained editors
      // (T2 over T1's output) get their own empty stack and only
      // re-open an existing snapshot via `openTransformPath`, which
      // reads `transform_paths.widget_snapshot` directly from BD.
      // Pre-marking the empty draft as "saved" prevents the auto-saver
      // from echoing it back on mount.
      void ensureUpstreamRowIfNeeded(datasetId);
      lastSavedSnapshotRef.current = '[]';
      dirtyRef.current = false;
      setEditingTransformPathId(null);
      setEditingWidgets([]);
      setTransformDatasetId(datasetId);
    },
    openSplitForDataset:     async (datasetId) => { await ensureUpstreamRowIfNeeded(datasetId); setSplitDatasetId(datasetId); },
    openJoinForDataset:      (entry) => { void ensureUpstreamRowIfNeeded(entry.id); setJoinMode({ left: entry }); },
    openOutputForDataset:    (_datasetId) => { /* TODO: open output builder */ },
    // Output-type creators — spawn a `pipeline_output` node + the
    // edge connecting it to the upstream dataset. The output node
    // shape is canvas-only for now (no separate DB table); the
    // pipeline's auto-save persists it as part of `spec.nodes` so
    // refreshes restore the artefact.
    createDatasetOutput:    (sourceNodeId, datasetId) => spawnOutputNode('dataset', sourceNodeId, datasetId),
    createObjectTypeOutput: (sourceNodeId, datasetId) => spawnOutputNode('object_type', sourceNodeId, datasetId),
    createModelForDataset:  (datasetId) => { void ensureUpstreamRowIfNeeded(datasetId); setHoverIslandOpenId(null); setModelSelect({ anchorDatasetId: datasetId }); },
    explainForDataset:      () => { setHoverIslandOpenId(null); setExplainOpen(true); },
    editManualTable:        (manualNodeId) => { setHoverIslandOpenId(null); setEditingManualNodeId(manualNodeId); setShowManualTable(true); },
    openObjectTypeBuilder: (outputNodeId) => {
      const n = nodesRef.current.find((node) => node.id === outputNodeId);
      if (!n || n.type !== 'pipeline_output') return;
      const d = n.data as PipelineOutputNodeData;
      if (d.kind !== 'object_type') return;
      setObjectTypeBuilder({
        outputNodeId,
        sourceDatasetId: d.sourceDatasetId,
        initialName: d.name,
      });
    },
    openOutputDetail: (outputId) => {
      // Make the panel visible if it isn't, then route it to the
      // matching card. Both state slices live up here so the panel
      // re-mounts with the right selection on first render.
      setActiveRailPanel('outputs');
      setSelectedOutputId(outputId);
    },
    // Phase D — open the editor for an existing transform_path. Loads
    // the persisted snapshot + binds editingTransformPathId so Apply
    // re-runs in place against the same TP id (and the same output
    // dataset_id, preserving downstream edges).
    openTransformPath: async (transformPathId) => {
      try {
        const r = await fetch(`/api/transform-paths/${transformPathId}`, { cache: 'no-store' });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const j: { transformPath: TransformPathRow } = await r.json();
        const tp = j.transformPath;
        if (!tp) return;
        const loaded = Array.isArray(tp.widget_snapshot) ? tp.widget_snapshot : [];
        // Pre-mark the loaded snapshot as "saved" — exactly what's
        // on the server right now — so the auto-saver doesn't echo
        // it back as a wasted PATCH on mount.
        lastSavedSnapshotRef.current = JSON.stringify(loaded);
        dirtyRef.current = false;
        setEditingTransformPathId(tp.id);
        setEditingWidgets(loaded);
        setTransformDatasetId(tp.source_dataset_id);
      } catch (err) {
        console.error('[PipelineCanvas] openTransformPath failed:', err);
      }
    },

    // Pipeline Joins MVP — re-open an existing join transform_path.
    // The join builder owns its own re-hydration (fetches the row and
    // parses widget_snapshot as a JoinSpec), so here we just resolve
    // display strings for the two sides and hand the id through.
    openJoin: async (transformPathId) => {
      try {
        const r = await fetch(`/api/transform-paths/${transformPathId}`, { cache: 'no-store' });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const j: { transformPath: TransformPathRow } = await r.json();
        const tp = j.transformPath;
        if (!tp || !tp.source_dataset_right) return;

        // Prefer the on-canvas display (already formatted) — fall back
        // to the raw uuid if the source dataset isn't on the canvas
        // (user might have hidden it). The builder still works, just
        // shows the uuid in the chip until the user adds the node back.
        const displayFor = (datasetId: string): string => {
          for (const n of nodesRef.current ?? []) {
            if (n.type !== 'dataset') continue;
            const data = n.data as PipelineDatasetNodeData | undefined;
            if (data?.datasetId === datasetId) {
              return data.schema ? `"${data.schema}"."${data.table}"` : data.table;
            }
          }
          return datasetId;
        };

        setJoinView({
          left:  { id: tp.source_dataset_id,    display: displayFor(tp.source_dataset_id) },
          right: { id: tp.source_dataset_right, display: displayFor(tp.source_dataset_right) },
          existingTransformPathId: tp.id,
        });
      } catch (err) {
        console.error('[PipelineCanvas] openJoin failed:', err);
      }
    },

    // Open the model-inputs editor. Resolves the upstream input dataset
    // by walking the edge wired into the model's target handle back to
    // its source node's output dataset (dataset / transform / join /
    // split branch), then hands the node's persisted mappings + model
    // identity to PipelineModelInputsView.
    openModelInputs: (modelNodeId) => {
      const modelNode = nodesRef.current.find((n) => n.id === modelNodeId);
      if (!modelNode || modelNode.type !== 'model') return;
      const md = modelNode.data as PipelineModelNodeData;

      // Resolve the upstream output dataset wired into the model's input
      // handle (shared resolver — also feeds the canvas-wide schema cache).
      const inputDatasetId = resolveModelUpstreamDatasetId(
        modelNodeId,
        nodesRef.current,
        edgesRef.current,
      );

      setModelInputsView({
        modelNodeId,
        modelId: md.modelId,
        modelName: md.modelName,
        alias: md.alias ?? null,
        inputDatasetId,
        initialMappings: md.inputMappings ?? {},
      });
    },
  }), [findSourceNodeData, setNodes, spawnOutputNode, ensureUpstreamRowIfNeeded]);

  const initialSpecRef = useRef(initialSpec);
  const skipFirstSaveRef = useRef(true);
  // Refs kept in sync with the latest nodes/edges + a "dirty" flag so the
  // unmount / beforeunload handlers below can flush the most recent state
  // even if the debounced save hasn't fired yet.
  const latestNodesRef = useRef(nodes);
  const latestEdgesRef = useRef(edges);
  const pendingSaveRef = useRef(false);
  // Refs to the autosave timer + abort controller so an imperative
  // caller (e.g. the deploy panel's "Save and deploy" handler) can
  // cancel the 400ms debounce and force the PATCH to fire NOW. Stored
  // as refs (not state) because we never want to re-render on these
  // — only the autosave effect writes, only `flushPendingSave` reads.
  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autosaveControllerRef = useRef<AbortController | null>(null);
  // Tracks the last node array we actually persisted, sanitized. Lets the
  // auto-save effect skip purely-ephemeral changes (selection toggles,
  // drag flags, measured rects) that don't alter the saved spec.
  const lastSavedNodesRef = useRef<FlowNode[]>(serializeNodesForSave(initialSpec.nodes ?? []));
  useEffect(() => { latestNodesRef.current = nodes; }, [nodes]);
  useEffect(() => { latestEdgesRef.current = edges; }, [edges]);
  // Imported-models set persists in spec.importedModels alongside
  // nodes/edges; these refs let the auto-save + flush detect changes and
  // ship the set even when nodes are otherwise unchanged (importing a
  // model doesn't touch the node array until it's dropped on Start).
  const latestImportedModelsRef = useRef(importableModels);
  useEffect(() => { latestImportedModelsRef.current = importableModels; }, [importableModels]);
  const lastSavedImportedModelsRef = useRef<string>(JSON.stringify(initialSpec.importedModels ?? []));
  // File-tree overlay rides the same persistence path as importedModels.
  const latestFileTreeRef = useRef(fileTree);
  useEffect(() => { latestFileTreeRef.current = fileTree; }, [fileTree]);
  const lastSavedFileTreeRef = useRef<string>(JSON.stringify(initialSpec.fileTree ?? EMPTY_FILE_TREE));
  // Legend color groups ride the same persistence path too.
  const latestColorGroupsRef = useRef(colorGroups);
  useEffect(() => { latestColorGroupsRef.current = colorGroups; }, [colorGroups]);
  const lastSavedColorGroupsRef = useRef<string>(JSON.stringify(initialSpec.colorGroups ?? []));
  const latestHiddenNodeIdsRef = useRef(hiddenNodeIds);
  useEffect(() => { latestHiddenNodeIdsRef.current = hiddenNodeIds; }, [hiddenNodeIds]);
  const lastSavedHiddenNodeIdsRef = useRef<string>(JSON.stringify(initialSpec.hiddenNodeIds ?? []));
  const latestCheckpointNodeIdsRef = useRef(checkpointNodeIds);
  useEffect(() => { latestCheckpointNodeIdsRef.current = checkpointNodeIds; }, [checkpointNodeIds]);
  const lastSavedCheckpointNodeIdsRef = useRef<string>(JSON.stringify(initialSpec.checkpointNodeIds ?? []));
  const latestCheckpointStrategiesRef = useRef(checkpointStrategies);
  useEffect(() => { latestCheckpointStrategiesRef.current = checkpointStrategies; }, [checkpointStrategies]);
  const lastSavedCheckpointStrategiesRef = useRef<string>(JSON.stringify(initialSpec.checkpointStrategies ?? {}));

  const existingDatasetIds = useMemo(
    () => nodes.flatMap((n) => {
      if (n.type === 'dataset') return [n.id];
      // An imported media set / unstructured node already on the canvas excludes
      // its backing dataset (= producedDatasetId, matched against a candidate's
      // sourceId in the picker) so it can't be added twice.
      if (n.type === 'media_set') {
        const pid = (n.data as PipelineMediaSetNodeData | undefined)?.producedDatasetId;
        return pid ? [pid] : [];
      }
      return [];
    }),
    [nodes],
  );

  const handleAddSourceNode = useCallback((integration: IntegrationDefinition) => {
    const id = `src_${integration.id}_${Date.now().toString(36)}`;
    const stamp = new Date().toLocaleString('en-US', {
      weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
      hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true,
    });
    const connectorName = `New ${integration.name} connector (${stamp})`;
    setNodes((prev) => {
      const sourceCount = prev.filter((n) => n.type === 'source').length;
      const node: Node = {
        id,
        type: 'source',
        position: { x: 120, y: 120 + sourceCount * 100 },
        data: {
          integrationId: integration.id,
          integrationName: integration.name,
          logo: integration.logo,
          connectorName,
        },
      };
      return [...prev, node];
    });
  }, [setNodes]);

  // Build a canvas node for an IMPORTED media set / unstructured dataset — the
  // SAME first-class artifact kind the upload-from-computer flow spawns
  // (type:'media_set', discriminated by data.kind), but reading its EXISTING
  // backing dataset. Fetches the manifest so the node carries real items + image
  // thumbnails, and points producedDatasetId at the real dataset (marked
  // `imported` so the canvas never re-materialises or cleans it up).
  const buildImportedFileBackedNode = useCallback(async (
    d: SelectedDataset,
  ): Promise<{ node: Node; preview: Array<{ name: string; size: number; type: string; url?: string }> | null } | null> => {
    const datasetId = d.datasetId;
    if (!datasetId) return null;
    let record: any = null;
    let rows: Array<{ data: any }> = [];
    try {
      const r = await fetch(`/api/datasets?datasetId=${encodeURIComponent(datasetId)}&rows=true&pageSize=500`);
      if (r.ok) { const j = await r.json(); record = j.dataset ?? null; rows = Array.isArray(j.rows) ? j.rows : []; }
    } catch { /* best-effort: the node still spawns from metadata */ }

    const items: Array<{ name: string; size: number; type: string }> = [];
    const preview: Array<{ name: string; size: number; type: string; url?: string }> = [];
    for (const row of rows) {
      const rd = row?.data ?? {};
      const path = typeof rd.path === 'string' ? rd.path : '';
      if (!path) continue; // skip non-file rows (e.g. schema-applied data rows)
      let bytes = 0;
      let mime = 'application/octet-stream';
      try {
        const ref = typeof rd.media_reference === 'string' ? JSON.parse(rd.media_reference) : rd.media_reference;
        bytes = Number(ref?.bytes) || 0;
        mime = ref?.mimeType || mime;
      } catch { /* defaults */ }
      items.push({ name: path, size: bytes, type: mime });
      preview.push({
        name: path, size: bytes, type: mime,
        url: mime.startsWith('image/') && rd.media_item_rid
          ? `/api/projects/media-set/item?datasetId=${encodeURIComponent(datasetId)}&rid=${encodeURIComponent(String(rd.media_item_rid))}`
          : undefined,
      });
    }

    const createdAt = (record?.created_at as string | undefined) || new Date().toISOString();
    const schemaApplied = record?.content_type === 'table';
    const nodeData: PipelineMediaSetNodeData = d.type === 'media_set'
      ? {
          name: d.name, kind: 'media_set', imported: true,
          schemaLabel: d.metadata?.schema_label as string | undefined,
          multimodal: !!d.metadata?.multimodal,
          items, createdAt, producedDatasetId: datasetId,
        }
      : {
          name: d.name, kind: 'unstructured', imported: true,
          schema: schemaApplied && Array.isArray(record?.schema)
            ? record.schema.map((c: any) => ({ name: c.name, type: c.type, nullable: c.nullable ?? true }))
            : undefined,
          items, createdAt, producedDatasetId: datasetId,
        };
    return {
      node: { id: `media_set-${crypto.randomUUID()}`, type: 'media_set', position: { x: 0, y: 0 }, data: nodeData } as Node,
      preview: preview.length ? preview : null,
    };
  }, []);

  const handleAddDatasets = useCallback(async (datasets: SelectedDataset[]) => {
    if (datasets.length === 0) { setShowAddData(false); return; }
    setShowAddData(false);
    const baseX = 120;
    const baseY = 120;
    const stride = 110;

    // media set / unstructured dataset adopt their OWN artifact kind (a media_set
    // node) reading their existing backing dataset; everything else is a plain
    // dataset source node.
    const built = await Promise.all(datasets.map(async (d) => {
      if (d.type === 'media_set' || d.type === 'unstructured_dataset') {
        return await buildImportedFileBackedNode(d);
      }
      const { schema, table } = parseDatasetName(d.name);
      const node: Node = {
        id: d.id,
        type: 'dataset',
        position: { x: 0, y: 0 },
        data: {
          schema,
          table,
          columnCount: d.columnCount,
          datasetId: d.datasetId,
          sourceId: d.sourceId,
          ...(isIntermediateMetadata(d.metadata) ? { intermediate: true } : {}),
        },
      };
      return { node, preview: null as Array<{ name: string; size: number; type: string; url?: string }> | null };
    }));

    const valid = built.filter(Boolean) as Array<{ node: Node; preview: Array<{ name: string; size: number; type: string; url?: string }> | null }>;
    if (valid.length === 0) return;
    setNodes((prev) => {
      const startIndex = prev.length;
      const additions = valid.map((b, i) => ({
        ...b.node,
        position: { x: baseX, y: baseY + (startIndex + i) * stride },
      }));
      return [...prev, ...additions];
    });
    // Seed session thumbnails for imported media sets, now that the nodes exist.
    for (const b of valid) { if (b.preview) setMediaSetPreview(b.node.id, b.preview); }
  }, [setNodes, buildImportedFileBackedNode]);

  // Rebuild a transform_path / join artifact server-side and place it on
  // the canvas: POST create → PATCH the widget snapshot → re-fetch the
  // fresh row → upsert. The upsert wires the node to whatever currently
  // produces `sourceDatasetId` (its parent) and leaves it unconnected
  // when no such node is on the canvas — which is exactly the behaviour
  // both Paste and Duplicate want. Shared by both.
  const rebuildArtifact = useCallback(async (
    sourceDatasetId: string,
    rightDatasetId: string | null,
    snapshot: WidgetState[] | JoinSpec,
  ): Promise<void> => {
    const r = await fetch(`/api/pipelines/${pipeline.id}/transform-paths`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(rightDatasetId ? { sourceDatasetId, rightDatasetId } : { sourceDatasetId }),
    });
    if (!r.ok) {
      const b = await r.json().catch(() => ({}));
      throw new Error(b?.error === 'dataset_not_found' ? 'source dataset not found' : (b?.message || `HTTP ${r.status}`));
    }
    const { transformPath } = (await r.json()) as { transformPath: TransformPathRow };
    const p = await fetch(`/api/transform-paths/${transformPath.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ widgetSnapshot: snapshot }),
    });
    if (!p.ok) {
      const b = await p.json().catch(() => ({}));
      throw new Error(b?.message || `save HTTP ${p.status}`);
    }
    const fresh = await transformPathArtifact.fetchOne(transformPath.id);
    if (fresh) transformPathSync.upsert(fresh);
  }, [pipeline.id, transformPathSync]);

  // Paste ▸ import — the flyout already validated the format and handed
  // us a parsed import (a copy envelope or dataset RIDs). Two halves:
  //   1. Datasets: explicit refs (RIDs / datasetNodes) + every operator
  //      cluster's upstream are resolved and added as canvas nodes.
  //   2. Operators: each transform_path / join cluster is rebuilt as a
  //      real artifact (POST create → PATCH widget_snapshot → upsert),
  //      landing wired to its (now present) source. Split / model /
  //      source / output reconstruction is the remaining gap.
  const handlePasteImport = useCallback(async (imp: ClipboardImport) => {
    const ridToId = (rid: string): string | null => rid.match(DATASET_RID_RE)?.[1] ?? null;
    const clusters = imp.kind === 'payload' ? (imp.payload.clusters ?? []) : [];
    const payload = imp.kind === 'payload' ? imp.payload : null;

    // ── 1. Datasets to ensure on the canvas: explicit refs + every
    //       cluster's upstream sources (so a pasted transform connects).
    const wantIds = new Set<string>(imp.datasets.map((d) => d.datasetId));
    for (const c of clusters) {
      for (const rid of c.sourceRids ?? []) {
        const id = ridToId(rid);
        if (id) wantIds.add(id);
      }
    }

    const present = new Set(
      nodesRef.current
        .filter((n) => n.type === 'dataset')
        .map((n) => (n.data as { datasetId?: string } | undefined)?.datasetId)
        .filter(Boolean) as string[],
    );
    const toResolve = [...wantIds].filter((id) => !present.has(id));

    let datasetsAdded = 0;
    let datasetsMissing = 0;
    if (toResolve.length > 0) {
      const rows = await Promise.all(toResolve.map(async (id) => {
        try {
          const res = await fetch(`/api/datasets?datasetId=${encodeURIComponent(id)}`, { cache: 'no-store' });
          if (!res.ok) return null;
          const j = (await res.json()) as {
            dataset?: { id: string; file_id?: string; name?: string; column_count?: number | null; source_id?: string | null };
          };
          return j.dataset ?? null;
        } catch {
          return null;
        }
      }));

      // Read mode carried by a copy envelope (datasetNodes[].defaultReadMode),
      // keyed by datasets.id — restored onto the pasted node so copy/paste
      // preserves the input's computation mode. Absent for bare-RID pastes.
      const readModeById = new Map(
        imp.datasets.filter((r) => r.readMode).map((r) => [r.datasetId, r.readMode!]),
      );
      const baseCount = nodesRef.current.length;
      const newNodes: Node[] = [];
      rows.forEach((ds, i) => {
        if (!ds) { datasetsMissing += 1; return; }
        const { schema, table } = parseDatasetName(ds.name ?? 'dataset');
        const readMode = readModeById.get(ds.id);
        newNodes.push({
          // file_id is the canonical dataset node id (matches the Add-data
          // flow); fall back to datasets.id when a row predates file_id.
          id: ds.file_id ?? ds.id,
          type: 'dataset',
          position: { x: 120, y: 120 + (baseCount + i) * 110 },
          data: {
            schema,
            table,
            columnCount: typeof ds.column_count === 'number' ? ds.column_count : undefined,
            datasetId: ds.id,
            sourceId: ds.source_id ?? undefined,
            ...(readMode ? { defaultReadMode: readMode } : {}),
          },
        });
      });
      datasetsAdded = newNodes.length;
      // Commit dataset nodes BEFORE rebuilding operators — the operator
      // upserts (below) read nodesRef to wire their source edge, and the
      // awaited POSTs give React time to flush this state first.
      if (newNodes.length > 0) setNodes((prev) => [...prev, ...newNodes]);
    }

    // ── 2. Rebuild operator clusters (transform_path / join). ──
    let opsBuilt = 0;
    const opsErrors: string[] = [];
    for (const c of clusters) {
      const sourceId = ridToId(c.sourceRids?.[0] ?? '');
      if (!sourceId) { opsErrors.push(`${c.name}: missing source`); continue; }
      if (c.kind === 'split') { opsErrors.push(`${c.name}: splits can't be pasted yet`); continue; }
      try {
        if (c.kind === 'join') {
          const rightId = ridToId(c.sourceRids?.[1] ?? '');
          if (!rightId) { opsErrors.push(`${c.name}: missing right source`); continue; }
          const t = payload!.instantiatedTransforms.find((it) => payload!.transformIdToClusterId[it.id] === c.id);
          await rebuildArtifact(sourceId, rightId, (t?.arguments ?? null) as JoinSpec);
        } else {
          const widgets: WidgetState[] = payload!.instantiatedTransforms
            .filter((it) => payload!.transformIdToClusterId[it.id] === c.id)
            .map((it) => ({
              id: it.id,
              type: it.transformId,
              params: (it.arguments ?? {}) as WidgetState['params'],
              applied: it.applied ?? false,
            }));
          await rebuildArtifact(sourceId, null, widgets);
        }
        opsBuilt += 1;
      } catch (e: any) {
        opsErrors.push(`${c.name}: ${e?.message ?? 'failed'}`);
      }
    }

    // ── 3. Summary toast. ──
    // Unsupported-artifact-only payload (model / source / output / split
    // with nothing else to show for it).
    if (datasetsAdded === 0 && datasetsMissing === 0 && opsBuilt === 0 && opsErrors.length === 0) {
      if (imp.datasets.length > 0) toast.message('Already on the canvas.');
      else toast.message('Pasting this artifact type isn’t supported yet.');
      return;
    }

    const parts: string[] = [];
    if (opsBuilt > 0) parts.push(`${opsBuilt} transform${opsBuilt > 1 ? 's' : ''}`);
    if (datasetsAdded > 0) parts.push(`${datasetsAdded} dataset${datasetsAdded > 1 ? 's' : ''}`);
    const hadFailure = datasetsMissing > 0 || opsErrors.length > 0;

    if (parts.length > 0) {
      const tail = hadFailure
        ? `; couldn’t import ${[
            datasetsMissing > 0 ? `${datasetsMissing} dataset${datasetsMissing > 1 ? 's' : ''}` : '',
            ...opsErrors,
          ].filter(Boolean).join(', ')}`
        : '';
      toast[hadFailure ? 'warning' : 'success'](`Imported ${parts.join(' + ')}${tail}.`);
    } else {
      toast.error(`Couldn’t import — ${[...(datasetsMissing > 0 ? ['datasets unresolved'] : []), ...opsErrors].join(', ')}.`);
    }
  }, [setNodes, rebuildArtifact]);

  // Duplicate ▸ — clone the right-clicked artifact, wired to the SAME
  // parent the original is connected to (via its incoming edge), or
  // left loose when the original has no parent on the canvas. Datasets
  // and source connectors are intentionally excluded (the menu disables
  // them). Joins can't be cloned — the DB enforces one join per dataset
  // pair per pipeline — and splits are deferred.
  const handleDuplicateNode = useCallback(async (node: Node) => {
    // Server artifacts: rebuild a twin off the same source. The shared
    // rebuilder wires it to the existing parent (or leaves it loose),
    // matching the original's connectivity.
    if (node.type === 'transform_path') {
      const d = node.data as PipelineTransformPathNodeData;
      try {
        await rebuildArtifact(d.sourceDatasetId, null, d.widgetSnapshot ?? []);
        toast.success('Transform duplicated.');
      } catch (e: any) {
        toast.error(`Couldn’t duplicate — ${e?.message ?? 'failed'}.`);
      }
      return;
    }

    // spec.nodes artifacts (model / output): clone the node with a fresh
    // identity and replicate its incoming edges so the twin hangs off the
    // same source. No server row — the 400ms auto-save persists it.
    if (node.type === 'model' || node.type === 'pipeline_output') {
      const position = findFreePosition(
        { x: node.position.x + 40, y: node.position.y + 40 },
        nodesRef.current,
      );
      let id: string;
      let data: Record<string, unknown>;
      if (node.type === 'model') {
        id = `model-${(node.data as PipelineModelNodeData).modelId}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
        // Fresh predictions-output id; everything else (mappings, alias) rides along.
        data = { ...(node.data as PipelineModelNodeData), producedDatasetId: crypto.randomUUID() };
      } else {
        const od = node.data as PipelineOutputNodeData;
        id = `output_${od.kind}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        // Reset deploy-time identity/state — the twin hasn't been built yet.
        data = {
          ...od,
          outputId: id,
          name: `${od.name} copy`,
          status: 'pending',
          producedDatasetId: null,
          producedObjectTypeId: null,
          deployedAt: null,
          buildState: null,
        };
      }
      const twin: Node = { ...node, id, position, selected: false, data };
      const inEdges = edgesRef.current.filter((e) => e.target === node.id);
      const newEdges: Edge[] = inEdges.map((e) => ({
        ...e,
        id: `e_${e.source}_${id}${e.targetHandle ? `_${e.targetHandle}` : ''}`,
        target: id,
        selected: false,
      }));
      setNodes((prev) => [...prev, twin]);
      if (newEdges.length > 0) setEdges((prev) => [...prev, ...newEdges]);
      toast.success(`${node.type === 'model' ? 'Model' : 'Output'} duplicated.`);
      return;
    }

    if (node.type === 'pipeline_join') {
      toast.message('A join is unique per dataset pair — it can’t be duplicated.');
      return;
    }
    if (node.type === 'pipeline_split') {
      toast.message('Duplicating splits isn’t supported yet.');
      return;
    }
    // dataset / source fall through — the menu disables Duplicate for them.
  }, [rebuildArtifact, setNodes, setEdges]);

  // Dataset ▸ Read mode — persist the requested computation mode on the
  // node. Rides the spec autosave to pipelines.spec (JSONB), so it
  // survives refresh. Snapshot is the default; we drop the field when
  // snapshot is chosen to keep specs lean (resolveReadMode treats a
  // missing value as snapshot). The EFFECTIVE mode (whether incremental
  // actually runs) is resolved against the input's transactions at
  // render/build time — see lib/pipelines/readMode.ts.
  const setNodeReadMode = useCallback((nodeId: string, mode: ReadMode) => {
    setNodes((prev) => prev.map((n) => {
      if (n.id !== nodeId || (n.type !== 'dataset' && n.type !== 'media_set')) return n;
      const data = { ...(n.data as PipelineDatasetNodeData) };
      if (mode === 'snapshot') delete (data as { defaultReadMode?: ReadMode }).defaultReadMode;
      else data.defaultReadMode = mode;
      return { ...n, data };
    }));
  }, [setNodes]);

  // Spawn the media-set artifact for the Data Connection "Subir datos
  // estáticos" upload. UI only — the node carries the chosen schema summary;
  // materialising the actual files into the artifact is a follow-up.
  const spawnMediaSetNode = useCallback((payload: { files: File[]; schemaLabel: string; multimodal: boolean }) => {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const name = `Media set - ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
    const position = findFreePosition({ x: 280, y: 160 }, nodesRef.current);
    const nodeId = `media_set-${crypto.randomUUID()}`;
    const items = payload.files.map((f) => ({ name: f.name, size: f.size, type: f.type }));
    // Session-scoped thumbnails for the "Display media" view (real images
    // until reload; the bytes don't ride the spec).
    setMediaSetPreview(nodeId, payload.files.map((f) => ({
      name: f.name, size: f.size, type: f.type,
      url: f.type.startsWith('image/') ? URL.createObjectURL(f) : undefined,
    })));
    const node = {
      id: nodeId,
      type: 'media_set',
      position,
      data: {
        name,
        kind: 'media_set',
        schemaLabel: payload.schemaLabel,
        multimodal: payload.multimodal,
        items,
        createdAt: d.toISOString(),
        producedDatasetId: crypto.randomUUID(),
      },
    };
    setNodes((prev) => [...prev, node]);
  }, [setNodes]);

  // "Upload to a new unstructured dataset" — spawns the SAME upload node type
  // but rendered as a (grey, not-first-class) dataset artifact. Its schema is
  // whatever the file carries (CSV/TSV header) or "No schema" for a photo /
  // binary. Async: we parse the header before placing the node.
  const spawnUnstructuredDatasetNode = useCallback(async (payload: { files: File[] }) => {
    const schema = await detectUnstructuredSchema(payload.files[0]);
    const now = new Date();
    const name = `dataset-${now.toISOString()}`;
    const position = findFreePosition({ x: 280, y: 160 }, nodesRef.current);
    const nodeId = `media_set-${crypto.randomUUID()}`;
    const items = payload.files.map((f) => ({ name: f.name, size: f.size, type: f.type }));
    setMediaSetPreview(nodeId, payload.files.map((f) => ({
      name: f.name, size: f.size, type: f.type,
      url: f.type.startsWith('image/') ? URL.createObjectURL(f) : undefined,
    })));
    const node = {
      id: nodeId,
      type: 'media_set',
      position,
      data: {
        name,
        kind: 'unstructured',
        schema: schema ?? undefined,
        items,
        createdAt: now.toISOString(),
        producedDatasetId: crypto.randomUUID(),
      },
    };
    setNodes((prev) => [...prev, node]);
  }, [setNodes]);

  // "Enter data manually" — Apply spawns a DELIBERATE, first-class dataset
  // artifact (kind='manual') carrying the user-defined schema + typed rows,
  // and persists it (schema + rows) via the manual-table endpoint so it's a
  // real dataset read downstream by the standard source CTE. Rows also ride in
  // data.manualRows for the instant bottom-panel preview.
  const spawnManualTableNode = useCallback((table: ManualTableResult) => {
    // Base types kept verbatim ('String'/'Integer'/…) so downstream SQL_CAST resolves.
    const schema = table.columns.map((c) => ({ name: c.name, type: c.type, nullable: true }));
    const manualRows = table.rows.map((r) => {
      const o: Record<string, string> = {};
      table.columns.forEach((c) => { o[c.name] = r[c.id] ?? ''; });
      return o;
    });
    const producedDatasetId = crypto.randomUUID();
    const nodeId = `media_set-${crypto.randomUUID()}`;
    const position = findFreePosition({ x: 280, y: 160 }, nodesRef.current);
    const node = {
      id: nodeId,
      type: 'media_set',
      position,
      data: {
        name: table.name,
        kind: 'manual',
        schema,
        manualRows,
        createdAt: new Date().toISOString(),
        producedDatasetId,
      },
    };
    setNodes((prev) => [...prev, node]);
    // Persist the artifact (schema + the authored rows) — fire-and-forget; the
    // node stands on the canvas regardless and re-Apply (Edit) re-writes it.
    void fetch(`/api/pipelines/${pipeline.id}/manual-table`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ producedDatasetId, manualNodeId: nodeId, name: table.name, schema, rows: manualRows }),
    }).catch(() => { /* persistence retried on next Apply */ });
  }, [setNodes, pipeline.id]);

  // Edit flow — re-hydrate the editor from an existing manual node's data
  // (schema → columns with session-local ids, manualRows → id-keyed rows).
  const manualInitialFor = useCallback((nodeId: string): ManualTableResult | undefined => {
    const node = nodesRef.current.find((n) => n.id === nodeId);
    const d = node?.data as PipelineMediaSetNodeData | undefined;
    if (!d) return undefined;
    const schema = d.schema ?? [];
    const columns = schema.map((c, i) => ({ id: `seed-${i}`, name: c.name, type: c.type }));
    const rows = (d.manualRows ?? []).map((r) => {
      const o: Record<string, string> = {};
      schema.forEach((c, i) => { o[`seed-${i}`] = r[c.name] ?? ''; });
      return o;
    });
    return { name: d.name, description: '', columns, rows };
  }, []);

  // Apply from the EDIT flow — update the node's schema/rows in place (keeping
  // its producedDatasetId) and re-persist (the endpoint is idempotent under it).
  const updateManualTableNode = useCallback((nodeId: string, table: ManualTableResult) => {
    const node = nodesRef.current.find((n) => n.id === nodeId);
    const producedDatasetId = (node?.data as PipelineMediaSetNodeData | undefined)?.producedDatasetId;
    const schema = table.columns.map((c) => ({ name: c.name, type: c.type, nullable: true }));
    const manualRows = table.rows.map((r) => {
      const o: Record<string, string> = {};
      table.columns.forEach((c) => { o[c.name] = r[c.id] ?? ''; });
      return o;
    });
    setNodes((prev) => prev.map((n) => (
      n.id === nodeId
        ? { ...n, data: { ...(n.data as object), name: table.name, schema, manualRows } }
        : n
    )));
    if (!producedDatasetId) return;
    void fetch(`/api/pipelines/${pipeline.id}/manual-table`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ producedDatasetId, manualNodeId: nodeId, name: table.name, schema, rows: manualRows }),
    }).catch(() => { /* persistence retried on next Apply */ });
  }, [setNodes, pipeline.id]);

  const onConnect = useCallback(
    (params: Connection) => {
      setEdges((es) => {
        // Split branch swap: a Split node exposes two source handles
        // (`matched` / `unmatched`). The DAG convention is that any
        // downstream node consumes EXACTLY ONE branch — feeding both
        // branches into the same target would be a semantic dupe. So
        // when the user drags the other handle into a target that's
        // already wired from this same Split, treat the drag as a
        // branch switch: drop the old edge, keep the new one. The
        // drag IS the affirmative choice — no modal, no prompt.
        const isSplitSource = params.source?.startsWith('pipeline_split_');
        const next = isSplitSource && params.source && params.target
          ? es.filter(
              (e) => !(
                e.source === params.source &&
                e.target === params.target &&
                e.sourceHandle !== params.sourceHandle
              ),
            )
          : es;
        return addEdge({ ...params, animated: false }, next);
      });
    },
    [setEdges],
  );

  // ── Right-click context menu on a node ────────────────
  const handleNodeContextMenu = useCallback((event: React.MouseEvent, node: Node) => {
    event.preventDefault();
    setContextMenu({ nodeId: node.id, kind: node.type ?? '', position: { x: event.clientX, y: event.clientY } });
  }, []);

  // Remove a node from the canvas. For artifact-derived nodes
  // (`transform_path`, `pipeline_join`) the DB row is the source of
  // truth — removing only from local state would let the next
  // hydrate via `useArtifactSync.fetchAll` re-add the node, so the
  // delete wouldn't persist across refresh. We mirror the
  // transformations Apply path: optimistic local removal, then
  // DELETE `/api/transform-paths/<id>` against the row, and restore
  // the node + its edges if the API call fails.
  // Non-artifact nodes (dataset / source) live only in the persisted
  // `pipeline.spec`, so the local removal + the debounced auto-save
  // is enough to persist them.
  //
  // Pipeline_output nodes with a DEPLOYED artifact cascade further:
  // the produced dataset / object_type lives in its own DB row +
  // owns user-visible state (rows / objects), so silent removal
  // would orphan it in the Files tab. We prompt the user, fire the
  // existing artifact-DELETE endpoint, and roll back the optimistic
  // node removal on failure — same pattern as the transform_path
  // cleanup below.
  const handleRemoveNode = useCallback(async (nodeId: string) => {
    const node = (nodesRef.current ?? []).find((n) => n.id === nodeId);
    if (!node) return;

    // ── Pipeline_output cascade gate ────────────────────────────
    // Inferred descriptor is `null` for un-deployed outputs (no
    // produced id stamped yet) — those need no cascade, the canvas
    // auto-save handles spec.nodes removal on its own. For deployed
    // outputs, confirm with the user before tearing down the
    // dataset / object_type they can see in the Files tab.
    let producedArtifact: ProducedArtifactDescriptor | null = null;
    if (node.type === 'pipeline_output') {
      producedArtifact = inferProducedArtifact(
        node.data as Parameters<typeof inferProducedArtifact>[0],
      );
      if (producedArtifact) {
        const outputName = (node.data as { name?: string })?.name ?? 'this output';
        const confirmed = window.confirm(
          deletionConfirmMessage(producedArtifact, outputName),
        );
        if (!confirmed) return;
      }
    } else if (node.type === 'model') {
      // A model's predictions dataset (producedDatasetId) is a real
      // datasets row once it's been materialised — at deploy (deployedAt
      // stamped) or design-time (ensured this session for a DB-backed
      // downstream). Clean it up like an output so it doesn't orphan in
      // Files. Guard on evidence the row exists: a blind DELETE of a
      // never-materialised id would 404 → wrongly roll back the removal.
      const md = node.data as PipelineModelNodeData & { deployedAt?: string };
      const producedId = md?.producedDatasetId;
      const materialised = !!producedId && (
        !!md.deployedAt
        || [...ensuredUpstreamRowsRef.current].some((k) => k.startsWith(`${producedId}:`))
      );
      if (producedId && materialised) {
        producedArtifact = { kind: 'dataset', id: producedId };
        const confirmed = window.confirm(
          deletionConfirmMessage(producedArtifact, md.modelName || 'this model'),
        );
        if (!confirmed) return;
      }
    } else if (node.type === 'media_set') {
      // The media set's schema-only row (producedDatasetId) becomes a real
      // datasets row once ensured this session for a DB-backed downstream.
      // It's internal, browse-hidden scaffolding (INTERMEDIATE_SERVICES) with
      // no user-visible rows — clean it up silently so it doesn't orphan in
      // Files, no confirm needed.
      const d = node.data as PipelineMediaSetNodeData;
      const producedId = d?.producedDatasetId;
      const materialised = !!producedId
        && [...ensuredUpstreamRowsRef.current].some((k) => k.startsWith(`${producedId}:`));
      if (producedId && materialised) producedArtifact = { kind: 'dataset', id: producedId };
    }

    // Resolve which transform_paths rows back this node. Single-row
    // artifacts (transform_path / pipeline_join) carry one
    // `transformPathId`; pipeline_split lives as a sibling pair under
    // one synthetic node, so we fire a DELETE per branch row so the
    // refresh-side rehydration (which reads transform_paths.* and
    // re-spawns nodes by `output_branch`) doesn't bring it back.
    const data = (node.data ?? {}) as {
      transformPathId?: string;
      matchedTransformPathId?: string;
      unmatchedTransformPathId?: string;
    };
    const tpIds: string[] = [];
    if (node.type === 'transform_path' || node.type === 'pipeline_join') {
      if (data.transformPathId) tpIds.push(data.transformPathId);
    } else if (node.type === 'pipeline_split') {
      if (data.matchedTransformPathId)   tpIds.push(data.matchedTransformPathId);
      if (data.unmatchedTransformPathId) tpIds.push(data.unmatchedTransformPathId);
    }
    const isArtifact = tpIds.length > 0;

    // Snapshot edges that touch this node so we can roll back on
    // failure. Capturing inside the setter avoids a stale closure.
    let removedEdges: Edge[] = [];
    setEdges((prev) => {
      removedEdges = prev.filter((e) => e.source === nodeId || e.target === nodeId);
      return prev.filter((e) => e.source !== nodeId && e.target !== nodeId);
    });
    setNodes((prev) => prev.filter((n) => n.id !== nodeId));

    // ── Produced artifact cleanup (pipeline_output) ────────────
    // Mutually exclusive with the transform_path cleanup below —
    // pipeline_output nodes have no `transformPathId` field. On
    // failure we restore both the node and its edges, mirroring
    // the transform_path rollback semantics.
    if (producedArtifact) {
      const result = await cleanupProducedArtifact(producedArtifact);
      if (!result.ok) {
        setNodes((prev) => [...prev, node]);
        if (removedEdges.length > 0) {
          setEdges((prev) => [...prev, ...removedEdges]);
        }
        console.error(
          '[PipelineCanvas] cleanup produced artifact failed:',
          result.error,
        );
      }
      return;
    }

    if (!isArtifact) return;

    try {
      const results = await Promise.all(
        tpIds.map((id) => fetch(`/api/transform-paths/${id}`, { method: 'DELETE' })),
      );
      for (const r of results) {
        if (!r.ok && r.status !== 204 && r.status !== 404) {
          throw new Error(`HTTP ${r.status}`);
        }
      }
      // 204 (no content) is the success shape; 404 means the row
      // was already gone — either way, the optimistic removal is
      // correct, no rollback needed.
    } catch (err) {
      // Rollback the optimistic state and surface the failure to
      // the console for triage (no toast UI in the canvas shell yet).
      setNodes((prev) => [...prev, node]);
      if (removedEdges.length > 0) {
        setEdges((prev) => [...prev, ...removedEdges]);
      }
      console.error('[PipelineCanvas] delete artifact failed:', err);
    }
  }, [setNodes, setEdges]);

  const handleContextMenuAction = useCallback((itemId: string) => {
    if (!contextMenu) return;
    const { nodeId } = contextMenu;
    setContextMenu(null);
    if (itemId === 'remove') { handleRemoveNode(nodeId); return; }
    // Hide every artifact downstream of this node. `hideDownstream` is
    // defined below; referenced here (not in this callback's deps) so it
    // resolves at click time, avoiding a TDZ on the forward const.
    if (itemId === 'hide-nodes') { hideDownstream(nodeId); return; }
    // Checkpoint — toggle the node's flag badge. (The retention /
    // materialisation strategy behind "Configure strategy" is forthcoming.)
    if (itemId === 'mark-checkpoint') {
      const wasCheckpoint = latestCheckpointNodeIdsRef.current.includes(nodeId);
      setCheckpointNodeIds((prev) => wasCheckpoint
        ? prev.filter((id) => id !== nodeId)
        : [...prev, nodeId]);
      // Unmarking drops the node's configured strategy so a re-mark
      // starts at the default rather than resurrecting a stale tier.
      if (wasCheckpoint) {
        setCheckpointStrategies((prev) => {
          if (!(nodeId in prev)) return prev;
          const next = { ...prev };
          delete next[nodeId];
          return next;
        });
      }
      return;
    }
    // Configure strategy → open the (UI-only) checkpoint strategy modal
    // for this artifact.
    if (itemId === 'configure-strategy') { setCheckpointStrategyNodeId(nodeId); return; }
    // Collapse / expand the node's OWN color group — one toggling entry,
    // same effect as the colors menu's per-color toggle. Routed through
    // window events so this handler stays decoupled from the collapse
    // handlers defined below.
    if (itemId === 'collapse-colors') {
      const group = nodeId.startsWith('cg-node-')
        ? latestColorGroupsRef.current.find((g) => g.id === nodeId.slice('cg-node-'.length))
        : latestColorGroupsRef.current.find((g) => g.nodeIds.includes(nodeId));
      if (group && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(
          group.collapsed ? EXPAND_GROUP_EVENT : COLLAPSE_GROUP_EVENT,
          { detail: { groupId: group.id } },
        ));
      }
      return;
    }
    // Rename → pop the shared modal, pre-filled with the artifact's name.
    if (itemId === 'rename') {
      const node = nodesRef.current.find((n) => n.id === nodeId);
      if (node) {
        const dd = (node.data ?? {}) as Record<string, any>;
        const name = node.type === 'dataset'
          ? (dd.schema ? `"${dd.schema}"."${dd.table}"` : (dd.table ?? ''))
          : (dd.name ?? dd.modelName ?? dd.outputName ?? dd.label ?? '');
        setRenameTarget({ nodeId, name });
      }
      return;
    }
    // Open → for a first-class dataset, jump to the Datasets app. For a media
    // set / unstructured upload node, open the dedicated DataAssetView gallery
    // (kind-discriminated) for its backing artifact instead — same view
    // Project & Files opens. A manual table is a first-class dataset, so it
    // takes the Datasets-app path like any other dataset.
    if (itemId === 'open') {
      const node = nodesRef.current.find((n) => n.id === nodeId);
      if (node?.type === 'media_set') {
        const d = node.data as PipelineMediaSetNodeData;
        const datasetId = d.producedDatasetId;
        if (!datasetId) { toast.error('This artifact has no backing dataset yet — deploy the pipeline first.'); return; }
        if (d.kind === 'manual') { onOpenDataset?.(datasetId); return; }
        const viewKind = d.kind === 'unstructured' ? 'unstructured_dataset' : 'media_set';
        // The node carries the dataset id but not its file_id (the gallery's
        // breadcrumb / favorite / description key off the file). Resolve it
        // from the backing dataset; the view still loads by datasetId if the
        // lookup misses.
        void (async () => {
          let fileId: string | null = null;
          try {
            const res = await fetch(`/api/datasets?datasetId=${encodeURIComponent(datasetId)}`, { cache: 'no-store' });
            if (res.ok) { const j = await res.json(); fileId = j?.dataset?.file_id ?? null; }
          } catch { /* fall back to datasetId-only open */ }
          onOpenMediaSet?.({ kind: viewKind, fileId, name: d.name, datasetId, projectId: pipeline.project_id });
        })();
        return;
      }
      const datasetId = (node?.data as { datasetId?: string } | undefined)?.datasetId;
      if (datasetId) onOpenDataset?.(datasetId);
      return;
    }
    // Copy RID → put the dataset's resource identifier on the clipboard.
    // Mirrors Palantir's `ri.{service}.{branch}.{type}.{uuid}` convention
    // (the dataset UUID is globally unique + stable) so an SDK/CLI can
    // address the artifact by a single copyable string.
    if (itemId === 'copy-rid') {
      const node = nodesRef.current.find((n) => n.id === nodeId);
      const datasetId = (node?.data as { datasetId?: string } | undefined)?.datasetId;
      if (datasetId) {
        navigator.clipboard.writeText(`ri.node.main.dataset.${datasetId}`)
          .then(() => toast.success('RID copied to clipboard'))
          .catch(() => toast.error('Failed to copy RID'));
      }
      return;
    }
    // Copy → serialise the artifact's full metadata into the
    // `builder-copy-v2` clipboard envelope (so a future Paste can
    // reconstruct it, not just reference an id). Joins carry only
    // metadata on the node, so the JoinSpec is fetched first.
    if (itemId === 'copy') {
      const node = nodesRef.current.find((n) => n.id === nodeId);
      if (!node) return;
      void (async () => {
        try {
          let joinSpec: JoinSpec | null = null;
          if (node.type === 'pipeline_join') {
            const tpId = (node.data as PipelineJoinNodeData).transformPathId;
            const row = await transformPathArtifact.fetchOne(tpId);
            joinSpec = (row?.widget_snapshot ?? null) as JoinSpec | null;
          }
          const payload = buildArtifactCopyPayload(node, { colorGroups, joinSpec });
          await navigator.clipboard.writeText(JSON.stringify(payload));
          toast.success('Copied to clipboard');
        } catch {
          toast.error('Failed to copy');
        }
      })();
      return;
    }
    // Duplicate → clone the artifact wired to the same parent (or loose).
    if (itemId === 'duplicate') {
      const node = nodesRef.current.find((n) => n.id === nodeId);
      if (node) void handleDuplicateNode(node);
      return;
    }
    // Actions ▸ Analyze in Jupyter → create/reuse a seeded notebook + open it.
    // A dataset node carries `datasetId`; a media_set/unstructured node carries
    // the backing id as `producedDatasetId` — fall back so the action works on
    // both (the unstructured Actions list keeps Analyze in Jupyter).
    if (itemId === 'analyze-jupyter') {
      const node = nodesRef.current.find((n) => n.id === nodeId);
      const d = node?.data as { datasetId?: string; table?: string; producedDatasetId?: string; name?: string } | undefined;
      const datasetId = d?.datasetId ?? d?.producedDatasetId;
      if (datasetId) onAnalyzeInJupyter?.(datasetId, d?.table ?? d?.name ?? 'Untitled notebook');
      return;
    }
    // Actions ▸ Create new pipeline → seed this dataset as the new pipeline's
    // first node (reuse the node's own data, reset to the top-left).
    if (itemId === 'create-pipeline') {
      const node = nodesRef.current.find((n) => n.id === nodeId);
      if (node?.type === 'dataset' && (node.data as { datasetId?: string } | undefined)?.datasetId) {
        onCreatePipelineWithDataset?.({
          id: node.id,
          type: 'dataset',
          position: { x: 120, y: 120 },
          data: node.data as Record<string, unknown>,
        });
      } else if (node?.type === 'media_set' && (node.data as PipelineMediaSetNodeData | undefined)?.producedDatasetId) {
        // Seed the media set / unstructured upload as the new pipeline's first
        // node. Mark it imported so the new canvas treats producedDatasetId as
        // the real backing artifact (never re-spawns a schema-only row over it).
        onCreatePipelineWithDataset?.({
          id: node.id,
          type: 'media_set',
          position: { x: 120, y: 120 },
          data: { ...(node.data as Record<string, unknown>), imported: true },
        });
      }
      return;
    }
    // Actions ▸ Create new object type → open the Ontology Manager wizard with
    // this dataset pre-selected as the backing source (matches SourceSelection).
    if (itemId === 'create-object-type') {
      const node = nodesRef.current.find((n) => n.id === nodeId);
      const d = node?.data as { datasetId?: string; table?: string; schema?: string; sourceId?: string } | undefined;
      if (d?.datasetId) {
        onCreateObjectType?.({
          sourceId: d.sourceId ?? d.datasetId,
          sourceName: d.schema ?? '',
          sourceIcon: '',
          sourceService: 'dataset',
          datasetId: d.datasetId,
          datasetName: d.table ?? 'dataset',
        });
      }
      return;
    }
    // Actions ▸ Download as CSV → fetch the export attachment + save it locally
    // (self-contained browser action, no shell navigation).
    if (itemId === 'download-csv') {
      const node = nodesRef.current.find((n) => n.id === nodeId);
      const d = node?.data as { datasetId?: string; table?: string; producedDatasetId?: string; name?: string } | undefined;
      const datasetId = d?.datasetId ?? d?.producedDatasetId;
      if (datasetId) void downloadDatasetCsv(datasetId, d?.table ?? d?.name ?? 'dataset');
      return;
    }
    // Actions ▸ Explore in canvas → open the data-lineage canvas as an unsaved
    // sheet with this dataset placed as a node.
    if (itemId === 'explore-canvas') {
      const node = nodesRef.current.find((n) => n.id === nodeId);
      if (node?.type === 'media_set') {
        const d = node.data as PipelineMediaSetNodeData;
        if (d.producedDatasetId) {
          onExploreInCanvas?.({ datasetId: d.producedDatasetId, table: d.name || 'dataset', columnCount: d.schema?.length });
        }
        return;
      }
      const d = node?.data as { datasetId?: string; table?: string; schema?: string; columnCount?: number } | undefined;
      if (d?.datasetId) {
        onExploreInCanvas?.({ datasetId: d.datasetId, table: d.table ?? 'dataset', schema: d.schema, columnCount: d.columnCount });
      }
      return;
    }
    // Actions ▸ Train in Training Studio → open the Studio's create flow; the
    // post-create wizard pre-selects this dataset. The wizard's training id is
    // the FILE id (BrowsedItem.id from FileBrowserModal browses project_files),
    // which is this node's id; the datasets.id rides in metadata.
    if (itemId === 'train-studio') {
      const node = nodesRef.current.find((n) => n.id === nodeId);
      const d = node?.data as { datasetId?: string; table?: string; schema?: string; sourceId?: string; columnCount?: number } | undefined;
      if (node && d?.datasetId) {
        const display = d.schema ? `"${d.schema}"."${d.table}"` : (d.table ?? 'Dataset');
        onTrainInStudio?.({
          id: node.id,
          name: d.table ?? 'Dataset',
          displayName: display,
          type: 'dataset',
          projectId: pipeline.project_id,
          projectName: '',
          sourceId: d.sourceId,
          metadata: { datasetId: d.datasetId, schema: d.schema, columnCount: d.columnCount },
        });
      }
      return;
    }
  }, [contextMenu, handleRemoveNode, handleDuplicateNode, onOpenDataset, onOpenMediaSet, onAnalyzeInJupyter, onCreatePipelineWithDataset, onCreateObjectType, onExploreInCanvas, onTrainInStudio, pipeline.project_id, colorGroups]);

  // Pressing Delete/Backspace removes any selected nodes — keyboard parity
  // with the right-click action. Routes through the same artifact-aware
  // remover so multi-select bulk deletes also persist.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      const selectedIds = nodes.filter((n) => n.selected).map((n) => n.id);
      if (selectedIds.length === 0) return;
      e.preventDefault();
      for (const id of selectedIds) handleRemoveNode(id);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [nodes, handleRemoveNode]);

  const handleZoomIn = () => rfInstance?.zoomIn();
  const handleZoomOut = () => rfInstance?.zoomOut();
  const handleFit = () => rfInstance?.fitView({ padding: 0.2, duration: 200 });

  useEffect(() => {
    if (!rfInstance) return;
    setZoom(rfInstance.getZoom());
    const id = setInterval(() => setZoom(rfInstance.getZoom()), 250);
    return () => clearInterval(id);
  }, [rfInstance]);

  // ── Auto-save spec to /api/pipelines/[id] (debounced) ──
  // Skip the first effect: nodes/edges are seeded from server spec on mount
  // so re-PUTing the same blob would be a wasted round-trip + a spurious
  // updated_at bump. After that, every node/edge mutation (add, move,
  // delete, edge change) schedules a PATCH 400ms later. Aborts via cleanup
  // so a fast burst of changes coalesces into a single save. The "pending"
  // flag is the contract with the flush effect below — it guarantees the
  // latest state is sent even if the user refreshes inside the debounce
  // window or navigates away via the back button.
  useEffect(() => {
    if (skipFirstSaveRef.current) {
      skipFirstSaveRef.current = false;
      return;
    }
    // Skip pure selection / drag-flag / measured-size changes — they
    // shouldn't bump the persisted spec or pile up PATCHes on every
    // canvas click.
    const nextSerialized = serializeNodesForSave(nodes);
    const importedModelsJson = JSON.stringify(importableModels);
    const fileTreeJson = JSON.stringify(fileTree);
    const colorGroupsJson = JSON.stringify(colorGroups);
    const hiddenNodeIdsJson = JSON.stringify(hiddenNodeIds);
    const checkpointNodeIdsJson = JSON.stringify(checkpointNodeIds);
    const checkpointStrategiesJson = JSON.stringify(checkpointStrategies);
    if (
      nodesEqualForSave(lastSavedNodesRef.current, nextSerialized) &&
      importedModelsJson === lastSavedImportedModelsRef.current &&
      fileTreeJson === lastSavedFileTreeRef.current &&
      colorGroupsJson === lastSavedColorGroupsRef.current &&
      hiddenNodeIdsJson === lastSavedHiddenNodeIdsRef.current &&
      checkpointNodeIdsJson === lastSavedCheckpointNodeIdsRef.current &&
      checkpointStrategiesJson === lastSavedCheckpointStrategiesRef.current
    ) {
      return;
    }
    pendingSaveRef.current = true;
    setSaveState('pending');
    const controller = new AbortController();
    autosaveControllerRef.current = controller;
    autosaveTimerRef.current = setTimeout(async () => {
      autosaveTimerRef.current = null;
      setSaveState('saving');
      try {
        const r = await fetch(`/api/pipelines/${pipeline.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            spec: { nodes: nextSerialized, edges, importedModels: importableModels, fileTree, colorGroups, hiddenNodeIds, checkpointNodeIds, checkpointStrategies },
          }),
          signal: controller.signal,
        });
        if (!r.ok) {
          setSaveState('error');
          return;
        }
        lastSavedNodesRef.current = nextSerialized;
        lastSavedImportedModelsRef.current = importedModelsJson;
        lastSavedFileTreeRef.current = fileTreeJson;
        lastSavedColorGroupsRef.current = colorGroupsJson;
        lastSavedHiddenNodeIdsRef.current = hiddenNodeIdsJson;
        lastSavedCheckpointNodeIdsRef.current = checkpointNodeIdsJson;
        lastSavedCheckpointStrategiesRef.current = checkpointStrategiesJson;
        pendingSaveRef.current = false;
        setSaveState('saved');
      } catch (e: any) {
        if (e?.name !== 'AbortError') setSaveState('error');
      } finally {
        if (autosaveControllerRef.current === controller) {
          autosaveControllerRef.current = null;
        }
      }
    }, 400);
    return () => {
      if (autosaveTimerRef.current !== null) {
        clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
      controller.abort();
    };
  }, [nodes, edges, importableModels, fileTree, colorGroups, hiddenNodeIds, checkpointNodeIds, checkpointStrategies, pipeline.id]);

  // Imperative flush — used by surfaces that need the persisted
  // spec to match canvas state RIGHT NOW (e.g. the deploy panel
  // before POST /deploy reads `pipelines.spec` to validate output
  // ids). Cancels the debounce timer, fires the PATCH immediately,
  // and awaits the response so the caller knows the spec is durable
  // before continuing. No-op when nothing's pending.
  const flushPendingSave = useCallback(async (): Promise<void> => {
    if (autosaveTimerRef.current !== null) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    if (autosaveControllerRef.current) {
      autosaveControllerRef.current.abort();
      autosaveControllerRef.current = null;
    }
    if (!pendingSaveRef.current) return;

    const nextSerialized = serializeNodesForSave(latestNodesRef.current);
    const importedModelsJson = JSON.stringify(latestImportedModelsRef.current);
    const fileTreeJson = JSON.stringify(latestFileTreeRef.current);
    const colorGroupsJson = JSON.stringify(latestColorGroupsRef.current);
    const hiddenNodeIdsJson = JSON.stringify(latestHiddenNodeIdsRef.current);
    const checkpointNodeIdsJson = JSON.stringify(latestCheckpointNodeIdsRef.current);
    const checkpointStrategiesJson = JSON.stringify(latestCheckpointStrategiesRef.current);
    if (
      nodesEqualForSave(lastSavedNodesRef.current, nextSerialized) &&
      importedModelsJson === lastSavedImportedModelsRef.current &&
      fileTreeJson === lastSavedFileTreeRef.current &&
      colorGroupsJson === lastSavedColorGroupsRef.current &&
      hiddenNodeIdsJson === lastSavedHiddenNodeIdsRef.current &&
      checkpointNodeIdsJson === lastSavedCheckpointNodeIdsRef.current &&
      checkpointStrategiesJson === lastSavedCheckpointStrategiesRef.current
    ) {
      pendingSaveRef.current = false;
      setSaveState('saved');
      return;
    }
    setSaveState('saving');
    try {
      const r = await fetch(`/api/pipelines/${pipeline.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          spec: { nodes: nextSerialized, edges: latestEdgesRef.current, importedModels: latestImportedModelsRef.current, fileTree: latestFileTreeRef.current, colorGroups: latestColorGroupsRef.current, hiddenNodeIds: latestHiddenNodeIdsRef.current, checkpointNodeIds: latestCheckpointNodeIdsRef.current, checkpointStrategies: latestCheckpointStrategiesRef.current },
        }),
      });
      if (!r.ok) {
        setSaveState('error');
        throw new Error(`Failed to persist pipeline (HTTP ${r.status})`);
      }
      lastSavedNodesRef.current = nextSerialized;
      lastSavedImportedModelsRef.current = importedModelsJson;
      lastSavedFileTreeRef.current = fileTreeJson;
      lastSavedColorGroupsRef.current = colorGroupsJson;
      lastSavedHiddenNodeIdsRef.current = hiddenNodeIdsJson;
      lastSavedCheckpointNodeIdsRef.current = checkpointNodeIdsJson;
      lastSavedCheckpointStrategiesRef.current = checkpointStrategiesJson;
      pendingSaveRef.current = false;
      setSaveState('saved');
    } catch (e: any) {
      if (e?.name !== 'AbortError') setSaveState('error');
      throw e;
    }
  }, [pipeline.id]);

  // ── Audit event log ─────────────────────────────────────────────
  // Derive pipeline_events from the spec diff (old → new) on a debounce,
  // independent of the autosave equality check (which ignores edges).
  // One funnel captures node create/remove/rename/reconfigure + link
  // connect/disconnect, stamped with the actor + a server timestamp.
  // See lib/pipelines/auditEvents + the View changes rail panel.
  // Collapse/expand is a VIEW operation, not a pipeline edit — strip its
  // artifacts (the collapsed card + the synthetic boundary edges) from
  // both snapshots so collapsing a group doesn't spam the audit feed.
  const stripCollapseNodes = (ns: AuditSpecSnapshot['nodes']) => ns.filter((n) => n.type !== 'collapsed_group');
  const stripCollapseEdges = (es: Array<{ id?: string }>) => es.filter((e) => !(typeof e.id === 'string' && e.id.startsWith('cg-edge-')));
  const auditPrevRef = useRef<AuditSpecSnapshot>({
    nodes: stripCollapseNodes(serializeNodesForSave(initialSpec.nodes ?? []) as unknown as AuditSpecSnapshot['nodes']),
    edges: stripCollapseEdges((initialSpec.edges ?? []) as Array<{ id?: string }>) as unknown as AuditSpecSnapshot['edges'],
  });
  const auditActorName = user?.fullName || user?.firstName || user?.username || 'You';
  useEffect(() => {
    const t = setTimeout(() => {
      const next: AuditSpecSnapshot = {
        nodes: stripCollapseNodes(serializeNodesForSave(latestNodesRef.current) as unknown as AuditSpecSnapshot['nodes']),
        edges: stripCollapseEdges(latestEdgesRef.current as Array<{ id?: string }>) as unknown as AuditSpecSnapshot['edges'],
      };
      const evs = diffSpecToEvents(auditPrevRef.current, next);
      auditPrevRef.current = next;
      if (evs.length) emitPipelineEvents(pipeline.id, evs, auditActorName);
    }, 600);
    return () => clearTimeout(t);
  }, [nodes, edges, pipeline.id, auditActorName]);

  // ── Collapse / expand color groups ──────────────────────────────
  // Collapsing hides a group's member nodes behind a single card at the
  // group's top-left corner, reroutes boundary-crossing edges through
  // it, and records each member's offset from that anchor. Expanding
  // restores the block at the card's CURRENT position (it's draggable),
  // so the block's relative layout — inter-node distances, edge bends —
  // survives even if it no longer lands on its original shell coords.
  const collapseColorGroup = useCallback((groupId: string) => {
    const group = latestColorGroupsRef.current.find((g) => g.id === groupId);
    if (!group || group.collapsed) return;
    const memberIds = new Set(group.nodeIds);
    const members = latestNodesRef.current.filter((n) => memberIds.has(n.id) && !n.hidden);
    if (members.length === 0) return;

    const anchor = {
      x: Math.min(...members.map((n) => n.position.x)),
      y: Math.min(...members.map((n) => n.position.y)),
    };
    const offsets: Record<string, { x: number; y: number }> = {};
    for (const m of members) offsets[m.id] = { x: m.position.x - anchor.x, y: m.position.y - anchor.y };

    const collapsedNodeId = `cg-node-${groupId}`;
    setNodes((prev) => {
      const hidden = prev.map((n) => (memberIds.has(n.id) ? { ...n, hidden: true, selected: false } : n));
      if (hidden.some((n) => n.id === collapsedNodeId)) return hidden;
      return [
        ...hidden,
        {
          id: collapsedNodeId,
          type: 'collapsed_group',
          position: anchor,
          data: { groupId, name: group.name, color: group.color, count: members.length },
        } as FlowNode,
      ];
    });
    setEdges((prev) => {
      const present = new Set(prev.map((e) => e.id));
      const synthetic: Edge[] = [];
      const next = prev.map((e) => {
        const sIn = memberIds.has(e.source);
        const tIn = memberIds.has(e.target);
        if (!sIn && !tIn) return e;
        if (!(sIn && tIn)) {
          // Boundary-crossing edge — add a synthetic stand-in through the card.
          const synthId = `cg-edge-${groupId}-${e.id}`;
          if (!present.has(synthId)) {
            synthetic.push({
              id: synthId,
              source: sIn ? collapsedNodeId : e.source,
              target: sIn ? e.target : collapsedNodeId,
              type: 'pipelineEdge',
              data: { synthetic: true, groupId },
            } as Edge);
          }
        }
        return { ...e, hidden: true, data: { ...(e.data || {}), collapsedBy: groupId } };
      });
      return [...next, ...synthetic];
    });
    setColorGroups((prev) =>
      prev.map((g) => (g.id === groupId ? { ...g, collapsed: true, collapsedLayout: { offsets } } : g)),
    );
  }, [setNodes, setEdges]);

  const expandColorGroup = useCallback((groupId: string) => {
    const group = latestColorGroupsRef.current.find((g) => g.id === groupId);
    if (!group || !group.collapsed) return;
    const offsets = group.collapsedLayout?.offsets ?? {};
    const collapsedNodeId = `cg-node-${groupId}`;
    const card = latestNodesRef.current.find((n) => n.id === collapsedNodeId);
    const anchor = card?.position ?? { x: 0, y: 0 };

    setNodes((prev) =>
      prev
        .filter((n) => n.id !== collapsedNodeId)
        .map((n) => {
          const off = offsets[n.id];
          if (!off) return n;
          return { ...n, hidden: false, position: { x: anchor.x + off.x, y: anchor.y + off.y } };
        }),
    );
    setEdges((prev) =>
      prev
        .filter((e) => !(typeof e.id === 'string' && e.id.startsWith(`cg-edge-${groupId}-`)))
        .map((e) => {
          const d = e.data as { collapsedBy?: string } | undefined;
          if (d && d.collapsedBy === groupId) {
            const { collapsedBy: _drop, ...rest } = d;
            return { ...e, hidden: false, data: rest };
          }
          return e;
        }),
    );
    setColorGroups((prev) =>
      prev.map((g) => (g.id === groupId ? { ...g, collapsed: false, collapsedLayout: undefined } : g)),
    );
  }, [setNodes, setEdges]);

  const toggleColorGroupCollapse = useCallback((groupId: string) => {
    const group = latestColorGroupsRef.current.find((g) => g.id === groupId);
    if (!group) return;
    if (group.collapsed) expandColorGroup(groupId);
    else collapseColorGroup(groupId);
  }, [collapseColorGroup, expandColorGroup]);

  const collapseAllColors = useCallback(() => {
    const groups = latestColorGroupsRef.current;
    const anyExpanded = groups.some((g) => !g.collapsed && g.nodeIds.length > 0);
    if (anyExpanded) {
      for (const g of groups) if (!g.collapsed && g.nodeIds.length > 0) collapseColorGroup(g.id);
    } else {
      for (const g of groups) if (g.collapsed) expandColorGroup(g.id);
    }
  }, [collapseColorGroup, expandColorGroup]);

  // The collapsed card dispatches EXPAND_GROUP_EVENT on double-click / its
  // expand button — listen here so the node component stays free of canvas
  // wiring (and the action survives a reload, unlike a function in data).
  useEffect(() => {
    const onExpand = (e: Event) => {
      const id = (e as CustomEvent).detail?.groupId;
      if (typeof id === 'string') expandColorGroup(id);
    };
    const onCollapse = (e: Event) => {
      const id = (e as CustomEvent).detail?.groupId;
      if (typeof id === 'string') collapseColorGroup(id);
    };
    window.addEventListener(EXPAND_GROUP_EVENT, onExpand);
    window.addEventListener(COLLAPSE_GROUP_EVENT, onCollapse);
    return () => {
      window.removeEventListener(EXPAND_GROUP_EVENT, onExpand);
      window.removeEventListener(COLLAPSE_GROUP_EVENT, onCollapse);
    };
  }, [expandColorGroup, collapseColorGroup]);

  // Reload reconciliation. Spec-backed members (dataset/source/model/
  // output) persist their `hidden` flag, but artifact-table members
  // (transform/join/split) are re-hydrated fresh + visible. Re-apply the
  // hidden state once on mount for any group persisted as collapsed so
  // the collapsed view survives a reload regardless of a member's source.
  // The collapsed card itself is a spec node, so it's already present.
  const collapseReconciledRef = useRef(false);
  useEffect(() => {
    if (collapseReconciledRef.current) return;
    const collapsed = colorGroups.filter((g) => g.collapsed && g.nodeIds.length > 0);
    const userHidden = new Set(hiddenNodeIds);
    collapseReconciledRef.current = true;
    if (collapsed.length === 0 && userHidden.size === 0) return;

    // Re-hide user-hidden nodes (and their edges) — same reload gap as
    // collapse: artifact-table nodes come back visible.
    if (userHidden.size > 0) {
      setNodes((prev) => prev.map((n) => (userHidden.has(n.id) && !n.hidden ? { ...n, hidden: true } : n)));
      setEdges((prev) => prev.map((e) =>
        ((userHidden.has(e.source) || userHidden.has(e.target)) && !e.hidden)
          ? { ...e, hidden: true, data: { ...(e.data || {}), hiddenByUser: true } }
          : e,
      ));
    }
    if (collapsed.length === 0) return;

    const memberIds = new Set<string>();
    for (const g of collapsed) for (const id of g.nodeIds) memberIds.add(id);
    setNodes((prev) => prev.map((n) => (memberIds.has(n.id) && !n.hidden ? { ...n, hidden: true } : n)));
    setEdges((prev) => {
      const present = new Set(prev.map((e) => e.id));
      const synthetic: Edge[] = [];
      const next = prev.map((e) => {
        const owner = collapsed.find((g) => g.nodeIds.includes(e.source) || g.nodeIds.includes(e.target));
        if (!owner) return e;
        const sIn = owner.nodeIds.includes(e.source);
        const tIn = owner.nodeIds.includes(e.target);
        if (!(sIn && tIn)) {
          const synthId = `cg-edge-${owner.id}-${e.id}`;
          if (!present.has(synthId)) {
            synthetic.push({
              id: synthId,
              source: sIn ? `cg-node-${owner.id}` : e.source,
              target: sIn ? e.target : `cg-node-${owner.id}`,
              type: 'pipelineEdge',
              data: { synthetic: true, groupId: owner.id },
            } as Edge);
          }
        }
        return e.hidden ? e : { ...e, hidden: true, data: { ...(e.data || {}), collapsedBy: owner.id } };
      });
      return [...next, ...synthetic];
    });
  }, [colorGroups, hiddenNodeIds, setNodes, setEdges]);

  // ── Hide / show downstream nodes ─────────────────────────────────
  // "Hide nodes" hides everything DOWNSTREAM of the clicked node (BFS
  // over edges, source → target). The hidden set persists in
  // hiddenNodeIds; the "Show N hidden nodes" pill below the legend
  // reveals them again. Collapsed-group cards are never swept.
  const hideDownstream = useCallback((nodeId: string) => {
    const edgesNow = latestEdgesRef.current;
    const adj = new Map<string, string[]>();
    for (const e of edgesNow) {
      const list = adj.get(e.source);
      if (list) list.push(e.target);
      else adj.set(e.source, [e.target]);
    }
    // Hide the clicked node itself + everything downstream of it.
    const downstream = new Set<string>([nodeId]);
    const queue = [nodeId];
    while (queue.length) {
      const cur = queue.shift() as string;
      for (const nxt of adj.get(cur) ?? []) {
        if (!downstream.has(nxt)) { downstream.add(nxt); queue.push(nxt); }
      }
    }
    // Never hide a collapsed-group card — it's managed by collapse.
    for (const id of Array.from(downstream)) if (id.startsWith('cg-node-')) downstream.delete(id);
    if (downstream.size === 0) return;

    setNodes((prev) => prev.map((n) => (downstream.has(n.id) ? { ...n, hidden: true, selected: false } : n)));
    setEdges((prev) => prev.map((e) =>
      (downstream.has(e.source) || downstream.has(e.target))
        ? { ...e, hidden: true, data: { ...(e.data || {}), hiddenByUser: true } }
        : e,
    ));
    setHiddenNodeIds((prev) => Array.from(new Set([...prev, ...downstream])));
  }, [setNodes, setEdges]);

  const showHiddenNodes = useCallback(() => {
    const hidden = new Set(latestHiddenNodeIdsRef.current);
    if (hidden.size === 0) return;
    // Collapse-hidden members must STAY hidden — only reveal what THIS
    // feature hid.
    const collapsedMembers = new Set(
      latestColorGroupsRef.current.filter((g) => g.collapsed).flatMap((g) => g.nodeIds),
    );
    setNodes((prev) => prev.map((n) => (hidden.has(n.id) && !collapsedMembers.has(n.id) ? { ...n, hidden: false } : n)));
    setEdges((prev) => prev.map((e) => {
      const d = e.data as { hiddenByUser?: boolean; collapsedBy?: string } | undefined;
      if (!d?.hiddenByUser) return e;
      const { hiddenByUser: _drop, ...rest } = d;
      // Keep hidden if still collapse-hidden; otherwise reveal.
      return { ...e, hidden: !!rest.collapsedBy, data: rest };
    }));
    setHiddenNodeIds([]);
  }, [setNodes, setEdges]);

  // ── Flush pending save on tab close / refresh / back-navigation ──
  // The auto-save above debounces by 400ms; without this effect a fast
  // refresh inside that window loses the user's last action (a node
  // removed, a position dragged). `keepalive: true` lets the browser
  // finish the request even after the page begins unloading. Same
  // mechanism for SPA unmount (clicking the canvas's Back button) — the
  // cleanup runs synchronously and fires the PATCH before this component
  // tears down.
  useEffect(() => {
    const flush = () => {
      if (!pendingSaveRef.current) return;
      try {
        const sanitized = serializeNodesForSave(latestNodesRef.current);
        // Send the WHOLE spec — the PATCH replaces spec wholesale, so
        // omitting importedModels / fileTree here would clobber them when
        // the unload fires inside a pending-save window.
        fetch(`/api/pipelines/${pipeline.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            spec: {
              nodes: sanitized,
              edges: latestEdgesRef.current,
              importedModels: latestImportedModelsRef.current,
              fileTree: latestFileTreeRef.current,
              colorGroups: latestColorGroupsRef.current,
              hiddenNodeIds: latestHiddenNodeIdsRef.current,
              checkpointNodeIds: latestCheckpointNodeIdsRef.current,
              checkpointStrategies: latestCheckpointStrategiesRef.current,
            },
          }),
          keepalive: true,
        });
        lastSavedNodesRef.current = sanitized;
        lastSavedImportedModelsRef.current = JSON.stringify(latestImportedModelsRef.current);
        lastSavedFileTreeRef.current = JSON.stringify(latestFileTreeRef.current);
        lastSavedColorGroupsRef.current = JSON.stringify(latestColorGroupsRef.current);
        pendingSaveRef.current = false;
      } catch {
        // Best-effort — if the browser already cut us off there is
        // nothing to do client-side.
      }
    };
    window.addEventListener('beforeunload', flush);
    return () => {
      window.removeEventListener('beforeunload', flush);
      flush();
    };
  }, [pipeline.id]);

  const isEmpty = nodes.length === 0;

  return (
    <PipelineCanvasProvider
      pipelineId={pipeline.id}
      nodes={nodes}
      selectedOutputId={selectedOutputId}
      setSelectedOutputId={setSelectedOutputId}
      updateOutputData={updateOutputData}
      upstreamSchemas={upstreamSchemas}
      flushPendingSave={flushPendingSave}
      searchNodes={searchNodes}
      goToNode={handleGoToNode}
      setSearchMatches={setSearchMatches}
      fileTree={fileTree}
      setFileTree={setFileTree}
    >
    <div className={styles.canvasShell}>
      <TopBar pipeline={pipeline} onBack={onBack} onNew={onNew} onRename={onRename} onOpenInFiles={onOpenInFiles} userId={userId} onOpenDeploy={() => setActiveRailPanel('deploy')} />

      <div className={styles.canvasBody}>
        <LeftToolRail />

        <div className={styles.canvasViewport} data-canvas-shell>
          {!isEmpty && !joinMode && !modelSelect && (
            <ActionBar
              onAddNodeData={() => setShowAddData(true)}
              onAddDataToNode={() => setShowAddDataToNode(true)}
              onUploadFromComputer={() => setShowUploadStatic(true)}
              onEnterDataManually={() => setShowManualTable(true)}
              datasetOpsEnabled={hasDatasetSelected}
              onSearch={() => toggleRailPanel('search')}
              onTransform={handleOpenTransform}
              onSplit={handleOpenSplit}
              onJoin={handleOpenJoin}
              onModel={handleOpenModel}
            />
          )}
          <div className={styles.legendCluster}>
            <div className={styles.legendBar}>
              <PipelineColorsMenu
                groups={colorGroups}
                onToggleCollapse={toggleColorGroupCollapse}
                onCollapseAll={collapseAllColors}
                allCollapsed={colorGroups.length > 0 && colorGroups.every((g) => g.collapsed || g.nodeIds.length === 0)}
              />
              <PipelineLegend
                groups={colorGroups}
                onChange={setColorGroups}
                activeGroupId={activeColorGroupId}
                onActivatePaint={setActiveColorGroupId}
              />
            </div>
            {hiddenNodeIds.length > 0 && (
              <button type="button" className={styles.showHiddenBtn} onClick={showHiddenNodes}>
                {renderIconByName('eye-open', 13, 'currentColor')}
                <span>Show {hiddenNodeIds.length} hidden node{hiddenNodeIds.length === 1 ? '' : 's'}</span>
              </button>
            )}
          </div>
          {joinMode && (
            <PipelineJoinPrompt
              left={joinMode.left}
              right={joinRight}
              rightBlockedName={joinRightBlocked}
              onStart={async () => {
                if (!joinRight) return;
                // Either side may be a model output — await materialising its
                // schema-only row before the join view mounts (it fetches both
                // sides' schemas and applies against them).
                await Promise.all([
                  ensureUpstreamRowIfNeeded(joinMode.left.id),
                  ensureUpstreamRowIfNeeded(joinRight.id),
                ]);
                setJoinView({ left: joinMode.left, right: joinRight });
                setJoinMode(null);
              }}
              onClose={() => setJoinMode(null)}
              onSelectRightBranch={(branch) => {
                // Direct pick from the prompt's True / False dropdown.
                // joinRight recomputes automatically when joinSplitBranch
                // changes.
                setJoinSplitBranch(branch);
              }}
            />
          )}
          {modelSelect && (
            <PipelineModelSelectPrompt
              models={importableModels}
              selectedModelId={modelSelectChoice}
              onSelect={setModelSelectChoice}
              onStart={handleModelStart}
              onClose={() => setModelSelect(null)}
              onImport={() => setTrainedModelsOpen(true)}
            />
          )}
          {trainedModelsOpen && (
            <PipelineTrainedModelsModal
              models={importableModels}
              userId={userId}
              onClose={() => setTrainedModelsOpen(false)}
              onImported={addImportedModel}
            />
          )}
          {explainOpen && (
            <PipelineExplainMenu
              pipelineId={pipeline.id}
              selectedNodeIds={nodes.filter((n) => n.selected).map((n) => n.id)}
              onClose={() => setExplainOpen(false)}
            />
          )}
          <PipelineActionsContext.Provider value={pipelineActions}>
           <HoverIslandContext.Provider value={hoverIslandValue}>
            <ReadModeContext.Provider value={propagatedReadModes}>
            <CheckpointContext.Provider value={checkpointSet}>
            <CheckpointStrategyContext.Provider value={checkpointStrategyMap}>
            <ReactFlow
              nodes={nodesDecorated}
              edges={edgesWithFocus}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              onInit={setRfInstance}
              onNodeContextMenu={handleNodeContextMenu}
              onPaneClick={() => {
                // Pane click = background click. Dismiss any open
                // overlay anchored to a node: the right-click context
                // menu AND the hover island. Belt-and-suspenders to
                // the document-level mousedown listener — ReactFlow's
                // pane swallows native events in some cases, so we
                // wire this hook explicitly to keep dismiss reliable.
                setContextMenu(null);
                setHoverIslandOpenId(null);
              }}
              nodeTypes={NODE_TYPES}
              edgeTypes={EDGE_TYPES}
              connectionLineType={ConnectionLineType.Bezier}
              connectionLineStyle={connectionLineStyle}
              defaultEdgeOptions={defaultEdgeOptions}
              selectionMode={SelectionMode.Partial}
              zoomOnScroll
              panOnDrag
              fitView
              fitViewOptions={{ padding: 0.2 }}
              proOptions={{ hideAttribution: true }}
            >
              <Background
                variant={BackgroundVariant.Dots}
                gap={20}
                size={1}
                color={darkMode ? 'rgba(255,255,255,0.08)' : '#d1d5db'}
              />
            </ReactFlow>
            </CheckpointStrategyContext.Provider>
            </CheckpointContext.Provider>
            </ReadModeContext.Provider>
           </HoverIslandContext.Provider>
          </PipelineActionsContext.Provider>

          <ZoomControls
            zoom={zoom}
            onZoomIn={handleZoomIn}
            onZoomOut={handleZoomOut}
            onFit={handleFit}
          />
          <WelcomeCard
            visible={isEmpty}
            onAddNodeData={() => setShowAddData(true)}
            onAddDataToNode={() => setShowAddDataToNode(true)}
            onUploadFromComputer={() => setShowUploadStatic(true)}
            onEnterDataManually={() => setShowManualTable(true)}
          />
          {showManualTable && (
            <ManualTableEditor
              initial={editingManualNodeId ? manualInitialFor(editingManualNodeId) : undefined}
              onClose={() => { setShowManualTable(false); setEditingManualNodeId(null); }}
              onApply={(table) => {
                setShowManualTable(false);
                if (editingManualNodeId) { updateManualTableNode(editingManualNodeId, table); setEditingManualNodeId(null); }
                else spawnManualTableNode(table);
              }}
            />
          )}
        </div>

        <RailPanelHost
          panel={activePanelDef}
          onClose={() => setActiveRailPanel(null)}
        />

        <RightRail
          activePanelId={activeRailPanel}
          onTogglePanel={toggleRailPanel}
        />

        {transformDatasetId && (
          <PipelineTransformView
            datasetId={transformDatasetId}
            seedColumns={upstreamSchemas.get(transformDatasetId)}
            stack={editingWidgets}
            onStackChange={(widgets) => setEditingWidgets(widgets)}
            onCommitStack={(widgets) => commitTransformWithInsert(transformDatasetId, widgets, editingTransformPathId)}
            defaultOutputName={(() => {
              const inputNode = nodesRef.current.find(
                (n) =>
                  n.type === 'dataset' &&
                  (n.data as PipelineDatasetNodeData | undefined)?.datasetId === transformDatasetId,
              );
              const base = (inputNode?.data as PipelineDatasetNodeData | undefined)?.table || 'transform';
              return `${base}_transformed_${Date.now().toString(36).slice(-4)}`;
            })()}
            transformPathId={editingTransformPathId}
            artifactName={(() => {
              if (!editingTransformPathId) return '';
              const nodeId = `transform_path_${editingTransformPathId}`;
              const node = nodes.find((n) => n.id === nodeId);
              return ((node?.data as any)?.name as string | undefined) ?? '';
            })()}
            onRenameCommit={async () => {
              if (!editingTransformPathId) return;
              const refreshed = await transformPathArtifact.fetchOne(editingTransformPathId);
              if (refreshed) transformPathSync.upsert(refreshed);
            }}
            onPreviewStack={(widgetsSlice) => handlePreviewStack(transformDatasetId, widgetsSlice)}
            onGenerateParams={handleGenerateParams}
            onClose={() => {
              // If anything is unapplied, prompt the user via the
              // exit dialog before wiping local state. The dialog's
              // handlers (below) take over the close + flush flow.
              const hasUnapplied = editingWidgets.some((w) => !w.applied);
              if (hasUnapplied) {
                setExitConfirmOpen(true);
                return;
              }
              void doCloseEditor();
            }}
          />
        )}
        {objectTypeBuilder && (
          <PipelineOutputObjectTypeView
            outputNodeId={objectTypeBuilder.outputNodeId}
            sourceDatasetId={objectTypeBuilder.sourceDatasetId}
            initialName={objectTypeBuilder.initialName}
            onClose={() => setObjectTypeBuilder(null)}
          />
        )}
        {modelInputsView && (
          <PipelineModelInputsView
            modelId={modelInputsView.modelId}
            modelName={modelInputsView.modelName}
            alias={modelInputsView.alias}
            inputDatasetId={modelInputsView.inputDatasetId}
            columns={modelInputsView.inputDatasetId
              ? (upstreamSchemas.get(modelInputsView.inputDatasetId) ?? [])
              : []}
            initialMappings={modelInputsView.initialMappings}
            onApply={(mappings) => {
              // Persist the mapping onto the model node; the live
              // validation effect recomputes inputIssues from the new
              // mappings, so the error ring + Pipeline errors follow
              // without the editor committing the verdict itself.
              const targetId = modelInputsView.modelNodeId;
              setNodes((prev) => prev.map((n) =>
                n.id === targetId
                  ? { ...n, data: { ...(n.data as PipelineModelNodeData), inputMappings: mappings } }
                  : n,
              ));
            }}
            onClose={() => setModelInputsView(null)}
          />
        )}
        {splitDatasetId && (
          <PipelineSplitView
            datasetId={splitDatasetId}
            pipelineId={pipeline.id}
            onClose={() => setSplitDatasetId(null)}
            onApplied={async (sourceDatasetId) => {
              // Re-fetch the pair from the pipeline-wide list endpoint
              // and upsert into the canvas. Single round-trip refresh
              // keeps the artifact state authoritative without making
              // the canvas peek inside the apply response shape.
              //
              // sourceDatasetId is passed as an argument (not closed
              // over) so handleApplyAndClose — which calls onClose()
              // before the apply resolves — doesn't leave the pair
              // key resolving against a nulled-out state value.
              const pair = await splitArtifact.fetchOne(
                `${pipeline.id}_${sourceDatasetId}`,
              );
              if (pair) splitSync.upsert(pair);
            }}
          />
        )}
        {joinView && (
          <PipelineJoinView
            left={joinView.left}
            right={joinView.right}
            pipelineId={pipeline.id}
            existingTransformPathId={joinView.existingTransformPathId}
            onTransformPathChanged={async (tpId) => {
              // Mirror the transformations Apply path: fetch the
              // freshest row and re-upsert into the canvas store so
              // the join node appears (post-create) and reflects new
              // status / counts (post-apply).
              const refreshed = await transformPathArtifact.fetchOne(tpId);
              if (refreshed) transformPathSync.upsert(refreshed);
            }}
            onClose={() => setJoinView(null)}
          />
        )}
      </div>

      <BottomBar
        expanded={bottomExpanded}
        onToggleExpanded={() => setBottomExpanded((v) => !v)}
        activeTab={bottomTab}
        onChangeTab={setBottomTab}
        transient={transientDescriptor}
        transientAlreadyPinned={transientAlreadyPinned}
        onPinTransient={pinTransient}
        pinnedTabs={pinnedTabsForBar}
        onClosePinned={closePinned}
        pipelineErrors={pipelineErrors}
        onGoToNode={handleGoToNode}
        selectedDatasetPreview={selectedDatasetPreview}
        selectionPreviewUnavailable={selectionPreviewUnavailable}
        selectedSplitData={selectedSplitData}
        selectedOperatorData={selectedOperatorData}
        selectedMediaSetData={selectedMediaSetData}
        activePinnedResolution={activePinnedResolution}
        panelHeight={bottomPanelHeight}
        onResize={setBottomPanelHeight}
        resizing={bottomResizing}
        onResizingChange={setBottomResizing}
      />

      {showAddData && (
        <AddDataModal
          userId={userId}
          excludeDatasetIds={existingDatasetIds}
          onConfirm={handleAddDatasets}
          onClose={() => setShowAddData(false)}
        />
      )}

      {showUploadStatic && (
        <UploadFilesModal
          staged
          onCancel={() => setShowUploadStatic(false)}
          onFiles={() => setShowUploadStatic(false)}
          onStagedUpload={(payload) => {
            setShowUploadStatic(false);
            if (payload.kind === 'unstructured') {
              void spawnUnstructuredDatasetNode({ files: payload.files });
            } else {
              spawnMediaSetNode({
                files: payload.files,
                schemaLabel: payload.schemaLabel ?? '',
                multimodal: payload.multimodal ?? false,
              });
            }
          }}
        />
      )}

      {exitConfirmOpen && transformDatasetId && (
        <PipelineEditorExitDialog
          onApplyAndClose={() => {
            // Capture state BEFORE close so the background commit
            // doesn't depend on values that doCloseEditor wipes.
            // The commit runs fully detached — the canvas TP node
            // surfaces the eventual result via upsert (success →
            // green chip, error → red chip + error message tooltip).
            const datasetId = transformDatasetId;
            const tpId = editingTransformPathId;

            // Force every widget to `applied: true` before commit.
            // Without this, widgets that the user never explicitly
            // ran (preview never fired, so `applied` stayed `false`)
            // wouldn't trigger materialisation — `commitTransformPath`
            // sees `hasApplied=false` and falls through to a snapshot-
            // only PATCH, leaving the row in `status='pending'` and
            // the canvas node stuck on "Not applied yet". The button
            // says "Apply and close", so the contract is materialise.
            // Authoring errors (compile / schema drift) surface via
            // the row's `status='error' + error_message` instead of
            // a silent pending state.
            const widgets = editingWidgets.map((w) => ({ ...w, applied: true }));

            commitTransformPath(datasetId, widgets, tpId).catch((err) => {
              console.warn('[PipelineCanvas] background apply failed:', err);
            });

            // Close instantly. doCloseEditor's flushSave is serialised
            // with the background commit's POST through savePromiseRef,
            // so we can't end up with duplicate TPs.
            void doCloseEditor();
          }}
          onCloseWithoutApplying={() => {
            // State is already persisted by the auto-save layer; this
            // just skips the materialisation step.
            void doCloseEditor();
          }}
          onCancel={() => setExitConfirmOpen(false)}
        />
      )}

      <PipelineArtifactMenu
        kind={(contextMenu?.kind ?? 'dataset') as ArtifactKind}
        datasetVariant={(() => {
          // media_set nodes carry three sub-kinds; narrow the Actions flyout
          // to what each can do. A manual table is a first-class dataset, so
          // it (and every real dataset node) keeps the full action list.
          if (!contextMenu) return 'dataset';
          const node = nodesRef.current.find((n) => n.id === contextMenu.nodeId);
          if (node?.type !== 'media_set') return 'dataset';
          const dk = (node.data as PipelineMediaSetNodeData | undefined)?.kind;
          return dk === 'unstructured' ? 'unstructured' : dk === 'manual' ? 'dataset' : 'media_set';
        })()}
        open={!!contextMenu}
        position={contextMenu?.position ?? { x: 0, y: 0 }}
        colorGroups={colorGroups}
        isCheckpoint={contextMenu ? checkpointNodeIds.includes(contextMenu.nodeId) : false}
        checkpointStrategy={resolveCheckpointStrategy(contextMenu ? checkpointStrategies[contextMenu.nodeId] : undefined)}
        currentColorGroupId={contextMenu ? (
          // The collapsed card itself isn't a group member — its id is
          // `cg-node-<groupId>`, so resolve straight to that group (it's
          // collapsed, so the entry reads "Expand colors").
          contextMenu.nodeId.startsWith('cg-node-')
            ? (colorGroups.find((g) => g.id === contextMenu.nodeId.slice('cg-node-'.length))?.id ?? null)
            : (colorGroups.find((g) => g.nodeIds.includes(contextMenu.nodeId))?.id ?? null)
        ) : null}
        onPaint={(groupId) => {
          if (contextMenu) paintNodeColor(contextMenu.nodeId, groupId);
          setContextMenu(null);
        }}
        onCreate={(name, color) => {
          if (contextMenu) createColorForNode(contextMenu.nodeId, name, color);
          setContextMenu(null);
        }}
        onPaste={handlePasteImport}
        currentReadMode={resolveReadMode(
          contextMenu
            ? (nodesRef.current.find((n) => n.id === contextMenu.nodeId)?.data as PipelineDatasetNodeData | undefined)?.defaultReadMode
            : undefined,
        )}
        onSelectReadMode={(mode) => { if (contextMenu) setNodeReadMode(contextMenu.nodeId, mode); }}
        onShowReadModeExample={() => setReadModeExampleOpen(true)}
        onAction={handleContextMenuAction}
        onClose={() => setContextMenu(null)}
      />

      <ReadModeExampleModal open={readModeExampleOpen} onClose={() => setReadModeExampleOpen(false)} />

      {(() => {
        const cp = checkpointStrategyNodeId ? searchNodes.find((n) => n.id === checkpointStrategyNodeId) : null;
        const liveNode = checkpointStrategyNodeId
          ? nodesRef.current.find((n) => n.id === checkpointStrategyNodeId)
          : undefined;
        const cpDatasetId = checkpointSourceDatasetId(liveNode);
        // The deliberate output node already spawned for this checkpoint, if
        // any. One scan does double duty: double-spawn guard + Edit routing.
        const existingOutput = cpDatasetId
          ? nodesRef.current.find(
              (n) => n.type === 'pipeline_output'
                && (n.data as PipelineOutputNodeData).sourceDatasetId === cpDatasetId,
            )
          : undefined;
        return (
          <CheckpointStrategyModal
            open={!!cp}
            artifactName={cp?.label ?? ''}
            artifactIcon={cp ? renderIconByName(cp.icon, 16, cp.color) : null}
            initialStrategy={resolveCheckpointStrategy(checkpointStrategyNodeId ? checkpointStrategies[checkpointStrategyNodeId] : undefined)}
            outputAvailable={!!cpDatasetId}
            onEditOutput={existingOutput ? () => {
              setActiveRailPanel('outputs');
              setSelectedOutputId((existingOutput.data as PipelineOutputNodeData).outputId);
              setCheckpointStrategyNodeId(null);
            } : undefined}
            onSave={(strategy) => {
              if (!checkpointStrategyNodeId) return;
              setCheckpointStrategy(checkpointStrategyNodeId, strategy);
              // 'output' = spawn (or reuse) a deliberate pipeline_output node
              // off the checkpoint's structural dataset, then open the panel
              // on it. The structural dataset stays the hidden intermediate;
              // the spawned node is the visible, browsable output.
              if (strategy === 'output' && cpDatasetId) {
                const outId = existingOutput
                  ? (existingOutput.data as PipelineOutputNodeData).outputId
                  : spawnOutputNode('dataset', checkpointStrategyNodeId, cpDatasetId, `Checkpoint for ${cp?.label ?? 'artifact'}`);
                setActiveRailPanel('outputs');
                setSelectedOutputId(outId);
              }
            }}
            onClose={() => setCheckpointStrategyNodeId(null)}
          />
        );
      })()}

      <RenameModal
        open={!!renameTarget}
        currentName={renameTarget?.name ?? ''}
        iconName="text-highlight"
        onSave={() => { setRenameTarget(null); }}
        onClose={() => setRenameTarget(null)}
      />

      {sourceDataModal && (
        <SourceDataModal
          credentialId={sourceDataModal.credentialId}
          integrationName={sourceDataModal.integrationName}
          excludeFileIds={existingDatasetIds}
          onConfirm={(datasets) => handleAddDatasets(datasets)}
          onClose={() => setSourceDataModal(null)}
        />
      )}

      {showAddDataToNode && (
        <AddDataToNodeModal
          key={`${addDataInitialView}-${addDataInitialIntegrationId ?? 'none'}-${addDataActiveSourceNodeId ?? 'none'}`}
          pipeline={pipeline}
          initialView={addDataInitialView}
          initialIntegrationId={addDataInitialIntegrationId}
          initialCredentials={addDataInitialCredentials}
          initialCredentialId={addDataInitialCredentialId}
          initialSourceFileId={addDataInitialSourceFileId}
          sourceNodeId={addDataActiveSourceNodeId}
          onSourceConnected={(payload) => {
            if (addDataActiveSourceNodeId) {
              pipelineActions.attachSourceConnection(addDataActiveSourceNodeId, payload);
            }
          }}
          onSyncComplete={() => {
            // Capture the source node id before resetting modal state, then
            // hand off to the per-source Import data picker so the user can
            // drop the freshly-synced datasets onto the canvas.
            const nodeId = addDataActiveSourceNodeId;
            setShowAddDataToNode(false);
            setAddDataInitialView('select');
            setAddDataInitialIntegrationId(null);
            setAddDataInitialCredentials({});
            setAddDataInitialCredentialId(null);
            setAddDataInitialSourceFileId(null);
            setAddDataActiveSourceNodeId(null);
            if (nodeId) pipelineActions.openImportDataForSource(nodeId);
          }}
          onClose={() => {
            setShowAddDataToNode(false);
            setAddDataInitialView('select');
            setAddDataInitialIntegrationId(null);
            setAddDataInitialCredentials({});
            setAddDataInitialCredentialId(null);
            setAddDataInitialSourceFileId(null);
            setAddDataActiveSourceNodeId(null);
          }}
          onAddSource={handleAddSourceNode}
        />
      )}
    </div>
    </PipelineCanvasProvider>
  );
}

export default function PipelineCanvas(props: Props) {
  return (
    <ReactFlowProvider>
      <PipelineCanvasInner {...props} />
    </ReactFlowProvider>
  );
}

// ───────────────────────────────────────────────────────── TOP BAR

function TopBar({ pipeline, onBack, onNew, onRename, onOpenInFiles, userId, onOpenDeploy }: { pipeline: PipelineRow; onBack: () => void; onNew?: () => void; onRename?: (next: string) => Promise<void> | void; onOpenInFiles?: (projectId: string, folderId?: string | null) => void; userId: string; onOpenDeploy: () => void }) {
  const fileBtnRef = useRef<HTMLButtonElement>(null);
  const helpBtnRef = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<{ kind: 'file' | 'help'; x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [moving, setMoving] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [confirmAction, setConfirmAction] = useState<'trash' | 'restore' | null>(null);
  // Drop rename / move / share / trash state if the open pipeline swaps under us.
  useEffect(() => { setRenaming(false); setMoving(false); setSharing(false); setConfirmAction(null); }, [pipeline.id]);
  // Favourite (pinned) — shared by the top-bar star + File ▸ Favorite item.
  const fav = useArtifactFavorite(pipeline.file_id);
  // Reversible trash — File ▸ Move to trash / Restore from trash.
  const trash = useArtifactTrash(pipeline.file_id);
  const fileItems = FILE_MENU_ITEMS.map((it) => {
    if (it.id === 'favorite') return { ...it, label: fav.pinned ? 'Unfavorite' : 'Favorite', iconName: 'star-empty' as const };
    if (it.id === 'trash') return trash.trashed
      ? { ...it, id: 'restore', label: 'Restore from trash…', iconName: 'history' as const }
      : { ...it, label: 'Move to trash…', iconName: 'trash' as const };
    return it;
  });

  const openMenu = (kind: 'file' | 'help', ref: React.RefObject<HTMLButtonElement | null>) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    setMenu({ kind, x: r.left, y: r.bottom + 4 });
  };

  const handleMenuAction = (id: string) => {
    setMenu(null);
    switch (id) {
      case 'new':
        onNew?.();
        break;
      case 'open':
        onBack();
        break;
      case 'rename':
        if (onRename) setRenaming(true);
        break;
      case 'move':
        setMoving(true);
        break;
      case 'share':
        setSharing(true);
        break;
      case 'favorite':
        fav.toggle();
        break;
      case 'trash':
        setConfirmAction('trash');
        break;
      case 'restore':
        setConfirmAction('restore');
        break;
      case 'copy-path':
        copyArtifactFullPath(pipeline.file_id, pipeline.name);
        break;
      // File: rename · move · share · favorite · trash —
      // Help: tour · hotkeys · aip · docs · updates · issue · feedback —
      // all pending backend wiring.
      default:
        break;
    }
  };

  return (
    <div className={styles.topBar}>
      <AppTopBar
        icon="flow-branch"
        iconColor="#3b82f6"
        onIconClick={onBack}
        flush
        shadedIcon
        content={
          <>
            <ArtifactBreadcrumb
              fileId={pipeline.file_id}
              name={pipeline.name}
              fallbackRoot={pipeline.project_id ? 'Project' : 'Pipeline Builder'}
              onOpenInFiles={onOpenInFiles}
              onRootClick={onBack}
              renameNode={renaming && onRename ? (
                <InlineRename
                  value={pipeline.name}
                  onSubmit={onRename}
                  onClose={() => setRenaming(false)}
                  checkAvailability={(n) => checkArtifactNameAvailable(pipeline.file_id, n)}
                  width={220}
                />
              ) : undefined}
              trailing={<FavoriteStar pinned={fav.pinned} onToggle={fav.toggle} size={14} />}
            />

            {/* File / Help — right after the route, mirroring the saved-Map top bar */}
            <span className={styles.topBarDivider} />
            <button ref={fileBtnRef} type="button" className={`${styles.menuBtn} ${menu?.kind === 'file' ? styles.menuBtnActive : ''}`} onClick={() => openMenu('file', fileBtnRef)}>File <ChevronDown size={11} /></button>
            <button ref={helpBtnRef} type="button" className={`${styles.menuBtn} ${menu?.kind === 'help' ? styles.menuBtnActive : ''}`} onClick={() => openMenu('help', helpBtnRef)}>Help <ChevronDown size={11} /></button>

            <div className={styles.topBarRight}>
              <button type="button" className={styles.iconBtn} aria-label="Undo">{renderIconByName('undo', 14, 'currentColor')}</button>
              <button type="button" className={styles.iconBtn} aria-label="Redo">{renderIconByName('redo', 14, 'currentColor')}</button>
              <div className={styles.btnGroup}>
                <button type="button" className={styles.btnSave}>
                  {renderIconByName('upload', 13, 'currentColor')}
                  <span>Save</span>
                </button>
                <button type="button" className={styles.btnDeploy} onClick={onOpenDeploy}>
                  {renderIconByName('build', 13, 'currentColor')}
                  <span>Deploy</span>
                </button>
              </div>
              <div className={`${styles.topBarDivider} ${styles.shareSep}`} />
              <button type="button" className={styles.btnShare} onClick={() => setSharing(true)}>
                {renderIconByName('people', 14, 'currentColor')}
                <span>Share</span>
              </button>
            </div>
          </>
        }
      />
      <PipelineNodeContextMenu
        open={!!menu}
        position={menu ?? { x: 0, y: 0 }}
        items={menu?.kind === 'help' ? HELP_MENU_ITEMS : fileItems}
        onAction={handleMenuAction}
        onClose={() => setMenu(null)}
        square
        backdrop
      />
      {moving && (
        <MoveArtifactModal
          userId={userId}
          fileId={pipeline.file_id}
          name={pipeline.name}
          fileType="pipeline"
          onClose={() => setMoving(false)}
        />
      )}
      {sharing && (
        <ShareResourceModal
          fileId={pipeline.file_id}
          name={pipeline.name}
          fileType="pipeline"
          onClose={() => setSharing(false)}
        />
      )}
      {confirmAction === 'trash' && (
        <ConfirmDialog
          icon="warning-sign"
          iconColor="#d9822b"
          title={<>Move <strong>{pipeline.name}</strong> to trash?</>}
          body="You will be able to restore it later from this menu."
          confirmLabel="Move to trash"
          onConfirm={async () => { await trash.trash(); setConfirmAction(null); }}
          onClose={() => setConfirmAction(null)}
        />
      )}
      {confirmAction === 'restore' && (
        <ConfirmDialog
          title={<>Do you want to restore <strong>{pipeline.name}</strong> from the trash?</>}
          confirmLabel="Restore"
          onConfirm={async () => { await trash.restore(); setConfirmAction(null); }}
          onClose={() => setConfirmAction(null)}
        />
      )}
    </div>
  );
}

// ───────────────────────────────────────────────────────── ACTION BAR

function ActionBar({
  onAddNodeData, onAddDataToNode, onUploadFromComputer, onEnterDataManually, datasetOpsEnabled, onSearch, onTransform, onSplit, onJoin, onModel,
}: {
  onAddNodeData: () => void;
  onAddDataToNode: () => void;
  onUploadFromComputer: () => void;
  onEnterDataManually: () => void;
  datasetOpsEnabled: boolean;
  onSearch: () => void;
  onTransform: () => void;
  onSplit: () => void;
  onJoin: () => void;
  onModel: () => void;
}) {
  const [addDataOpen, setAddDataOpen] = useState(false);
  const addDataAnchorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!addDataOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (!addDataAnchorRef.current) return;
      if (!addDataAnchorRef.current.contains(e.target as globalThis.Node)) {
        setAddDataOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setAddDataOpen(false); };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [addDataOpen]);

  const handleAddNodeData = () => { setAddDataOpen(false); onAddNodeData(); };
  const handleAddDataToNode = () => { setAddDataOpen(false); onAddDataToNode(); };
  const handleUploadFromComputer = () => { setAddDataOpen(false); onUploadFromComputer(); };
  const handleEnterDataManually = () => { setAddDataOpen(false); onEnterDataManually(); };

  return (
    <div className={styles.actionBar}>
      <ActionBtn label="Text">{renderIconByName('italic', 15, 'currentColor')}</ActionBtn>
      <ActionBtn label="Select">{renderIconByName('select', 15, 'currentColor')}</ActionBtn>
      <ActionBtn label="Remove">{renderIconByName('graph-remove', 15, 'currentColor')}</ActionBtn>
      <ActionBtn label="Layout">{renderIconByName('layout', 15, 'currentColor')}</ActionBtn>

      <ActionBtn label="Search" onClick={onSearch}>{renderIconByName('search', 15, 'currentColor')}</ActionBtn>

      <div ref={addDataAnchorRef} className={`${styles.addDataAnchor}${addDataOpen ? ` ${styles.addDataAnchorOpen}` : ''}`} style={{ marginLeft: 6 }}>
        <ActionBtn
          label="Add data"
          wide
          chevron
          active={addDataOpen}
          onClick={() => setAddDataOpen((v) => !v)}
          aria-haspopup="menu"
          aria-expanded={addDataOpen}
        >
          {renderIconByName('import', 15, 'currentColor')}
          <span className={styles.actionBtnChipText}>Add data</span>
        </ActionBtn>
        {addDataOpen && (
          <div className={styles.addDataMenu} role="menu">
            <button type="button" className={styles.addDataMenuItem} role="menuitem" onClick={handleAddNodeData}>
              <span className={styles.addDataMenuIcon}>{renderIconByName('import', 16, 'currentColor')}</span>
              <span className={styles.addDataMenuTitle}>Add data from Node</span>
            </button>
            <button type="button" className={styles.addDataMenuItem} role="menuitem" onClick={handleAddDataToNode}>
              <span className={styles.addDataMenuIcon}>{renderIconByName('database', 16, 'currentColor')}</span>
              <span className={styles.addDataMenuTitle}>Import data to Node</span>
            </button>
            <button type="button" className={styles.addDataMenuItem} role="menuitem" onClick={handleUploadFromComputer}>
              <span className={styles.addDataMenuIcon}>{renderIconByName('upload', 16, 'currentColor')}</span>
              <span className={styles.addDataMenuTitle}>Upload from your computer</span>
            </button>
            <button type="button" className={styles.addDataMenuItem} role="menuitem" onClick={handleEnterDataManually}>
              <span className={styles.addDataMenuIcon}>{renderIconByName('manually-entered-data', 16, 'currentColor')}</span>
              <span className={styles.addDataMenuTitle}>Enter data manually</span>
            </button>
          </div>
        )}
      </div>

      <ActionBtn label="Transform" disabled={!datasetOpsEnabled} onClick={onTransform}>
        {renderIconByName('path', 15, '#7C3AED')}
      </ActionBtn>
      <ActionBtn label="Split"     disabled={!datasetOpsEnabled} onClick={onSplit}>
        {renderIconByName('split-columns', 15, '#5cb87f')}
      </ActionBtn>
      <ActionBtn label="Join"      disabled={!datasetOpsEnabled} onClick={onJoin}>
        {renderIconByName('join-table', 15, '#5cb87f')}
      </ActionBtn>
      <ActionBtn label="Model"     disabled={!datasetOpsEnabled} onClick={onModel}>
        {renderIconByName('learning', 15, '#8B5CF6')}
      </ActionBtn>
    </div>
  );
}

function ActionBtn({
  label, children, wide, chevron, active, onClick, ...rest
}: {
  label: string;
  children?: React.ReactNode;
  wide?: boolean;
  chevron?: boolean;
  active?: boolean;
  onClick?: () => void;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'onClick'>) {
  const cls = [
    styles.actionBtn,
    wide ? styles.actionBtnWide : '',
    active ? styles.actionBtnActive : '',
  ].filter(Boolean).join(' ');
  return (
    <button type="button" className={cls} onClick={onClick} title={label} {...rest}>
      <span className={styles.actionBtnChip}>
        {children}
        {chevron && <ChevronDown size={11} />}
      </span>
      {!wide && <span className={styles.actionBtnLabel}>{label}</span>}
    </button>
  );
}

// ───────────────────────────────────────────────────────── LEFT TOOL RAIL

function LeftToolRail() {
  return null;
}

// ───────────────────────────────────────────────────────── RIGHT RAIL

function RightRail({
  activePanelId,
  onTogglePanel,
}: {
  activePanelId: string | null;
  onTogglePanel: (id: string) => void;
}) {
  // A registry-driven rail button — toggles its panel on/off via the
  // parent's activeRailPanel state.
  const renderPanelButton = (p: (typeof RIGHT_RAIL_PANELS)[number]) => {
    const active = activePanelId === p.id;
    return (
      <button
        key={p.id}
        type="button"
        className={`${styles.railBtn} ${active ? styles.railBtnActive : ''}`}
        aria-label={p.label}
        aria-pressed={active}
        title={p.label}
        onClick={() => onTogglePanel(p.id)}
      >
        {renderIconByName(p.iconName, 16, active ? '#1d4ed8' : '#6b7280')}
      </button>
    );
  };

  // Search leads the rail (top); the File-tree tool sits in the middle
  // band (in place of its old static placeholder); outputs + deploy stay
  // anchored at the bottom of the registry block. The remaining middle
  // buttons are still static placeholders that will migrate to
  // RIGHT_RAIL_PANELS as their subcomponents land.
  const searchPanel = RIGHT_RAIL_PANELS.find((p) => p.id === 'search');
  const filesPanel = RIGHT_RAIL_PANELS.find((p) => p.id === 'files');
  const trailingPanels = RIGHT_RAIL_PANELS.filter((p) => p.id !== 'search' && p.id !== 'files');

  return (
    <div className={styles.rightRail}>
      {searchPanel && renderPanelButton(searchPanel)}
      {filesPanel && renderPanelButton(filesPanel)}
      {trailingPanels.map(renderPanelButton)}
    </div>
  );
}

// ───────────────────────────────────────────────────────── ZOOM CONTROLS

function ZoomControls({
  onZoomIn, onZoomOut, onFit,
}: {
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFit: () => void;
}) {
  return (
    <div className={styles.zoomCluster}>
      <button type="button" className={styles.zoomBtn} onClick={onZoomIn} aria-label="Zoom in"><Plus size={13} /></button>
      <button type="button" className={styles.zoomBtn} onClick={onZoomOut} aria-label="Zoom out"><Minus size={13} /></button>
      <button type="button" className={styles.zoomBtn} onClick={onFit} aria-label="Fit view"><Maximize2 size={12} /></button>
    </div>
  );
}

// ───────────────────────────────────────────────────────── WELCOME CARD

function WelcomeIllustration() {
  return (
    <svg width={140} height={92} viewBox="0 0 140 92" aria-hidden focusable="false">
      <rect x="10" y="6" width="120" height="76" rx="6" fill="#fff" stroke="#cbd5e1" strokeWidth="1" />
      <rect x="10" y="6" width="120" height="14" rx="6" fill="#f3f4f6" />
      <circle cx="18" cy="13" r="1.6" fill="#cbd5e1" />
      <circle cx="24" cy="13" r="1.6" fill="#cbd5e1" />
      <circle cx="30" cy="13" r="1.6" fill="#cbd5e1" />
      <rect x="20" y="30" width="32" height="20" rx="2" fill="#e0e7ff" />
      <rect x="56" y="30" width="32" height="20" rx="2" fill="#e0e7ff" />
      <rect x="92" y="30" width="32" height="20" rx="2" fill="#e0e7ff" />
      <line x1="52" y1="40" x2="56" y2="40" stroke="#94a3b8" strokeWidth="1" />
      <line x1="88" y1="40" x2="92" y2="40" stroke="#94a3b8" strokeWidth="1" />
      <rect x="20" y="58" width="80" height="6" rx="2" fill="#f1f5f9" />
      <rect x="20" y="68" width="60" height="6" rx="2" fill="#f1f5f9" />
      <g transform="translate(2 60)">
        <rect width="34" height="26" rx="5" fill="#fff" stroke="#3b82f6" strokeWidth="1.5" />
        <rect x="6" y="6" width="22" height="3" rx="1" fill="#3b82f6" />
        <rect x="6" y="12" width="16" height="2" rx="1" fill="#bfdbfe" />
        <rect x="6" y="17" width="20" height="2" rx="1" fill="#bfdbfe" />
      </g>
      <text x="120" y="84" fontSize="9" fill="#94a3b8" textAnchor="end" fontFamily="-apple-system, BlinkMacSystemFont, sans-serif">»  »</text>
    </svg>
  );
}

interface WelcomeOption {
  id: string;
  icon: React.ReactNode;
  title: string;
  desc: string;
  onClick?: () => void;
}

function WelcomeCard({
  visible, onAddNodeData, onAddDataToNode, onUploadFromComputer, onEnterDataManually,
}: {
  visible: boolean;
  onAddNodeData: () => void;
  onAddDataToNode: () => void;
  onUploadFromComputer: () => void;
  onEnterDataManually: () => void;
}) {
  if (!visible) return null;

  // The four ways to introduce data — same icons + order as the toolbar's
  // "Add data" dropdown so the two surfaces read as one vocabulary.
  const options: WelcomeOption[] = [
    {
      id: 'node',
      icon: renderIconByName('import', 17, 'currentColor'),
      title: 'Add Node data',
      desc: 'Recommended if you have already ingested data into Node.',
      onClick: onAddNodeData,
    },
    {
      id: 'add-node',
      icon: renderIconByName('database', 17, 'currentColor'),
      title: 'Add data to Node',
      desc: 'Import data from outside Node and start using it now.',
      onClick: onAddDataToNode,
    },
    {
      id: 'upload',
      icon: renderIconByName('upload', 17, 'currentColor'),
      title: 'Upload from your computer',
      desc: 'Recommended if you have sample data available locally.',
      onClick: onUploadFromComputer,
    },
    {
      id: 'manual',
      icon: renderIconByName('manually-entered-data', 17, 'currentColor'),
      title: 'Enter data manually',
      desc: 'Type or paste a small amount of data to get started.',
      onClick: onEnterDataManually,
    },
  ];

  return (
    <div className={styles.welcomeWrap}>
      <div className={styles.welcomeCard} role="dialog" aria-label="Welcome to Pipeline Builder">
        <div className={styles.welcomeHeader}>
          <div className={styles.welcomeHeaderText}>
            <h2 className={styles.welcomeTitle}>Welcome to Pipeline Builder</h2>
            <p className={styles.welcomeSubtitle}>
              Get started by adding datasets, then define transform logic to derive target outputs.
            </p>
            <button type="button" className={styles.tourBtn}>
              <Info size={13} />
              <span>Take a tour</span>
            </button>
          </div>
          <div className={styles.welcomeIllustration}>
            <WelcomeIllustration />
          </div>
        </div>

        <ul className={styles.welcomeOptions}>
          {options.map((opt) => (
            <li key={opt.id}>
              <button type="button" className={styles.welcomeOption} onClick={opt.onClick}>
                <span className={styles.welcomeOptionIcon}>{opt.icon}</span>
                <span className={styles.welcomeOptionText}>
                  <span className={styles.welcomeOptionTitle}>{opt.title}</span>
                  <span className={styles.welcomeOptionDesc}>{opt.desc}</span>
                </span>
                <span className={styles.welcomeOptionArrow}>{renderIconByName('chevron-right', 15, 'currentColor')}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

// ───────────────────────────────────────────────────────── BOTTOM BAR

/** Identifies which tab the bottom panel is currently rendering.
 *  Selection is the live transient view (driven by canvas selection);
 *  pinned tabs survive selection changes and only disappear on × or
 *  when their underlying artifact is deleted. Suggestions is the
 *  static recommendations surface. Errors is the aggregated pipeline-
 *  errors list — only visible when at least one artifact has
 *  status='error', auto-hides otherwise. */
type ActiveBottomTab =
  | { kind: 'selection' }
  | { kind: 'suggestions' }
  | { kind: 'errors' }
  | { kind: 'pinned'; pinId: string };

/** A pinned artifact tab — anchored snapshot of a canvas node that
 *  the user wants to keep accessible while navigating to other nodes. */
interface PinnedTab {
  pinId: string;
  nodeId: string;
  label: string;
  /** Discriminates which preview surface to render and which chip
   *  icon to show in the tab strip. */
  variant: 'dataset' | 'split' | 'transform' | 'join' | 'model' | 'output' | 'media_set' | 'unstructured' | 'manual';
}

/** Compact descriptor of the current canvas selection used by both
 *  the tab strip (transient chip) and the pin action. Mirrors the
 *  PinnedTab fields minus `pinId`. */
interface TransientDescriptor {
  nodeId: string;
  label: string;
  variant: 'dataset' | 'split' | 'transform' | 'join' | 'model' | 'output' | 'media_set' | 'unstructured' | 'manual';
}

const BOTTOM_PANEL_MIN = 140;
const BOTTOM_PANEL_MAX_VH_RATIO = 0.75;

function tabIconForVariant(variant: PinnedTab['variant']): React.ReactNode {
  switch (variant) {
    case 'dataset':   return renderIconByName('th', 14, '#3b82f6');
    case 'split':     return renderIconByName('split-columns', 14, '#166534');
    case 'transform': return renderIconByName('path', 14, '#7C3AED');
    case 'join':      return renderIconByName('join-table', 14, '#166534');
    case 'model':     return renderIconByName('learning', 14, '#8B5CF6');
    case 'output':    return renderIconByName('add', 14, '#D97706');
    case 'media_set': return renderIconByName('media', 14, '#2d72d2');
    case 'unstructured': return renderIconByName('th', 14, '#5c7080');
    case 'manual':    return renderIconByName('th', 14, '#2D8659');
  }
}

/** Adapt a single-output OPERATOR node (transform_path / pipeline_join) to
 *  the shared OperatorPreviewData the bottom panel renders. Split has its
 *  own dual-branch surface; outputs preview as datasets; models + anything
 *  downstream of a model are preview-unavailable (Foundry parity, handled
 *  separately). Returns null for other node types. */
function buildOperatorData(node: Node): OperatorPreviewData | null {
  if (node.type === 'transform_path') {
    const d = node.data as PipelineTransformPathNodeData | undefined;
    if (!d) return null;
    return { kind: 'transform', name: d.name, status: d.status, errorMessage: d.errorMessage, outputDatasetId: d.outputDatasetId ?? null };
  }
  if (node.type === 'pipeline_join') {
    const d = node.data as PipelineJoinNodeData | undefined;
    if (!d) return null;
    return { kind: 'join', name: d.name, status: d.status, errorMessage: d.errorMessage, outputDatasetId: d.outputDatasetId ?? null };
  }
  return null;
}

interface DatasetPreview { datasetId: string; displayName?: string; hideAbout?: boolean }

/** How a node previews AS A DATASET (full-width rows + columns): a raw
 *  dataset shows itself (metadata sidebar + own name); an output shows the
 *  data it writes WITHOUT deploy — pre-deploy its already-materialised
 *  source content, post-deploy its produced dataset — under the OUTPUT's
 *  own name and with no sidebar (the panel is the artifact's preview, not
 *  its source dataset's identity). */
function previewDatasetForNode(node: Node): DatasetPreview | null {
  if (node.type === 'dataset') {
    const id = (node.data as PipelineDatasetNodeData | undefined)?.datasetId;
    return id ? { datasetId: id } : null;
  }
  if (node.type === 'pipeline_output') {
    const d = node.data as PipelineOutputNodeData | undefined;
    const id = d?.producedDatasetId ?? d?.sourceDatasetId ?? null;
    return id ? { datasetId: id, displayName: d?.name || 'Output', hideAbout: true } : null;
  }
  return null;
}

type PinnedResolution =
  | { kind: 'dataset'; datasetId: string; displayName?: string; hideAbout?: boolean }
  | { kind: 'split'; data: PipelineSplitNodeData }
  | { kind: 'operator'; data: OperatorPreviewData }
  | { kind: 'media_set'; nodeId: string; data: PipelineMediaSetNodeData }
  | { kind: 'unavailable' }
  | { kind: 'missing' }
  | null;

function BottomBar({
  expanded, onToggleExpanded, activeTab, onChangeTab,
  transient, transientAlreadyPinned, onPinTransient,
  pinnedTabs, onClosePinned,
  pipelineErrors, onGoToNode,
  selectedDatasetPreview, selectionPreviewUnavailable, selectedSplitData, selectedOperatorData,
  selectedMediaSetData,
  activePinnedResolution,
  panelHeight, onResize, resizing, onResizingChange,
}: {
  expanded: boolean;
  onToggleExpanded: () => void;
  activeTab: ActiveBottomTab;
  onChangeTab: (t: ActiveBottomTab) => void;
  transient: TransientDescriptor | null;
  transientAlreadyPinned: boolean;
  onPinTransient: () => void;
  pinnedTabs: PinnedTab[];
  onClosePinned: (pinId: string) => void;
  pipelineErrors: PipelineErrorEntry[];
  onGoToNode: (nodeId: string) => void;
  selectedDatasetPreview: DatasetPreview | null;
  selectionPreviewUnavailable: boolean;
  selectedSplitData: PipelineSplitNodeData | null;
  selectedOperatorData: OperatorPreviewData | null;
  selectedMediaSetData: { id: string; data: PipelineMediaSetNodeData } | null;
  activePinnedResolution: PinnedResolution;
  panelHeight: number;
  onResize: (h: number) => void;
  resizing: boolean;
  onResizingChange: (v: boolean) => void;
}) {
  // Drag handler attached to the resizer at the top of the bar. We listen
  // on `document` so the drag doesn't drop when the cursor leaves the
  // 5px-tall handle. When collapsed, dragging auto-expands the panel.
  const handleResizeStart = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startY = e.clientY;
    const startHeight = expanded ? panelHeight : 0;
    if (!expanded) onToggleExpanded();
    onResizingChange(true);

    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = 'ns-resize';
    document.body.style.userSelect = 'none';

    const onMove = (ev: MouseEvent) => {
      const dy = startY - ev.clientY;
      const max = Math.max(BOTTOM_PANEL_MIN, window.innerHeight * BOTTOM_PANEL_MAX_VH_RATIO);
      const next = Math.min(max, Math.max(BOTTOM_PANEL_MIN, startHeight + dy));
      onResize(next);
    };

    const onUp = () => {
      onResizingChange(false);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };

    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }, [expanded, panelHeight, onResize, onResizingChange, onToggleExpanded]);

  const panelClass = [
    styles.bottomPanel,
    expanded ? styles.bottomPanelOpen : '',
    resizing ? styles.bottomPanelResizing : '',
  ].filter(Boolean).join(' ');

  return (
    <div className={`${styles.bottomBarRoot} ${expanded ? styles.bottomBarRootOpen : ''}`}>
      <div
        className={`${styles.bottomResizer} ${resizing ? styles.bottomResizerActive : ''}`}
        onMouseDown={handleResizeStart}
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize bottom panel"
      />
      <div className={styles.bottomBar}>
        {/* Static — Selection preview (live transient view). */}
        <button
          type="button"
          className={`${styles.bottomTab} ${activeTab.kind === 'selection' ? styles.bottomTabActive : ''}`}
          onClick={() => onChangeTab({ kind: 'selection' })}
        >
          {renderIconByName('th', 14, '#3b82f6')}
          <span>Selection preview</span>
        </button>

        {/* Pin action — anchors the current transient as a sticky tab.
            Disabled when nothing's selected or the selection is already
            pinned (no-op). */}
        <button
          type="button"
          className={styles.bottomTab}
          onClick={onPinTransient}
          disabled={!transient || transientAlreadyPinned}
          title={!transient ? 'Select a node first' : (transientAlreadyPinned ? 'Already pinned' : 'Pin this preview')}
        >
          <PlusCircle size={14} color="#3b82f6" />
          <span>Preview</span>
        </button>

        {/* Transient chip — visual cue of what's currently selected.
            Hidden when the selection is already pinned (would be a
            redundant twin of the pinned tab below). Click acts as a
            shortcut to the Selection preview view. */}
        {transient && !transientAlreadyPinned && (
          <button
            type="button"
            className={`${styles.bottomTab} ${styles.bottomTabTransient} ${activeTab.kind === 'selection' ? styles.bottomTabActive : ''}`}
            onClick={() => onChangeTab({ kind: 'selection' })}
            title={transient.label}
          >
            {tabIconForVariant(transient.variant)}
            <span>{transient.label}</span>
          </button>
        )}

        {/* Static — Suggestions. */}
        <button
          type="button"
          className={`${styles.bottomTab} ${activeTab.kind === 'suggestions' ? styles.bottomTabActive : ''}`}
          onClick={() => onChangeTab({ kind: 'suggestions' })}
        >
          <img src="/logos/claude.svg" width={14} height={14} alt="" />
          <span>Suggestions</span>
        </button>

        {/* Pipeline errors — only present when at least one artifact
            is errored. Auto-disappears when the user resolves them
            (an effect upstream snaps active tab back to selection). */}
        {pipelineErrors.length > 0 && (
          <button
            type="button"
            className={`${styles.bottomTab} ${activeTab.kind === 'errors' ? styles.bottomTabActive : ''}`}
            onClick={() => onChangeTab({ kind: 'errors' })}
            title={`${pipelineErrors.length} ${pipelineErrors.length === 1 ? 'error' : 'errors'} on the canvas`}
          >
            {renderIconByName('error', 16, '#b91c1c')}
            <span style={{ color: '#b91c1c' }}>Pipeline errors</span>
          </button>
        )}

        {/* Visual separator between the static tab group and the
            pinned-tab list. Hidden when there are no pinned tabs so
            the strip stays tidy. */}
        {pinnedTabs.length > 0 && <span className={styles.bottomTabDivider} />}

        {/* Pinned tabs — survive selection changes; auto-closed when
            the underlying node is removed. */}
        {pinnedTabs.map((p) => {
          const isActive = activeTab.kind === 'pinned' && activeTab.pinId === p.pinId;
          return (
            <div
              key={p.pinId}
              className={`${styles.bottomTabPinned} ${isActive ? styles.bottomTabPinnedActive : ''}`}
            >
              <button
                type="button"
                className={styles.bottomTab}
                onClick={() => onChangeTab({ kind: 'pinned', pinId: p.pinId })}
                title={p.label}
              >
                {tabIconForVariant(p.variant)}
                <span>{p.label}</span>
              </button>
              <button
                type="button"
                className={styles.bottomTabClose}
                onClick={(e) => { e.stopPropagation(); onClosePinned(p.pinId); }}
                aria-label={`Close ${p.label}`}
                title="Close"
              >
                <X size={13} />
              </button>
            </div>
          );
        })}

        <div className={styles.bottomSpacer} />
        <button
          type="button"
          className={styles.bottomCollapse}
          onClick={onToggleExpanded}
          aria-label={expanded ? 'Collapse panel' : 'Expand panel'}
          aria-expanded={expanded}
        >
          {expanded ? <ChevronsDown size={16} /> : <ChevronsUp size={16} />}
        </button>
      </div>

      <div className={panelClass} style={{ height: expanded ? panelHeight : 0 }}>
        <BottomPanelContent
          activeTab={activeTab}
          selectedDatasetPreview={selectedDatasetPreview}
          selectionPreviewUnavailable={selectionPreviewUnavailable}
          selectedSplitData={selectedSplitData}
          selectedOperatorData={selectedOperatorData}
          selectedMediaSetData={selectedMediaSetData}
          activePinnedResolution={activePinnedResolution}
          pipelineErrors={pipelineErrors}
          onGoToNode={onGoToNode}
        />
      </div>
    </div>
  );
}

/** Foundry-parity empty state for a trained model + its downstream
 *  subgraph: their values only exist after a deploy-time inference run, so
 *  the canvas can't preview them. A clear message beats a stale/empty table. */
function BottomPanelUnavailableView() {
  return (
    <div className={styles.bottomPanelEmpty}>
      <div className={styles.bottomPanelEmptyIcon}>{renderIconByName('eye-off', 28, 'currentColor')}</div>
      <div className={styles.bottomPanelEmptyText} style={{ fontWeight: 600, color: 'var(--ws-text)' }}>
        Preview unavailable
      </div>
      <div className={styles.bottomPanelEmptyText}>
        Previews are not supported for trained models and their downstream nodes.
      </div>
    </div>
  );
}

function BottomPanelContent({
  activeTab, selectedDatasetPreview, selectionPreviewUnavailable, selectedSplitData, selectedOperatorData, selectedMediaSetData, activePinnedResolution,
  pipelineErrors, onGoToNode,
}: {
  activeTab: ActiveBottomTab;
  selectedDatasetPreview: DatasetPreview | null;
  selectionPreviewUnavailable: boolean;
  selectedSplitData: PipelineSplitNodeData | null;
  selectedOperatorData: OperatorPreviewData | null;
  selectedMediaSetData: { id: string; data: PipelineMediaSetNodeData } | null;
  activePinnedResolution: PinnedResolution;
  pipelineErrors: PipelineErrorEntry[];
  onGoToNode: (nodeId: string) => void;
}) {
  // Pipeline errors tab — aggregated view across all errored
  // artifacts on the canvas. The tab itself is hidden when this
  // list is empty (see BottomBar), and an upstream effect snaps the
  // active tab back to 'selection' in that case, so reaching this
  // branch with an empty list is rare.
  if (activeTab.kind === 'errors') {
    return <BottomPanelPipelineErrorsView errors={pipelineErrors} onGoToNode={onGoToNode} />;
  }

  // Pinned tab — render against the pin's resolved data. If the pin
  // is mid-cleanup (stale-effect hasn't fired yet) we render a polite
  // empty surface; the effect will pop the tab and snap back to
  // 'selection' on the next tick.
  if (activeTab.kind === 'pinned') {
    if (!activePinnedResolution || activePinnedResolution.kind === 'missing') {
      return (
        <div className={styles.bottomPanelEmpty}>
          <div className={styles.bottomPanelEmptyIcon}>
            {renderIconByName('th-derived', 28, 'currentColor')}
          </div>
          <div className={styles.bottomPanelEmptyText}>This artifact is no longer available.</div>
        </div>
      );
    }
    if (activePinnedResolution.kind === 'unavailable') {
      return <BottomPanelUnavailableView />;
    }
    if (activePinnedResolution.kind === 'split') {
      return <BottomPanelSplitView data={activePinnedResolution.data} />;
    }
    if (activePinnedResolution.kind === 'operator') {
      return <BottomPanelOperatorView data={activePinnedResolution.data} />;
    }
    if (activePinnedResolution.kind === 'media_set') {
      return activePinnedResolution.data.kind === 'unstructured' || activePinnedResolution.data.kind === 'manual'
        ? <BottomPanelUnstructuredDatasetView nodeId={activePinnedResolution.nodeId} data={activePinnedResolution.data} />
        : <BottomPanelMediaSetView nodeId={activePinnedResolution.nodeId} data={activePinnedResolution.data} />;
    }
    if (activePinnedResolution.kind === 'dataset') {
      return (
        <BottomPanelDatasetView
          datasetId={activePinnedResolution.datasetId}
          displayName={activePinnedResolution.displayName}
          hideAbout={activePinnedResolution.hideAbout}
        />
      );
    }
  }

  // Selection tab + selected artifact → render the right preview. Each
  // memo gates on a different node type so they can never conflict;
  // ordering here just sets a deterministic precedence (split = pair
  // semantics so its own surface; transform_path + pipeline_join share
  // the operator surface; dataset is the catch-all).
  // A model + its downstream subgraph aren't previewable (Foundry parity).
  if (activeTab.kind === 'selection' && selectionPreviewUnavailable) {
    return <BottomPanelUnavailableView />;
  }
  if (activeTab.kind === 'selection' && selectedSplitData) {
    return <BottomPanelSplitView data={selectedSplitData} />;
  }
  if (activeTab.kind === 'selection' && selectedOperatorData) {
    return <BottomPanelOperatorView data={selectedOperatorData} />;
  }
  if (activeTab.kind === 'selection' && selectedMediaSetData) {
    return selectedMediaSetData.data.kind === 'unstructured' || selectedMediaSetData.data.kind === 'manual'
      ? <BottomPanelUnstructuredDatasetView nodeId={selectedMediaSetData.id} data={selectedMediaSetData.data} />
      : <BottomPanelMediaSetView nodeId={selectedMediaSetData.id} data={selectedMediaSetData.data} />;
  }
  if (activeTab.kind === 'selection' && selectedDatasetPreview) {
    return (
      <BottomPanelDatasetView
        datasetId={selectedDatasetPreview.datasetId}
        displayName={selectedDatasetPreview.displayName}
        hideAbout={selectedDatasetPreview.hideAbout}
      />
    );
  }

  const text = activeTab.kind === 'selection'
    ? 'Select a single node to preview data'
    : 'No suggestions yet';
  return (
    <div className={styles.bottomPanelEmpty}>
      <div className={styles.bottomPanelEmptyIcon}>
        {renderIconByName('th-derived', 28, 'currentColor')}
      </div>
      <div className={styles.bottomPanelEmptyText}>{text}</div>
    </div>
  );
}
