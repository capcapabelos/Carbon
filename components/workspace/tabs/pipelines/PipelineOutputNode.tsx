'use client';

// components/workspace/tabs/pipelines/PipelineOutputNode.tsx
// ═══════════════════════════════════════════════════════════════════
// Output artifact — the canvas endpoint of a pipeline. Two flavours
// share this component, discriminated by `data.kind`:
//
//   dataset       → "New dataset <when>"       — green BP `th-add` icon
//   object_type   → "New object type"          — amber BP `cube-add` icon
//
// Outputs are what eventually gets DEPLOYED — they're the terminal
// node every chain (transforms / joins / splits) flows into. The
// pipeline's auto-save persists the node as part of `spec.nodes`
// so a refresh brings it back; no separate DB table needed.
//
// Composes the canonical ArtifactCard so the chrome (geometry, state
// rings, badge slot, footer) matches every other artifact family on
// the canvas. The kind discriminator only drives the icon + tint.
// ═══════════════════════════════════════════════════════════════════

import React, { memo } from 'react';
import { Handle, Position, type NodeProps } from 'reactflow';
import { Loader2 } from 'lucide-react';
import { useHoverIsland, usePipelineActions, useNodeReadMode } from './pipelineActionsContext';
import { usePipelineOutputs } from './pipelineCanvasContext';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import Tooltip from '@/components/ui/Tooltip';
import ArtifactEditPill from './ArtifactEditPill';
import ArtifactCard, { ArtifactFooterDot } from './artifact/ArtifactCard';
import OutputDeployedActions from './OutputDeployedActions';
import styles from './pipelineCanvas.module.css';

