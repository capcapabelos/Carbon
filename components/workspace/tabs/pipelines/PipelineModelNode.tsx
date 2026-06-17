'use client';

// components/workspace/tabs/pipelines/PipelineModelNode.tsx
// ═══════════════════════════════════════════════════════════════════
// Canvas artifact for a deployed ML model. Mirrors the dataset node
// chassis (ArtifactCard) so the canvas reads one visual family across
// every kind, but with two distinctions:
//
//   1. Two handles — target (left) for the input dataset and source
//      (right) for the predictions output. A dataset has source-only;
//      a model is a transform-in-the-middle of the DAG.
//
//   2. ML-themed compartment — lavender tint + purple glyph keeps the
//      "this is the trained model" reading at a glance, distinct from
//      the dataset green and the transform-path blue family.
//
// State + footer text are derived from the input edge + ``data``,
// in priority order:
//   · no input edge        → state='error', footer "Connect an input
//                            to edit". A model spawned from Studio lands
//                            alone (no upstream dataset); until the
//                            operator wires a target-handle edge it
//                            can't run or be edited, so it reads blocked
//                            exactly like a compiler-error node. This is
//                            checked against the live ReactFlow store so
//                            the state flips the moment an edge lands.
//   · errorMessage set     → state='error', footer shows the message
//                            in red (matches dataset's compiler-error
//                            visual; status badge is the canonical
//                            ArtifactCard error glyph).
//   · alias set, no error  → footer reads "<alias> (latest)" so the
//                            operator knows which deployment runs.
//   · neither              → footer reads "No deployment" muted until
//                            the user wires an alias.
//
// Connectivity also drives interaction:
//   · disconnected → draggable; no edit pill (nothing to edit yet).
//   · connected    → draggable; clicking the card surfaces the Edit pill,
//                    and clicking that pill is the ONLY way to open the
//                    editor — the same affordance transform / output
//                    artifacts use.
// ═══════════════════════════════════════════════════════════════════

import React, { memo, useState } from 'react';
import { Handle, Position, useStore, type NodeProps } from 'reactflow';
import { useHoverIsland, usePipelineActions, useNodeReadMode, useNodeIsCheckpoint, useNodeCheckpointStrategy } from './pipelineActionsContext';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import type { ConditionValue } from './PipelineConditionInput';
import ArtifactEditPill from './ArtifactEditPill';
import HoverActionIsland from './HoverActionIsland';
import ArtifactCard from './artifact/ArtifactCard';
import styles from './pipelineCanvas.module.css';


// Model identity. The 'learning' graduation-cap glyph + #8B5CF6
// (violet-500) is how ML models read everywhere else — the Studio
// headers, the Jupyter ML panel, global search — so the pipeline node
// matches the artifact the operator already recognises.
const MODEL_TINT  = 'rgba(139, 92, 246, 0.10)';
const MODEL_COLOR = '#8B5CF6';


/** Input-mapping validation issue, committed onto the node by the
 *  editor's Apply (the same `unmapped` required + type-mismatch verdict
 *  the editor's Errors tab shows). Drives the node's error ring + the
 *  global Pipeline errors panel — parity with how transform / split /
 *  join artifacts surface their Apply-time problems. */
export interface ModelInputIssue {
  severity: 'error' | 'warning';
  message: string;
}


export interface PipelineModelNodeData {
  /** ml_registered_models.id — stable across re-deploys. */
  modelId: string;
  /** Model name slug, used in /api/ml/predict/<name>@<alias>. */
  modelName: string;
  /** Alias body without leading '@'. Null when the bootstrap was
   *  created from MLClassic before any deployment existed. */
  alias?: string | null;
  /** Optional pre-baked source training run for traceability. */
  runId?: string | null;
  /** Surfaces inline as the footer + red error ring. Used both for
   *  schema mismatches (input dataset vs model signature) and for
   *  deploy-time issues (deployment_state='failed' etc.). Null on
   *  the neutral / bootstrap state. */
  errorMessage?: string | null;
  /** Operator → operand mapping for each model-API input, keyed by the
   *  signature input name. Authored in PipelineModelInputsView (the
   *  Edit overlay) and persisted on the node via spec.nodes auto-save. */
  inputMappings?: Record<string, ConditionValue>;
  /** The model's predictions-output dataset id. Minted at spawn (the
   *  same id everywhere: design-time wiring, the deployed datasets row,
   *  re-deploy reuse) so downstream artifacts can resolve and chain off
   *  the model BEFORE any deploy — the predictions rows arrive on deploy,
   *  the identity exists from the moment the node lands on the canvas.
   *  Null only on legacy nodes authored before id-at-spawn. */
  producedDatasetId?: string | null;
  /** Input-mapping validation committed on Apply. Error-severity issues
   *  (unmapped required inputs, schema/type mismatches) put the node in
   *  the error state and list in Pipeline errors. */
  inputIssues?: ModelInputIssue[];
}


