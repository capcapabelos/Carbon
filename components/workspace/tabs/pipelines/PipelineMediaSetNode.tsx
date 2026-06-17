'use client';

// components/workspace/tabs/pipelines/PipelineMediaSetNode.tsx
// Canvas artifact for an uploaded media set (the Data Connection "Subir datos
// estáticos" flow). A leaf input — emits edges, receives none — so it mirrors
// the dataset node's shape (ArtifactCard + a right source handle) plus a
// media-set corner badge and a Snapshot/Incremental read-mode selector that
// sits beneath the card.

import React, { memo, useState } from 'react';
import { Handle, Position, type NodeProps } from 'reactflow';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import { useHoverIsland, useNodeReadMode, usePipelineActions } from './pipelineActionsContext';
import type { ReadMode } from '@/lib/pipelines/readMode';
import ArtifactCard from './artifact/ArtifactCard';
import ArtifactEditPill from './ArtifactEditPill';
import HoverActionIsland from './HoverActionIsland';
import styles from './pipelineCanvas.module.css';

export interface MediaSetItem {
  name: string;
  size: number;
  type: string;
}

export interface UnstructuredColumn {
  name: string;
  type: string;
  nullable: boolean;
}

export interface PipelineMediaSetNodeData {
  /** "Media set - <timestamp>" / "dataset-<timestamp>" minted at spawn. */
  name: string;
  /** Discriminates the upload artifact. Absent = 'media_set' (legacy). An
   *  'unstructured' node renders as a dataset artifact (but isn't one). */
  kind?: 'media_set' | 'unstructured' | 'manual';
  /** Media-set kind only — footer summary: "PNG image" / "Multimodal". */
  schemaLabel?: string;
  multimodal?: boolean;
  /** Unstructured kind only — columns parsed from a structured file
   *  (CSV/TSV…); empty/undefined → "No schema" (a photo / binary). */
  schema?: UnstructuredColumn[];
  /** "Enter data manually" tables — the rows the user typed, keyed by column
   *  name. Drives the Selection-preview grid. */
  manualRows?: Record<string, string>[];
  defaultReadMode?: ReadMode;
  /** Uploaded file metadata (names/sizes/types) — drives the bottom-panel
   *  Selection preview. The bytes aren't persisted; session thumbnails live
   *  in the ephemeral mediaSetPreviewStore. */
  items?: MediaSetItem[];
  /** ISO spawn time — shown as the ingest timestamp + About metadata. */
  createdAt?: string;
  /** Stable output id minted at spawn (parity with the model/bootstrap
   *  nodes) so downstream wiring resolves before any deploy. */
  producedDatasetId?: string;
  /** True when this node was IMPORTED from an existing first-class media set /
   *  unstructured dataset (Add data) — producedDatasetId points at the REAL,
   *  already-materialised backing dataset. Tells the canvas to NEVER ensure a
   *  schema-only row over it (would clobber its schema) nor clean it up on node
   *  delete (would drop the original Project & Files artifact). */
  imported?: boolean;
}

const MEDIA_SET_COLOR = '#2d72d2';
const MEDIA_SET_TINT = 'rgba(45, 114, 210, 0.10)';
// Unstructured dataset reads as an INTERMEDIATE dataset (a dataset-shaped
// artifact that isn't a first-class dataset) — muted slate, not the blue.
const UNSTRUCTURED_COLOR = '#5c7080';
const UNSTRUCTURED_TINT = 'rgba(92, 112, 128, 0.10)';
// A manually-entered table is a DELIBERATE first-class dataset (service=
// 'manual') authored on the canvas — its own green identity (matching the
// editor) over the same dataset-shaped silhouette.
const MANUAL_COLOR = '#2D8659';
const MANUAL_TINT = 'rgba(45, 134, 89, 0.10)';

function PipelineMediaSetNodeImpl({ id, data, selected }: NodeProps<PipelineMediaSetNodeData>) {
  // Per-node action island (Transform/Split/Join/Model/Output) — same
  // affordance datasets get, so a media set is a first-class upstream source.
  const { openId, setOpenId } = useHoverIsland();
  const actions = usePipelineActions();
  const islandOpen = openId === id;
  const [menuExpanded, setMenuExpanded] = useState(false);
  // Propagated computation mode — drives the footer "Incremental" pill, set
  // from the right-click Read mode submenu. Leaf source, so this is its own mode.
  const readMode = useNodeReadMode(id);

  // An unstructured dataset renders as a (grey, "not first-class") dataset
  // artifact: dataset glyph, a column count or "No schema". A media set keeps
  // the blue media card + corner badge.
  // Two dataset-shaped kinds share the "not-media" silhouette + the
  // restricted Transform/Split/Explain/Output menu: 'unstructured' (an
  // intermediate upload) and 'manual' (a deliberate hand-authored dataset).
  const isUnstructured = data.kind === 'unstructured';
  const isManual = data.kind === 'manual';
  const datasetLike = isUnstructured || isManual;
  const glyphColor = isManual ? MANUAL_COLOR : isUnstructured ? UNSTRUCTURED_COLOR : MEDIA_SET_COLOR;
  const glyphTint = isManual ? MANUAL_TINT : isUnstructured ? UNSTRUCTURED_TINT : MEDIA_SET_TINT;
  const glyphIcon = isManual ? 'manually-entered-data' : isUnstructured ? 'th' : 'media';
  const cols = data.schema?.length ?? 0;
  const meta = datasetLike
    ? (cols > 0 ? `${cols} column${cols === 1 ? '' : 's'}` : 'No schema')
    : data.schemaLabel;

  return (
    <div className={styles.dsNodeWrapper}>
      <ArtifactCard
        selected={selected}
        icon={renderIconByName(glyphIcon, 18, glyphColor)}
        iconTint={glyphTint}
        iconColor={glyphColor}
        title={data.name}
        meta={meta}
        readMode={readMode}
        onClick={() => setOpenId(islandOpen ? null : id)}
        statusBadge={datasetLike ? undefined : (
          <span
            style={{
              position: 'absolute', top: -8, right: -8, zIndex: 3,
              width: 22, height: 22, borderRadius: 6, background: MEDIA_SET_COLOR,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              boxShadow: '0 1px 3px rgba(0,0,0,.25)',
            }}
          >
            {renderIconByName('media', 12, '#fff')}
          </span>
        )}
        handles={<Handle type="source" position={Position.Right} className={styles.handle} />}
      />

      {/* Edit affordance — a manual table re-opens the full-screen table
          editor (seeded with its schema + rows), like every other editable
          artifact. Only the manual kind has an in-canvas editor to return to. */}
      {islandOpen && isManual && (
        <ArtifactEditPill onClick={() => actions?.editManualTable?.(id)} />
      )}

      {islandOpen && data.producedDatasetId && (
        <HoverActionIsland
          datasetId={data.producedDatasetId}
          sourceNodeId={id}
          displayName={data.name}
          sourceKind="dataset"
          expanded={menuExpanded}
          onExpandedChange={setMenuExpanded}
          // A manual table is a first-class dataset → the FULL menu. Only an
          // unstructured upload offers the restricted set (no Join / Trained
          // model; outputs is just New dataset).
          ops={isUnstructured ? ['transform', 'split', 'explain', 'output'] : undefined}
          outputs={isUnstructured ? ['new-dataset'] : undefined}
        />
      )}
    </div>
  );
}

export default memo(PipelineMediaSetNodeImpl);