export type PipelineOutputKind = 'dataset' | 'object_type';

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
  /** Per-column base-type override. Keys are upstream column names;
   *  values are canonical base-type names (`String`, `Integer`, etc.
   *  from `BASE_TYPES`). Persisted through the canvas spec auto-save
   *  so the user's edits survive page reloads and back/forward
   *  navigation. Missing entries fall through to the column's
   *  upstream physical type. */
  typeOverrides?: Record<string, string>;
  /** Column names the user manually excluded from the output payload.
   *  Plain array (not Set) so the JSON round-trip is clean. The detail
   *  view materialises it to a Set on the fly. */
  excludedColumns?: string[];
  /** Renamed-column overrides keyed by the UPSTREAM column name.
   *  Value is the display / target name the user typed in the detail
   *  view. Missing entries fall through to the upstream name (raw for
   *  dataset outputs, Title Case for object_type outputs). Empty
   *  values are dropped so the entry never persists "" — that would
   *  surface as a blank input forever. */
  columnNames?: Record<string, string>;
  /** Columns the user added manually (via "+ Add column" /
   *  "+ Add property"). Foundry parity: these don't exist in the
   *  upstream schema, so they ship as a hard error ("no matching
   *  column found in upstream") until the user either deletes them
   *  or wires them to an expression / default. */
  addedColumns?: AddedColumn[];
  /** ISO timestamp set when the user clicks "Use upstream schema".
   *  Acts as the "normalised at" marker: while this is set, every
   *  warning that would derive from the user's own edits (mismatch
   *  / unsupported / excluded / unmatched-added) is suppressed —
   *  the user has explicitly accepted the current stack as canonical.
   *  Any subsequent edit to `typeOverrides` / `excludedColumns` /
   *  `addedColumns` auto-resets this to `null` so the warnings reappear
   *  until the user normalises again. */
  normalizedAt?: string | null;
  /** Dataset row id this output produced on its last successful deploy.
   *  Written by the deploy worker; re-deploys reuse the same id so
   *  downstream consumers (other pipelines, dashboards) keep their
   *  references intact. `null` / missing until the first deploy lands.
   *  Set only when `kind === 'dataset'`. */
  producedDatasetId?: string | null;
  /** Object-type id this output produced on its last successful
   *  deploy. Same lifecycle as `producedDatasetId` but for
   *  `kind === 'object_type'` outputs — the deploy worker upserts
   *  into this id on re-deploys to preserve any inbound links and
   *  the Model Manager's view of the type. */
  producedObjectTypeId?: string | null;
  /** User-chosen icon + colour for `kind === 'object_type'` outputs.
   *  Picked via the IconColorPicker in the detail view, persisted
   *  through the canvas spec auto-save, propagated everywhere the
   *  output is rendered (canvas node, outputs panel, deploy panel)
   *  and written to the `object_types` row on deploy so the Model
   *  Manager picks them up too. `undefined` falls back to the
   *  object-type family defaults (`cube` + amber #E07B39). */
  iconName?: string;
  iconColor?: string;
  /** Plural-form name for `kind === 'object_type'` outputs.
   *  Persisted alongside `name`; written to `object_types.plural_name`
   *  on deploy. `undefined` falls back to `${name}s`. */
  pluralName?: string;
  /** ISO timestamp of the last successful deploy of THIS output. Lets
   *  the canvas surface "Deployed 3m ago" instead of just "Deployed",
   *  and tells downstream views when the produced dataset was last
   *  refreshed. Written by the deploy worker. */
  deployedAt?: string | null;
  /** Transient deploy-in-flight signal. Set by the deploy panel's
   *  SSE handler when the worker flips this output's task to
   *  `running`, cleared when the task lands `done` / `failed`.
   *  NOT persisted — exists only in the in-memory node state so the
   *  canvas footer flips to "Deploying…" with a spinner while the
   *  build is happening, then transitions to "Deployed and built"
   *  the moment the worker finishes. */
  buildState?: 'running' | null;
  /** How the deploy materialiser commits this output's rows on top
   *  of the previous build. See `lib/pipelines/writeMode.ts` for the
   *  full catalog. Missing / unknown values resolve to `'default'`. */
  writeMode?: import('@/lib/pipelines/writeMode').WriteMode;
  /** Upstream column names that act as the primary key for write
   *  modes that need one (`snapshot_replace`, `append_new`). The list
   *  is ordered as the user picked them, which lets the materialiser
   *  emit a deterministic `ON CONFLICT (...)` / `GROUP BY` clause.
   *  Ignored by modes that don't need PKs — kept around so toggling
   *  the user's chosen mode doesn't lose their picks. */
  writeModePrimaryKeys?: string[];
  /** Build-time data expectations on this output. A failed expectation
   *  fails the dataset build. See `lib/pipelines/dataExpectations.ts`
   *  for the catalog. Empty / missing → no checks. */
  expectations?: import('@/lib/pipelines/dataExpectations').DataExpectation[];
  /** Warehouse destination (catalog + schema) where this output dataset
   *  lands — chosen via the "Select location" popover. Missing → the DB
   *  trigger assigns the workspace's `main.default`. Persisted on the spec. */
  warehouseDestination?: import('@/components/sources/newsource/WarehouseDestinationCard').WarehouseDestination;
}

export interface AddedColumn {
  /** User-given name. Seeded as `new_column`, `new_column_1`, ...
   *  but freely editable. */
  name: string;
  /** Canonical base type from BASE_TYPES. Seeded as `String`. */
  type: string;
}

interface KindMeta {
  /** "Not yet deployed" glyph — uses the `-add` suffix variant so the
   *  pending output reads as "this will become a new X". */
  iconPending: React.ReactNode;
  /** "Deployed and built" glyph — bare variant matching the regular
   *  artifact icon used elsewhere in the workspace (Datasets tab,
   *  ObjectType tab, etc.). Drops the `+` once the artefact actually
   *  exists in the workspace. */
  iconDeployed: React.ReactNode;
  /** Solid colour for the icon glyph and any future kind-specific
   *  accents. */
  color: string;
  /** iconBox tint — colour at 10% alpha. */
  tint: string;
}