function PipelineModelNodeImpl({ id, data, selected }: NodeProps<PipelineModelNodeData>) {
  // Live input-edge presence from the ReactFlow store. The selector
  // returns a boolean so the node only re-renders when connectivity
  // actually flips, not on every unrelated edge change.
  const hasInput = useStore((s) => s.edges.some((e) => e.target === id));
  const { openId, setOpenId } = useHoverIsland();
  const actions = usePipelineActions();
  const readMode = useNodeReadMode(id);
  const isCheckpoint = useNodeIsCheckpoint(id);
  const checkpointStrategy = useNodeCheckpointStrategy(id);
  const islandOpen = openId === id;
  const [menuExpanded, setMenuExpanded] = useState(false);

  const errorIssues = (data.inputIssues ?? []).filter((i) => i.severity === 'error');
  const disconnected = !hasInput;
  const hasError = disconnected || !!data.errorMessage || errorIssues.length > 0;
  const state: 'idle' | 'error' = hasError ? 'error' : 'idle';

  const aliasLabel = data.alias ? `@${data.alias}` : null;
  const meta = disconnected
    ? 'Connect an input to edit'
    : data.errorMessage
      ? data.errorMessage
      : errorIssues.length > 0
        ? (errorIssues.length === 1 ? errorIssues[0].message : `${errorIssues.length} input errors — click to fix`)
        : aliasLabel
          ? `${aliasLabel} (latest)`
          : 'No deployment';

  // Click toggles the Edit pill; only meaningful once an input is wired
  // (disconnected, the footer already reads "Connect an input to edit").
  const handleClick = () => {
    if (disconnected) return;
    setOpenId(islandOpen ? null : id);
  };

  // Opens the model-inputs editor. Sole trigger: a click on the Edit
  // pill (surfaced by first clicking the card).
  const openEditor = () => {
    if (disconnected) return;
    actions?.openModelInputs?.(id);
  };

  // Draggable in every state, like the dataset / transform nodes — the
  // operator repositions the model freely whether or not it's wired.
  // Fixed-size wrapper (vs the auto-sizing dsNodeWrapper) so React Flow
  // measures a constant box across error/idle and the node never shifts.
  const wrapperClassName = styles.modelNodeWrapper;

  return (
    <div className={wrapperClassName}>
      <ArtifactCard
        state={state}
        selected={selected}
        readMode={readMode}
        checkpoint={isCheckpoint}
        checkpointStrategy={checkpointStrategy}
        icon={renderIconByName('learning', 18, MODEL_COLOR)}
        iconTint={MODEL_TINT}
        iconColor={MODEL_COLOR}
        title={data.modelName || 'Model'}
        meta={meta}
        statusTitle={hasError ? meta : undefined}
        onClick={handleClick}
        handles={
          <>
            {/* Input dataset → predictions. The target handle accepts
                an edge from any dataset / transform path that produces
                rows matching the model's input signature. While no input
                is wired it renders as a dashed empty socket so the
                operator sees where the model needs to be fed. */}
            <Handle
              type="target"
              position={Position.Left}
              className={
                disconnected
                  ? `${styles.handle} ${styles.handleUnconnected}`
                  : styles.handle
              }
            />
            <Handle
              type="source"
              position={Position.Right}
              className={styles.handle}
            />
          </>
        }
      />

      {/* Edit affordance — pill below the card, surfaced once the model
          has an input AND the user clicks it. Opens the model-inputs
          editor (PipelineModelInputsView) — same affordance transform /
          output artifacts use. */}
      {islandOpen && !disconnected && (
        <ArtifactEditPill onClick={openEditor} />
      )}

      {/* Downstream-action island — same affordance as dataset / transform.
          Shows whenever the model is connected (parity with the Edit pill),
          targeting the model's predictions output. The chained op only
          yields rows once the model is deployed (predictions materialise
          into producedDatasetId then); pre-deploy the affordance is present
          but its output is empty. */}
      {islandOpen && !disconnected && (
        <HoverActionIsland
          datasetId={data.producedDatasetId ?? ''}
          sourceNodeId={id}
          displayName={data.modelName || 'Model'}
          sourceKind="model"
          expanded={menuExpanded}
          onExpandedChange={setMenuExpanded}
        />
      )}
    </div>
  );
}


export default memo(PipelineModelNodeImpl);
