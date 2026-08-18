// app/(app)/[slug]/dataprep/components/PrepCanvas.tsx
//
// The curation surface. Everything here runs on pointer events rather than
// native HTML5 drag-and-drop — one consistent model for all three gestures
// this canvas needs (drop a new node from the palette, reposition a node,
// draw a connection from a port), instead of mixing DnD's dataTransfer API
// with pointer tracking for the other two. DataPrepClient owns the actual
// state (nodes/edges/pan/zoom); this component is presentational plus the
// gesture entry points (onPointerDown handlers) that report back up.

'use client';

import { useRef, useState } from 'react';
import Image from 'next/image';
import { IconButton, Button, MenuButton, MenuItem, Modal, Search as CarbonSearch } from '@carbon/react';
import {
  ZoomIn, ZoomOut, FitToScreen, Close, SendAlt, DataUnstructured, OverflowMenuVertical, ChevronRight,
  Search, Undo, Redo, Arrange, Star, StarFilled, AddComment, WarningAltFilled,
  Db2Database, DocumentImport, DataVis_1, Upload,
} from '@carbon/icons-react';
import { OPERATOR_BY_ID } from '../operators';
import { CATEGORY_SHAPE, type CategoryShape } from '../categoryShape';
import type { OperatorCategory, PrepNode, PrepEdge, ConnectDraft } from '../types';
import { TIER_META } from '@/lib/datasets/tier';
import FromSourceStage from './FromSourceStage';
import CatalogTree, { type PickableTable } from '@/components/workspace/tabs/editor-carbon/CatalogTree';
import styles from '../dataprep.module.css';

// Carbon's renderIcon prop calls this with a `size` prop, same as any
// @carbon/icons-react icon — swap-in replacement for AiGenerate on the
// Coflow button. Sized up and nudged right of the default 16px slot via
// .coflowIcon so it doesn't read as cramped next to the label.
function RubixIcon() {
  return <Image src="/logos/rubix.svg" alt="" width={20} height={20} className={styles.coflowIcon} />;
}

// This canvas's own (56px) shape classes, keyed by the shared category→shape
// kind in categoryShape.ts — PaletteSidebar and ArtifactInspector each have
// their own differently-sized set for the same kinds.
const SHAPE_CLASS: Record<CategoryShape, string> = {
  circle: styles.nodeShapeCircle,
  diamond: styles.nodeShapeDiamond,
  tag: styles.nodeShapeTag,
  flag: styles.nodeShapeFlag,
};
const NODE_SHAPE_CLASS: Partial<Record<OperatorCategory, string>> = Object.fromEntries(
  Object.entries(CATEGORY_SHAPE).map(([cat, shape]) => [cat, SHAPE_CLASS[shape]]),
);

// Artifacts render as a solid-color icon badge (op.color fill, white glyph)
// + label beneath it — see dataprep.module.css for the reasoning.
// NODE_COL_WIDTH is the label's centering column; the icon square sits
// centered within it, so port math offsets from the icon's own edges, not
// the wider label column.
export const NODE_COL_WIDTH = 140;
export const ICON_SIZE = 56;
export const NODE_APPROX_HEIGHT = 90;
const ICON_OFFSET_X = (NODE_COL_WIDTH - ICON_SIZE) / 2;
// How far a port floats clear of the icon's own edge — previously the ports
// straddled the boundary (half overlapping the icon); now they sit fully
// outside it with room to breathe. Edge lines terminate at each port's own
// center (PORT_REACH - PORT_SIZE / 2 past the icon edge) rather than the
// icon's raw edge, so they still visually plug into the port instead of
// stopping short of it.
const PORT_SIZE = 14;
const PORT_REACH = 20;
const PORT_CENTER_OFFSET = PORT_REACH - PORT_SIZE / 2;