// Each output kind reuses a family hue + a Blueprint glyph so the
// output reads as "this becomes an X" at a glance, then flips to the
// bare equivalent ("this IS an X") once the artefact is materialised:
//   dataset     → green  #2D8659  `th-add`     → `th`              (Datasets-tab regular icon)
//   object_type → amber  #E07B39  `cube-add`   → `cube`            (ObjectType-tab regular icon)
const KIND_META: Record<PipelineOutputKind, KindMeta> = {
  dataset: {
    iconPending:  renderIconByName('th-add', 18, '#2D8659'),
    iconDeployed: renderIconByName('th',     18, '#2D8659'),
    color: '#2D8659',
    tint:  'rgba(45, 134, 89, 0.10)',
  },
  object_type: {
    iconPending:  renderIconByName('cube-add', 18, '#E07B39'),
    iconDeployed: renderIconByName('cube',     18, '#E07B39'),
    color: '#E07B39',
    tint:  'rgba(224, 123, 57, 0.10)',
  },
};

const DEPLOYED_GREEN = '#2D8659';
const DEPLOYING_BLUE = '#2563eb';

/** Human-readable default name per output kind. Matches the Foundry
 *  pattern — the dataset variant gets a date suffix so consecutive
 *  creates don't collide; object types stay bare and the user is
 *  expected to rename. */
export function makeDefaultOutputName(kind: PipelineOutputKind, now: Date = new Date()): string {
  const fmt = now.toLocaleString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
  });
  switch (kind) {
    case 'dataset':     return `New dataset ${fmt}`;
    case 'object_type': return 'New object type';
  }
}

