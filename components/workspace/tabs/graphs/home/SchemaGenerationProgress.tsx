// components/workspace/tabs/graphs/home/SchemaGenerationProgress.tsx
// ═══════════════════════════════════════════════════════════════════
// Schema Generation Progress — visual clone of `PairGenerationProgress`
// ────────────────────────────────────────────────────────────────────
// Pure presentation component for the "Generate from schema" phase
// of the graph empty state. Mirrors the Studio pair-generation UI
// pixel-for-pixel (same layout, animations, palette) but drives its
// state from props instead of polling a BullMQ job — the schema
// pipeline is synchronous and runs entirely in the caller's handler.
//
// Why duplicate instead of reuse the studio component:
//   • Pair generation polls an async worker (jobId + /api/studio/pairs).
//     Schema generation is a sync pipeline executed right inside
//     `handleGenerateFromSchema`. The contract is fundamentally
//     different — one waits for a server, the other steps through
//     local state transitions.
//   • The phase list, stats shape, and subtitle vocabulary are
//     feature-specific. Trying to generalise would either dilute
//     both surfaces or create a `variant: 'pair' | 'schema'` branch
//     that's more complex than two parallel components.
//   • Zero risk to the pair generation stack. The only thing shared
//     is the *visual language*, which is documented in the CSS
//     module so future drift stays intentional.
//
// The component has two render modes selected by `showSuccess`:
//   • Loading  — spinner, title, subtitle, progress bar, phase dots
//   • Success  — animated circle + checkmark, stats, breakdown pills
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import styles from './schemaGenerationProgress.module.css';

// ============================================================================
// Phase enum — fixed ordered list of steps in the schema generation pipeline
// ============================================================================

/**
 * The 5 phases of the schema generation pipeline, each mapped to a
 * percentage used to drive the progress bar fill. The percentages
 * are hardcoded per phase (rather than linear 0/25/50/75/100) so
 * the bar grows smoothly as the pipeline progresses, instead of
 * snapping between exact quarters.
 *
 * Phase order mirrors the actual sequence in handleGenerateFromSchema:
 *   1. loading-datasets → fetch /api/datasets
 *   2. building-graph   → run the pure generator
 *   3. saving-graph     → patchGraph(state + startMode)
 *   4. validating       → compileCatalog (auto-validate)
 *   5. complete         → terminal state; success overlay rendered
 */
export const SCHEMA_GEN_PHASES: Array<{
  key: SchemaGenPhase;
  label: string;
  progress: number;
}> = [
  { key: 'loading-datasets', label: 'Loading datasets', progress: 12 },
  { key: 'building-graph', label: 'Building graph from schema', progress: 38 },
  { key: 'saving-graph', label: 'Persisting graph state', progress: 65 },
  { key: 'validating', label: 'Validating schema', progress: 88 },
  { key: 'complete', label: 'Complete', progress: 100 },
];

export type SchemaGenPhase =
  | 'loading-datasets'
  | 'building-graph'
  | 'saving-graph'
  | 'validating'
  | 'complete';

const PHASE_INDEX: Record<SchemaGenPhase, number> = {
  'loading-datasets': 0,
  'building-graph': 1,
  'saving-graph': 2,
  'validating': 3,
  'complete': 4,
};

// ============================================================================
// Success result shape — what the caller passes when the pipeline
// finishes successfully. Keeps the component 100% dumb (no stats
// computation, no validation counts, nothing inferred here).
// ============================================================================

export interface SchemaGenSuccess {
  /** Total nodes emitted by the generator. */
  nodesCreated: number;
  /** Sum of FK + soft FK + junction edges. */
  edgesTotal: number;
  /** Edges whose source was a catalog-declared FK. */
  edgesFromForeignKeys: number;
  /** Edges inferred from naming conventions (Sprint 2). */
  edgesFromSoftFks: number;
  /** Junction tables collapsed into relationships (Sprint 1). */
  joinTablesDetected: number;
  /** How many schema errors the auto-validation surfaced. */
  errorCount: number;
  /** Total wall-clock duration from pipeline start to completion. */
  durationMs: number;
}

// ============================================================================
// Props
// ============================================================================

export interface SchemaGenerationProgressProps {
  /** Current pipeline phase driving the dot states + progress bar. */
  currentPhase: SchemaGenPhase;
  /** Optional dynamic subtitle text (e.g. live counts between steps). */
  subtitle?: string;
  /** Switches between loading and success render modes. */
  showSuccess: boolean;
  /** Required when `showSuccess` is true — populates the stats row. */
  successResult: SchemaGenSuccess | null;
}

// ============================================================================
// Component
// ============================================================================