interface PrepCanvasProps {
  viewportRef: React.RefObject<HTMLDivElement | null>;
  nodes: PrepNode[];
  edges: PrepEdge[];
  selectedNodeId: string | null;
  /** Node actively being repositioned right now — lifted with a stronger
   * shadow while true, purely visual (see DataPrepClient's drag gesture). */
  draggingNodeId: string | null;
  pan: { x: number; y: number };
  zoom: number;
  connectDraft: ConnectDraft | null;
  onViewportPointerDown: (e: React.PointerEvent) => void;
  onWheelZoom: (e: React.WheelEvent) => void;
  onNodePointerDown: (nodeId: string, e: React.PointerEvent) => void;
  onOutputPortPointerDown: (nodeId: string, e: React.PointerEvent, fromPort?: string) => void;
  onDeleteNode: (nodeId: string) => void;
  onDeleteEdge: (edgeId: string) => void;
  onZoomStep: (dir: 1 | -1) => void;
  onFitToScreen: () => void;
  onQuickAdd: (operatorId: string) => void;
  onSubmitPrompt: (text: string) => void;
  /** Same handler ArtifactInspector's "From source" stage already reports
   *  through — "Add data" > "From connection" opens that same connector
   *  picker in a modal instead of requiring a node to exist first. */
  onCreateSourceArtifact: (connectorName: string, logoSrc: string, credentialId: string, service: string) => void;
  /** "Add data" > "Upload files" — visual only for now, same as the rest of
   *  this canvas (see file header): drops one node per chosen file, no
   *  actual upload. A real upload needs a catalog/schema destination this
   *  canvas doesn't have a concept of yet (unlike Warehouse Explorer's own
   *  UploadFilesModal flow, which is schema-scoped). */
  onUploadFiles: (files: File[]) => void;
  /** "Add data" > "Index data" (and the empty-state "+ Add Carbon data"
   *  shortcut) — opens the Index Catalog table picker directly instead of
   *  quick-adding a standalone "Index Data" source node first. Picking
   *  tables here drops one 'dataset' node per table straight onto the
   *  canvas, same handler SourceStage's own "Pull dataset(s)" uses. */
  onPullDatasets: (tables: PickableTable[]) => void;
}

// Multi-output nodes (Create samples' Estimation/Validation/Holdout) spread
// their ports evenly down the icon's trailing edge instead of one centered
// port; single-output nodes plug `outputs=undefined, portId=undefined` in
// here and get the same 28px (ICON_SIZE/2) center they always had — one
// formula covers both instead of a separate single-port code path.
function outputPortY(outputs: readonly string[] | undefined, portId?: string): number {
  const count = outputs?.length ?? 1;
  const index = outputs && portId ? Math.max(0, outputs.indexOf(portId)) : 0;
  return ((index + 1) / (count + 1)) * ICON_SIZE;
}

// Mirrors outputPortY exactly — named inputs (Append columns' Target/Source)
// spread down the icon's leading edge the same way named outputs spread
// down its trailing edge; single-input nodes plug `inputs=undefined,
// portId=undefined` in and get the same centered port they always had.
function inputPortY(inputs: readonly string[] | undefined, portId?: string): number {
  const count = inputs?.length ?? 1;
  const index = inputs && portId ? Math.max(0, inputs.indexOf(portId)) : 0;
  return ((index + 1) / (count + 1)) * ICON_SIZE;
}

function edgeGeometry(from: PrepNode, to: PrepNode, fromPort?: string, toPort?: string) {
  const fromOp = OPERATOR_BY_ID[from.operatorId];
  const toOp = OPERATOR_BY_ID[to.operatorId];
  const fromX = from.x + ICON_OFFSET_X + ICON_SIZE + PORT_CENTER_OFFSET;
  const fromY = from.y + outputPortY(fromOp?.outputs, fromPort);
  const toX = to.x + ICON_OFFSET_X - PORT_CENTER_OFFSET;
  const toY = to.y + inputPortY(toOp?.inputs, toPort);
  const dx = Math.max(40, Math.abs(toX - fromX) / 2);
  const path = `M ${fromX} ${fromY} C ${fromX + dx} ${fromY}, ${toX - dx} ${toY}, ${toX} ${toY}`;
  const midX = 0.125 * fromX + 0.375 * (fromX + dx) + 0.375 * (toX - dx) + 0.125 * toX;
  const midY = 0.125 * fromY + 0.375 * fromY + 0.375 * toY + 0.125 * toY;
  return { path, midX, midY };
}