function PipelineOutputNodeImpl({ id, data, selected }: NodeProps<PipelineOutputNodeData>) {
  // Defensive lookup — a canvas spec persisted under an older
  // taxonomy (e.g. a deprecated `time_series` kind) lands here with
  // an unknown `data.kind`. Render nothing instead of crashing —
  // the user can right-click the orphan node and remove it from
  // the spec, then the next autosave drops it for good.
  const meta = KIND_META[data.kind as PipelineOutputKind];
  const { openId, setOpenId } = useHoverIsland();
  const actions = usePipelineActions();
  const readMode = useNodeReadMode(id);
  const islandOpen = openId === id;
  if (!meta) {
    return (
      <div className={styles.tpNodeWrapper} title={`Unsupported output kind "${data.kind}" — remove this node.`}>
        <ArtifactCard
          selected={selected}
          compact
          state="error"
          icon={renderIconByName('warning-sign', 18, '#b45309')}
          iconTint="rgba(245, 158, 11, 0.10)"
          iconColor="#b45309"
          title={data.name || 'Unsupported output'}
          meta={<span style={{ color: '#b45309' }}>Unsupported — remove this node</span>}
          handles={<Handle type="target" position={Position.Left} className={styles.handle} />}
        />
      </div>
    );
  }

  // Issue detection lives in the canvas-wide provider — every
  // surface (deploy panel, bottom-panel errors, this border) reads
  // from the SAME pre-computed flags, so they can never disagree.
  const outputs = usePipelineOutputs();
  const summary = outputs.find((o) => o.outputId === data.outputId);
  // Error (blocking) takes priority over warning (non-blocking) so
  // the visual state never under-reports severity. Both paint the
  // border + badge through ArtifactCard's `state` prop — red for
  // error, amber for warning, undecorated otherwise.
  const issueState: 'error' | 'warning' | undefined = summary?.hasError
    ? 'error'
    : summary?.hasWarning
      ? 'warning'
      : undefined;

  // Open the rail-panel detail for this output. Uniform across
  // dataset / object_type — every kind has its own
  // subcomponent under `rightRail/`. The legacy in-canvas
  // `openObjectTypeBuilder` action still exists (other surfaces may
  // use it) but isn't the Edit-pill entry point anymore.
  const handleOpen = () => {
    actions?.openOutputDetail?.(data.outputId);
  };

  // Once deployed: the artefact swaps to the bare regulatory icon
  // (no `+`) and the footer goes green with a tick — the canvas reads
  // "this artifact exists now" instead of "this pipeline will produce
  // one". The error state still takes priority over the deployed
  // visuals (ArtifactCard.stateError paints the border red).
  // While the worker is actively building this output, the footer
  // shifts to a blue "Deploying…" with a spinner. buildState wins
  // over status='deployed' from a prior run so a re-deploy reads as
  // "in progress" even though the previous build is still on disk.
  const isDeploying = data.buildState === 'running';
  const isDeployed  = !isDeploying && data.status === 'deployed';

  // Per-output customisation for object_type artifacts: the user can
  // pick a custom icon + colour from the detail view's IconColorPicker.
  // When set, they override the kind's family defaults across the
  // whole node chrome (icon glyph + iconBox tint + iconColor).
  // Dataset outputs always read from KIND_META — no per-output icon
  // customisation surfaces in the dataset detail view.
  const customIcon  = data.kind === 'object_type' ? data.iconName  : undefined;
  const customColor = data.kind === 'object_type' ? data.iconColor : undefined;
  const effectiveColor = customColor ?? meta.color;
  const effectiveTint  = customColor ? `${customColor}1A` : meta.tint; // 10% alpha hex suffix
  const iconElement   = customIcon
    ? renderIconByName(customIcon, 18, effectiveColor)
    : (isDeployed ? meta.iconDeployed : meta.iconPending);

  return (
    <div className={styles.tpNodeWrapper}>
      <ArtifactCard
        selected={selected}
        compact
        readMode={readMode}
        state={issueState}
        icon={iconElement}
        iconTint={effectiveTint}
        iconColor={effectiveColor}
        title={data.name}
        meta={
          isDeploying ? (
            <>
              <Loader2
                size={12}
                className={styles.outputDeployingSpinner}
                color={DEPLOYING_BLUE}
              />
              <span style={{ color: DEPLOYING_BLUE, fontWeight: 500 }}>
                Deploying…
              </span>
            </>
          ) : isDeployed ? (
            <>
              <Tooltip content="Deployed and built" placement="top">
                <span className={styles.outputDeployedTick}>
                  {renderIconByName('tick-circle', 12, DEPLOYED_GREEN)}
                </span>
              </Tooltip>
              <span style={{ color: DEPLOYED_GREEN, fontWeight: 500 }}>
                Deployed and built
              </span>
            </>
          ) : (
            <>
              <ArtifactFooterDot />
              Not yet deployed
            </>
          )
        }
        onClick={() => setOpenId(islandOpen ? null : id)}
        onDoubleClick={handleOpen}
        handles={
          // Outputs only have an inbound handle — they're terminal in
          // the DAG. No downstream connections possible.
          <Handle type="target" position={Position.Left} className={styles.handle} />
        }
      />

      {/* Post-deploy action island — same visual idiom as the
       *  HoverActionIsland datasets use (compact icon strip → expand
       *  on hover to show labels, slides in from the right). Only
       *  mounts when the artifact is deployed AND the user is
       *  hovering the node, so it shares the same gating as the
       *  Edit pill below. Items are visual stubs for now. */}
      {isDeployed && islandOpen && (
        <OutputDeployedActions
          kind={data.kind}
          outputName={data.name}
          producedObjectTypeId={data.producedObjectTypeId}
          producedDatasetId={data.producedDatasetId}
        />
      )}

      {/* Edit pill — same canonical affordance the artifact nodes
       *  (transform / split / join) use. Both output kinds have a
       *  builder, so the pill is always actionable. */}
      {islandOpen && <ArtifactEditPill onClick={handleOpen} />}
    </div>
  );
}

export default memo(PipelineOutputNodeImpl);
