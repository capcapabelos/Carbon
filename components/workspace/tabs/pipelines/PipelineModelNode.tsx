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
// State + footer text are derived from ``data``:
//   · errorMessage set     → state='error', footer shows the message
//                            in red (matches dataset's compiler-error
//                            visual; status badge is the canonical
//                            ArtifactCard error glyph).
//   · alias set, no error  → footer reads "<alias> (latest)" so the
//                            operator knows which deployment runs.
//   · neither              → footer reads "No deployment" muted so
//                            the bootstrap state from the Studio
//                            CTA reads clearly until the user wires
//                            an alias or input.
// ═══════════════════════════════════════════════════════════════════

import React, { memo } from 'react';
import { Handle, Position, type NodeProps } from 'reactflow';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import ArtifactCard from './artifact/ArtifactCard';
import styles from './pipelineCanvas.module.css';


// Model family hue. #7c3aed (violet-600) is distinct from the dataset
// green and the transform blue without going so dark it fights the
// purple flow-branch icons used for pipeline navigation.
const MODEL_TINT  = 'rgba(124, 58, 237, 0.10)';
const MODEL_COLOR = '#7c3aed';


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
}


function PipelineModelNodeImpl({ data, selected }: NodeProps<PipelineModelNodeData>) {
  const hasError = !!data.errorMessage;
  const state: 'idle' | 'error' = hasError ? 'error' : 'idle';

  const aliasLabel = data.alias ? `@${data.alias}` : null;
  const meta = hasError
    ? data.errorMessage
    : aliasLabel
      ? `${aliasLabel} (latest)`
      : 'No deployment';

  return (
    <div className={styles.dsNodeWrapper}>
      <ArtifactCard
        state={state}
        selected={selected}
        icon={renderIconByName('predictive-analysis', 18, MODEL_COLOR)}
        iconTint={MODEL_TINT}
        iconColor={MODEL_COLOR}
        title={data.modelName || 'Model'}
        meta={meta}
        statusTitle={hasError ? data.errorMessage ?? undefined : undefined}
        handles={
          <>
            {/* Input dataset → predictions. The target handle accepts
                an edge from any dataset / transform path that produces
                rows matching the model's input signature. */}
            <Handle
              type="target"
              position={Position.Left}
              className={styles.handle}
            />
            <Handle
              type="source"
              position={Position.Right}
              className={styles.handle}
            />
          </>
        }
      />
    </div>
  );
}


export default memo(PipelineModelNodeImpl);