export default function PrepCanvas({
  viewportRef,
  nodes,
  edges,
  selectedNodeId,
  draggingNodeId,
  pan,
  zoom,
  connectDraft,
  onViewportPointerDown,
  onWheelZoom,
  onNodePointerDown,
  onOutputPortPointerDown,
  onDeleteNode,
  onDeleteEdge,
  onZoomStep,
  onFitToScreen,
  onQuickAdd,
  onSubmitPrompt,
  onCreateSourceArtifact,
  onUploadFiles,
  onPullDatasets,
}: PrepCanvasProps) {
  const [prompt, setPrompt] = useState('');
  // Cosmetic only for now (no favorites list exists yet to persist into) —
  // same "visual-only" scope as the top bar's Run/Share/Publish/Schedule.
  const [favorited, setFavorited] = useState(false);
  // Top-right cluster: Coflow pops a small draft-with-AI panel (same
  // prompt/onSubmitPrompt the empty-state canvas already uses, just
  // reachable once the canvas isn't empty). Add data is a 4-option menu —
  // Index data opens the Index Catalog table picker directly (see
  // indexDataOpen below — picking tables drops 'dataset' nodes straight on
  // the canvas, no intermediate "Index Data" source node), Sample data
  // still quick-adds a node directly (same as the empty-state canvas's own
  // shortcut), From connection opens the same connector picker
  // ArtifactInspector's "From source" stage renders (in a passive modal
  // instead of requiring a node to exist first), and Upload files drives a
  // hidden <input type="file"> since that's the only way to open the
  // native file picker from a click handler.
  const [coflowOpen, setCoflowOpen] = useState(false);
  const [addDataOpen, setAddDataOpen] = useState(false);
  // "Add data" > "Index data" — same catalog → table picker as SourceStage's
  // own "Add data" row (CatalogTree, multi-select), just reached without an
  // "Index Data" node existing first.
  const [indexDataOpen, setIndexDataOpen] = useState(false);
  const [indexDataSearch, setIndexDataSearch] = useState('');
  const [pickedTables, setPickedTables] = useState<Map<string, PickableTable>>(new Map());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  const toggleIndexDataTable = (table: PickableTable) => {
    setPickedTables((prev) => {
      const next = new Map(prev);
      if (next.has(table.id)) next.delete(table.id);
      else next.set(table.id, table);
      return next;
    });
  };
  const closeIndexDataPicker = () => {
    setIndexDataOpen(false);
    setIndexDataSearch('');
    setPickedTables(new Map());
  };
  const pulledCount = pickedTables.size;
  const pullIndexData = () => {
    if (pulledCount === 0) return;
    onPullDatasets(Array.from(pickedTables.values()));
    closeIndexDataPicker();
  };

  return (
    <div
      ref={viewportRef}
      className={styles.canvasViewport}
      onPointerDown={onViewportPointerDown}
      onWheel={onWheelZoom}
    >
      <div className={styles.topToolCluster} onPointerDown={(e) => e.stopPropagation()}>
        <IconButton kind="ghost" size="sm" align="bottom" label="Search">
          <Search size={16} />
        </IconButton>
        <span className={styles.topToolDivider} />
        <IconButton kind="ghost" size="sm" align="bottom" label="Undo (Ctrl+Z)">
          <Undo size={16} />
        </IconButton>
        <IconButton kind="ghost" size="sm" align="bottom" label="Redo (Ctrl+Y)">
          <Redo size={16} />
        </IconButton>
        <span className={styles.topToolDivider} />
        <IconButton kind="ghost" size="sm" align="bottom" label="Fit view" onClick={onFitToScreen}>
          <FitToScreen size={16} />
        </IconButton>
        <IconButton kind="ghost" size="sm" align="bottom" label="Add layout">
          <Arrange size={16} />
        </IconButton>
        <span className={styles.topToolDivider} />
        <IconButton
          kind="ghost"
          size="sm"
          align="bottom"
          label={favorited ? 'Remove from favorites' : 'Add to favorites'}
          onClick={() => setFavorited((v) => !v)}
        >
          {favorited ? <StarFilled size={16} className={styles.topToolStarActive} /> : <Star size={16} />}
        </IconButton>
        <IconButton kind="ghost" size="sm" align="bottom" label="New comment">
          <AddComment size={16} />
        </IconButton>
      </div>

      <div className={styles.topRightCluster} onPointerDown={(e) => e.stopPropagation()}>
        <Button
          kind="ghost"
          size="sm"
          className={styles.coflowButton}
          renderIcon={RubixIcon}
          onClick={() => setCoflowOpen((v) => !v)}
        >
          Coflow
        </Button>
        <MenuButton label="Add data" kind="primary" size="sm">
          <MenuItem label="Index data" renderIcon={Db2Database} onClick={() => setIndexDataOpen(true)} />
          <MenuItem label="From connection" renderIcon={DocumentImport} onClick={() => setAddDataOpen(true)} />
          <MenuItem label="Sample data" renderIcon={DataVis_1} onClick={() => onQuickAdd('src-sample')} />
          <MenuItem label="Upload files" renderIcon={Upload} onClick={() => fileInputRef.current?.click()} />
        </MenuButton>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className={styles.hiddenFileInput}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            if (files.length) onUploadFiles(files);
            e.target.value = '';
          }}
        />
      </div>

      {coflowOpen && (
        <div className={styles.coflowPanel} onPointerDown={(e) => e.stopPropagation()}>
          <div className={styles.coflowPanelHeader}>
            <span className={styles.coflowPanelTitle}>Coflow</span>
            <IconButton kind="ghost" size="sm" label="Close" onClick={() => setCoflowOpen(false)}>
              <Close size={16} />
            </IconButton>
          </div>
          <textarea
            className={styles.promptInput}
            placeholder="Describe how you want to transform your data…"
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
          <div className={styles.promptActions}>
            <IconButton
              kind="primary"
              size="sm"
              label="Draft with AI"
              disabled={!prompt.trim()}
              onClick={() => {
                onSubmitPrompt(prompt.trim());
                setPrompt('');
                setCoflowOpen(false);
              }}
            >
              <SendAlt size={16} />
            </IconButton>
          </div>
        </div>
      )}

      <Modal
        open={addDataOpen}
        modalHeading="From connection"
        passiveModal
        size="sm"
        onRequestClose={() => setAddDataOpen(false)}
      >
        <FromSourceStage
          onCreateSourceArtifact={(connectorName, logoSrc, credentialId, service) => {
            onCreateSourceArtifact(connectorName, logoSrc, credentialId, service);
            setAddDataOpen(false);
          }}
        />
      </Modal>

      <Modal
        open={indexDataOpen}
        modalHeading="Index Catalog"
        passiveModal
        size="sm"
        onRequestClose={closeIndexDataPicker}
      >
        <div className={styles.indexDataPicker}>
          <CarbonSearch
            size="sm"
            labelText="Search catalog"
            placeholder="Search tables…"
            value={indexDataSearch}
            onChange={(e) => setIndexDataSearch(e.target.value)}
          />
          <div className={styles.indexDataTree}>
            <CatalogTree
              searchTerm={indexDataSearch}
              selectedTableIds={new Set(pickedTables.keys())}
              onToggleTable={toggleIndexDataTable}
            />
          </div>
          <Button kind="primary" size="sm" disabled={pulledCount === 0} onClick={pullIndexData}>
            Pull {pulledCount} dataset{pulledCount === 1 ? '' : 's'}
          </Button>
        </div>
      </Modal>

      <div className={styles.canvasContent} style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}>
        <svg className={styles.edgeLayer}>
          <defs>
            <marker id="dataprep-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" className={styles.edgeArrowHead} />
            </marker>
          </defs>
          {edges.map((edge) => {
            const from = nodeById.get(edge.fromNodeId);
            const to = nodeById.get(edge.toNodeId);
            if (!from || !to) return null;
            const { path } = edgeGeometry(from, to, edge.fromPort, edge.toPort);
            return <path key={edge.id} d={path} className={styles.edgePath} markerEnd="url(#dataprep-arrow)" />;
          })}
          {connectDraft && (() => {
            const from = nodeById.get(connectDraft.fromNodeId);
            if (!from) return null;
            const fromOp = OPERATOR_BY_ID[from.operatorId];
            const fromX = from.x + ICON_OFFSET_X + ICON_SIZE + PORT_CENTER_OFFSET;
            const fromY = from.y + outputPortY(fromOp?.outputs, connectDraft.fromPort);
            const dx = Math.max(40, Math.abs(connectDraft.toX - fromX) / 2);
            const d = `M ${fromX} ${fromY} C ${fromX + dx} ${fromY}, ${connectDraft.toX - dx} ${connectDraft.toY}, ${connectDraft.toX} ${connectDraft.toY}`;
            return <path d={d} className={styles.edgeDraft} />;
          })()}
        </svg>

        {edges.map((edge) => {
          const from = nodeById.get(edge.fromNodeId);
          const to = nodeById.get(edge.toNodeId);
          if (!from || !to) return null;
          const { midX, midY } = edgeGeometry(from, to, edge.fromPort, edge.toPort);
          return (
            <button
              key={`chip-${edge.id}`}
              type="button"
              className={styles.edgeChip}
              style={{ left: midX, top: midY }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => onDeleteEdge(edge.id)}
              aria-label="Remove connection"
              title="Remove connection"
            >
              <Close size={10} />
            </button>
          );
        })}

        {nodes.map((node) => {
          const op = OPERATOR_BY_ID[node.operatorId];
          if (!op) return null;
          const selected = node.id === selectedNodeId;
          const dragging = node.id === draggingNodeId;
          const shapeClass = NODE_SHAPE_CLASS[op.category] ?? '';
          // A Dataset node's badge is colored by its own real medallion
          // tier (lib/datasets/tier.ts — the same SSOT TierBadge.tsx and
          // CatalogTree's own tier dot read from), not the operator's fixed
          // category color every other node uses: two Dataset nodes on the
          // same canvas can be different tiers, so the color has to live on
          // the instance (node.tier), same reasoning as node.logoSrc
          // overriding op.icon per-instance. An UNTIERED one gets no color
          // plate at all — same plain chip treatment `op.plainIcon` gives a
          // node (a real connected source's brand logo, say) — rather than
          // a default green, so "Normal" reads as "nothing's been applied
          // to this yet," not as its own tier.
          const isUntieredDataset = node.operatorId === 'dataset' && !node.tier;
          const nodeColor = node.operatorId === 'dataset' && node.tier ? TIER_META[node.tier].color : op.color;
          const isLogo = Boolean(node.logoSrc) || Boolean(op.plainIcon) || isUntieredDataset;
          // clip-path (the tag shape) doesn't extend `border` along its
          // diagonal notch the way border-radius does for circle/square —
          // see the .nodeBackdropLogoTagBorder/Fill comment in the CSS.
          const isTagLogo = isLogo && shapeClass === styles.nodeShapeTag;
          // Named-input nodes (Append columns' Target/Source) are
          // "incomplete" until every port has an incoming edge — surfaced
          // as a warning badge rather than blocking anything, same
          // visual-only spirit as the rest of this canvas.
          const missingInputs = op.inputs?.filter(
            (portId) => !edges.some((ed) => ed.toNodeId === node.id && ed.toPort === portId),
          );
          return (
            <div
              key={node.id}
              data-node
              className={`${styles.node} ${selected ? styles.nodeSelected : ''} ${dragging ? styles.nodeDragging : ''}`}
              style={{ left: node.x, top: node.y, width: NODE_COL_WIDTH }}
              onPointerDown={(e) => onNodePointerDown(node.id, e)}
            >
              <div className={styles.nodeIconZone}>
                {isTagLogo ? (
                  <span className={`${styles.nodeBackdrop} ${styles.nodeShapeTag} ${styles.nodeBackdropLogoTagBorder}`}>
                    <span className={`${styles.nodeShapeTag} ${styles.nodeBackdropLogoTagFill}`} />
                  </span>
                ) : (
                  <span
                    className={`${styles.nodeBackdrop} ${isLogo ? styles.nodeBackdropLogo : ''} ${shapeClass}`}
                    style={isLogo ? undefined : { background: nodeColor }}
                  />
                )}
                {node.logoSrc ? (
                  <Image src={node.logoSrc} alt="" width={30} height={30} className={styles.nodeLogo} />
                ) : (
                  <op.icon
                    size={28}
                    className={`${styles.nodeGlyph} ${isUntieredDataset ? styles.nodeGlyphMuted : ''}`}
                  />
                )}
                <span className={styles.nodeOverflow} aria-hidden="true">
                  <OverflowMenuVertical size={14} />
                </span>

                {missingInputs && missingInputs.length > 0 && (
                  <span
                    className={styles.nodeWarningBadge}
                    title={`Connect the ${missingInputs.join(' and ')} input${missingInputs.length > 1 ? 's' : ''}`}
                  >
                    <WarningAltFilled size={12} />
                  </span>
                )}

                {(op.inputs ?? (op.hasInput !== false ? [undefined] : [])).map((portId) => (
                  <span
                    key={portId ?? '__default_in'}
                    data-port="in"
                    data-port-id={portId}
                    data-node-id={node.id}
                    style={{ top: inputPortY(op.inputs, portId), left: -PORT_REACH }}
                    className={`${styles.nodePort} ${styles.nodePortIn}`}
                  />
                ))}
                {op.inputs && op.inputs.length > 0 && (
                  <div className={styles.nodeInputLabels}>
                    {op.inputs.map((portId) => (
                      <span key={portId} className={styles.nodeInputLabel} style={{ top: inputPortY(op.inputs, portId) }}>
                        {portId}
                      </span>
                    ))}
                  </div>
                )}
                {(op.outputs ?? [undefined]).map((portId) => (
                  <span
                    key={portId ?? '__default'}
                    data-port="out"
                    data-port-id={portId}
                    style={{ top: outputPortY(op.outputs, portId), right: -PORT_REACH }}
                    className={`${styles.nodePort} ${styles.nodePortOut}`}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      onOutputPortPointerDown(node.id, e, portId);
                    }}
                  >
                    <ChevronRight size={12} className={styles.nodePortChevron} />
                  </span>
                ))}
                {op.outputs && op.outputs.length > 0 && (
                  <div className={styles.nodeOutputLabels}>
                    {op.outputs.map((portId) => (
                      <span key={portId} className={styles.nodeOutputLabel} style={{ top: outputPortY(op.outputs, portId) }}>
                        {portId}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <span className={styles.nodeLabel}>{node.label}</span>
            </div>
          );
        })}
      </div>

      {nodes.length === 0 && (
        <div className={styles.emptyState}>
          <span className={styles.emptyIcon}>
            <DataUnstructured size={28} />
          </span>
          <h2 className={styles.emptyTitle}>Start preparing your data</h2>
          <p className={styles.emptySubtitle}>
            
          </p>

          <div className={styles.promptBox}>
            <textarea
              className={styles.promptInput}
              placeholder="Describe how you want to transform your data…"
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
            />
            <div className={styles.promptActions}>
              <IconButton
                kind="primary"
                size="sm"
                label="Draft with AI"
                disabled={!prompt.trim()}
                onClick={() => {
                  onSubmitPrompt(prompt.trim());
                  setPrompt('');
                }}
              >
                <SendAlt size={16} />
              </IconButton>
            </div>
          </div>

          <div className={styles.emptyActions}>
            <button type="button" className={styles.emptyActionBtn} onClick={() => setIndexDataOpen(true)}>
              + Add Carbon data
            </button>
            <button type="button" className={styles.emptyActionBtn} onClick={() => onQuickAdd('src-file')}>
              Connect a source
            </button>
            <button type="button" className={styles.emptyActionBtn} onClick={() => onQuickAdd('src-sample')}>
              Load a sample
            </button>
          </div>
        </div>
      )}

      <div className={styles.zoomCluster}>
        <IconButton kind="ghost" size="sm" label="Zoom out" onClick={() => onZoomStep(-1)}>
          <ZoomOut size={16} />
        </IconButton>
        <span className={styles.zoomLabel}>{Math.round(zoom * 100)}%</span>
        <IconButton kind="ghost" size="sm" label="Zoom in" onClick={() => onZoomStep(1)}>
          <ZoomIn size={16} />
        </IconButton>
        <IconButton kind="ghost" size="sm" label="Fit to screen" onClick={onFitToScreen}>
          <FitToScreen size={16} />
        </IconButton>
      </div>
    </div>
  );
}