export default function SchemaGenerationProgress({
  currentPhase,
  subtitle,
  showSuccess,
  successResult,
}: SchemaGenerationProgressProps) {
  // ══════════════════════════════════════════════════════════════
  // SUCCESS STATE — Animated circle + checkmark + stats
  // ══════════════════════════════════════════════════════════════
  if (showSuccess && successResult) {
    const hasBreakdown =
      successResult.edgesFromForeignKeys > 0 ||
      successResult.edgesFromSoftFks > 0 ||
      successResult.joinTablesDetected > 0;

    return (
      <div className={styles.sgpCenter} role="status" aria-live="polite">
        {/* Animated circle + checkmark */}
        <div className={styles.sgpSuccessIcon}>
          <svg
            width="56"
            height="56"
            viewBox="0 0 56 56"
            className={styles.sgpSuccessCircleSvg}
          >
            <circle
              cx="28"
              cy="28"
              r="24"
              fill="none"
              stroke="#2d72d2"
              strokeWidth="2.5"
              strokeDasharray="150.8"
              strokeDashoffset="150.8"
              className={styles.sgpSuccessCircle}
            />
          </svg>
          <svg
            width="28"
            height="28"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#2d72d2"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={styles.sgpSuccessCheck}
          >
            <polyline points="20 6 9 17 4 12" />
          </svg>
        </div>

        <div className={styles.sgpSuccessTitle}>
          {successResult.errorCount > 0
            ? 'Graph generated with warnings'
            : 'Graph generated'}
        </div>

        {/* Primary stats row */}
        <div className={styles.sgpSuccessStats}>
          <div className={styles.sgpStat}>
            <span className={styles.sgpStatValue}>
              {successResult.nodesCreated.toLocaleString()}
            </span>
            <span className={styles.sgpStatLabel}>nodes</span>
          </div>
          <div className={styles.sgpStatDivider} />
          <div className={styles.sgpStat}>
            <span className={styles.sgpStatValue}>
              {successResult.edgesTotal.toLocaleString()}
            </span>
            <span className={styles.sgpStatLabel}>edges</span>
          </div>
          {successResult.errorCount > 0 && (
            <>
              <div className={styles.sgpStatDivider} />
              <div className={styles.sgpStat}>
                <span
                  className={styles.sgpStatValue}
                  style={{ color: '#f87171' }}
                >
                  {successResult.errorCount}
                </span>
                <span className={styles.sgpStatLabel}>
                  {successResult.errorCount === 1 ? 'warning' : 'warnings'}
                </span>
              </div>
            </>
          )}
        </div>

        {/* Breakdown pills — clone of pair gen's difficulty bar, but
            showing the edge provenance buckets (FK / inferred / junction)
            so the user sees at a glance how the edges were sourced. */}
        {hasBreakdown && (
          <div className={styles.sgpBreakdown}>
            {successResult.edgesFromForeignKeys > 0 && (
              <span
                className={styles.sgpBreakdownPill}
                style={{ color: '#60a5fa' }}
              >
                <span
                  className={styles.sgpBreakdownDot}
                  style={{ background: '#60a5fa' }}
                />
                {successResult.edgesFromForeignKeys} FK
              </span>
            )}
            {successResult.edgesFromSoftFks > 0 && (
              <span
                className={styles.sgpBreakdownPill}
                style={{ color: '#fbbf24' }}
              >
                <span
                  className={styles.sgpBreakdownDot}
                  style={{ background: '#fbbf24' }}
                />
                {successResult.edgesFromSoftFks} inferred
              </span>
            )}
            {successResult.joinTablesDetected > 0 && (
              <span
                className={styles.sgpBreakdownPill}
                style={{ color: '#4ade80' }}
              >
                <span
                  className={styles.sgpBreakdownDot}
                  style={{ background: '#4ade80' }}
                />
                {successResult.joinTablesDetected} junction
              </span>
            )}
          </div>
        )}

        <div className={styles.sgpSuccessTime}>
          Completed in {(successResult.durationMs / 1000).toFixed(1)}s
        </div>
      </div>
    );
  }

  // ══════════════════════════════════════════════════════════════
  // LOADING STATE — Spinner + phases
  // ══════════════════════════════════════════════════════════════

  const currentIndex = PHASE_INDEX[currentPhase] ?? 0;
  const currentPhaseDef = SCHEMA_GEN_PHASES[currentIndex];
  const progress = currentPhaseDef?.progress ?? 0;

  // Default subtitle per phase — the caller can override with a
  // richer string (e.g. "Building graph from 12 tables…") via the
  // `subtitle` prop. Static fallbacks kick in on the very first
  // render of each phase before the caller has had a chance to
  // setState with the dynamic text.
  const defaultSubtitle: Record<SchemaGenPhase, string> = {
    'loading-datasets': 'Fetching datasets and their constraints from the source…',
    'building-graph': 'Deriving nodes, edges and mappings from the schema…',
    'saving-graph': 'Persisting the graph state so it survives refreshes…',
    'validating': 'Running the catalog validator over every node and edge…',
    'complete': 'Finalising…',
  };
  const effectiveSubtitle = subtitle && subtitle.length > 0
    ? subtitle
    : (defaultSubtitle[currentPhase] ?? '');

  return (
    <div className={styles.sgpCenter} role="status" aria-live="polite">
      <div className={styles.sgpSpinner} aria-hidden />

      <div className={styles.sgpTitle}>Generating graph from schema</div>

      <div className={styles.sgpSubtitle}>{effectiveSubtitle}</div>

      {/* Progress bar */}
      <div className={styles.sgpProgressBar}>
        <div
          className={styles.sgpProgressFill}
          style={{ width: `${progress}%` }}
        />
      </div>
      <div className={styles.sgpProgressLabel}>{Math.round(progress)}%</div>

      {/* Phase list — excludes the terminal 'complete' phase from the
          dot list because it's never visible during the loading state
          (we swap to the success overlay the moment it's reached). */}
      <div className={styles.sgpPhases}>
        {SCHEMA_GEN_PHASES.filter((p) => p.key !== 'complete').map(
          (phase, i) => {
            const isDone = i < currentIndex;
            const isActive =
              i === currentIndex && currentPhase !== 'complete';

            return (
              <div key={phase.key} className={styles.sgpPhase}>
                <span
                  className={[
                    styles.sgpPhaseDot,
                    isDone ? styles.sgpPhaseDotDone : '',
                    isActive ? styles.sgpPhaseDotActive : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                />
                <span
                  className={[
                    styles.sgpPhaseLabel,
                    isDone ? styles.sgpPhaseLabelDone : '',
                    isActive ? styles.sgpPhaseLabelActive : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  {phase.label}
                  {isDone && ' ✓'}
                </span>
              </div>
            );
          },
        )}
      </div>
    </div>
  );
}
