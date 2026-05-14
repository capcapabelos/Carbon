'use client';

// components/workspace/tabs/pipelines/PipelineOutputNode.tsx
// ═══════════════════════════════════════════════════════════════════
// Output artifact — the canvas endpoint of a pipeline. Three flavours
// share this component, discriminated by `data.kind`:
//
//   dataset       → "New dataset <when>"       — green BP `th-add` icon
//   object_type   → "New object type"          — amber BP `cube-add` icon
//   time_series   → "New time series sync …"   — red BP `timeline-line-chart` icon
//
// Outputs are what eventually gets DEPLOYED — they're the terminal
// node every chain (transforms / joins / splits) flows into. Until
// the deploy pipeline is wired, the node sits at status='pending'
// and shows "Not yet deployed" in the meta row. The pipeline's
// auto-save persists the node as part of `spec.nodes` so a refresh
// brings it back; no separate DB table needed for the MVP.
//
// Composes the canonical ArtifactCard so the chrome (geometry, state
// rings, badge slot, footer) matches every other artifact family on
// the canvas. The kind discriminator only drives the icon + tint.
// ═══════════════════════════════════════════════════════════════════

import React, { memo } from 'react';
import { Handle, Position, type NodeProps } from 'reactflow';
import { useHoverIsland, usePipelineActions } from './PipelineCanvas';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import ArtifactEditPill from './ArtifactEditPill';
import ArtifactCard, { ArtifactFooterDot } from './artifact/ArtifactCard';
import styles from './pipelineCanvas.module.css';

export type PipelineOutputKind = 'dataset' | 'object_type' | 'time_series';

export interface PipelineOutputNodeData {
  outputId: string;
  kind: PipelineOutputKind;
  name: string;
  /** Upstream dataset feeding this output. The canvas edge synthesis
   *  draws an inbound edge from this id to the output node. */
  sourceDatasetId: string;
  /** Deployment status. All outputs are 'pending' until the deploy
   *  pipeline lands; this prop is here so the surface is forward-
   *  compatible without a later breaking change. */
  status?: 'pending' | 'deployed';
}

interface KindMeta {
  /** Pre-rendered icon glyph at 16px — created once at module load so
   *  every node instance reuses the same React element. */
  icon: React.ReactNode;
  /** Solid colour for the icon glyph and any future kind-specific
   *  accents. */
  color: string;
  /** iconBox tint — colour at 10% alpha. */
  tint: string;
}

// Each output kind reuses a family hue + a Blueprint glyph so the
// output reads as "this becomes an X" at a glance:
//   dataset     → green  #2D8659 + `th-add`              (matches Datasets tab
//                  chip + PipelineDatasetNode iconBox)
//   object_type → amber  #E07B39 + `cube-add`            ("create a new object
//                  type" — parallels the `-add` suffix in th-add for new
//                  dataset, so the three sink kinds share the "new X" pattern)
//   time_series → red    #dc2626 + `timeline-line-chart` (line-over-time is the
//                  most universally recognized "time series" glyph in the BP
//                  catalog — keeps the family pattern with the other two)
const KIND_META: Record<PipelineOutputKind, KindMeta> = {
  dataset: {
    icon:  renderIconByName('th-add', 18, '#2D8659'),
    color: '#2D8659',
    tint:  'rgba(45, 134, 89, 0.10)',
  },
  object_type: {
    icon:  renderIconByName('cube-add', 18, '#E07B39'),
    color: '#E07B39',
    tint:  'rgba(224, 123, 57, 0.10)',
  },
  time_series: {
    icon:  renderIconByName('timeline-line-chart', 18, '#dc2626'),
    color: '#dc2626',
    tint:  'rgba(220, 38, 38, 0.10)',
  },
};

/** Human-readable default name per output kind. Matches the Foundry
 *  pattern — the dataset / time-series variants get a date suffix so
 *  consecutive creates don't collide; object types stay bare and the
 *  user is expected to rename. */
export function makeDefaultOutputName(kind: PipelineOutputKind, now: Date = new Date()): string {
  const fmt = now.toLocaleString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
  });
  switch (kind) {
    case 'dataset':     return `New dataset ${fmt}`;
    case 'object_type': return 'New object type';
    case 'time_series': return `New time series sync ${fmt}`;
  }
}

function PipelineOutputNodeImpl({ id, data, selected }: NodeProps<PipelineOutputNodeData>) {
  const meta = KIND_META[data.kind];
  const { openId, setOpenId } = useHoverIsland();
  const actions = usePipelineActions();
  const islandOpen = openId === id;

  // Double-click → open the detail builder for this output. Only
  // object_type is wired today; dataset / time_series fall through
  // and the dblclick is a no-op until their builders land.
  const handleOpen = () => {
    if (data.kind === 'object_type') {
      actions?.openObjectTypeBuilder?.(id);
    }
  };

  const statusLabel = data.status === 'deployed' ? 'Deployed' : 'Not yet deployed';

  return (
    <div className={styles.tpNodeWrapper}>
      <ArtifactCard
        selected={selected}
        compact
        icon={meta.icon}
        iconTint={meta.tint}
        iconColor={meta.color}
        title={data.name}
        meta={
          <>
            <ArtifactFooterDot />
            {statusLabel}
          </>
        }
        onClick={() => setOpenId(islandOpen ? null : id)}
        onDoubleClick={handleOpen}
        handles={
          // Outputs only have an inbound handle — they're terminal in
          // the DAG. No downstream connections possible.
          <Handle type="target" position={Position.Left} className={styles.handle} />
        }
      />

      {/* Edit pill — same canonical affordance the artifact nodes
       *  use. Only object_type has a builder wired today; dataset
       *  and time_series outputs hide the pill until their builders
       *  land (rendering disabled would be louder than necessary). */}
      {islandOpen && data.kind === 'object_type' && (
        <ArtifactEditPill onClick={handleOpen} />
      )}
    </div>
  );
}

export default memo(PipelineOutputNodeImpl);
