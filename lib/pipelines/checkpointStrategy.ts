// lib/pipelines/checkpointStrategy.ts
// Shared vocabulary for the checkpoint retention strategy (how long a
// checkpointed node's intermediate result is kept). The modal writes the
// choice into pipeline.spec.checkpointStrategies, nodes read it back to
// label the flag badge, and the deploy worker consumes it (P4b): disk
// retains a frozen snapshot for resume, memory discards it after the
// build, output spawns a durable browsable dataset. Keep this the single
// source of truth so the modal, the canvas, the context, and the
// CheckpointStore can't drift on the string values.

export type CheckpointStrategy = 'disk' | 'memory' | 'output';

/** Modal "Default" radio — and (since P4b shipped) the effective default
 *  tier: a retained-for-resume disk snapshot. */
export const DEFAULT_CHECKPOINT_STRATEGY: CheckpointStrategy = 'disk';

/** Short labels for badges / menu chips. The modal carries the longer
 *  descriptions itself. */
export const CHECKPOINT_STRATEGY_LABEL: Record<CheckpointStrategy, string> = {
  disk:   'Short-term disk',
  memory: 'In memory',
  output: 'Output dataset',
};

/** Coerce a stored / unknown value to a valid strategy, falling back to
 *  the default — mirrors resolveReadMode / resolveWriteMode. */
export function resolveCheckpointStrategy(value: unknown): CheckpointStrategy {
  return value === 'memory' || value === 'output' || value === 'disk'
    ? value
    : DEFAULT_CHECKPOINT_STRATEGY;
}

/** The TRANSIENT tier (P4b): `disk` / `memory` materialise a separate,
 *  reaped `kind='checkpoint'` scratch dataset that the build reads from a
 *  frozen snapshot, then discards. `output` is NOT transient — it spawns a
 *  deliberate pipeline_output node (a visible, browsable dataset) off the
 *  checkpoint's structural dataset, which itself stays the hidden
 *  intermediate and is NEVER reaped. */
export function isTransientStrategy(strategy: CheckpointStrategy): boolean {
  return strategy === 'disk' || strategy === 'memory';
}
