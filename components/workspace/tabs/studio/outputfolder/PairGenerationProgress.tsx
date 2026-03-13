// components/workspace/tabs/studio/outputfolder/PairGenerationProgress.tsx
/**
 * Pair Generation Progress — Animated phase tracker
 *
 * Polls the pair generation job and shows:
 *   - Animated spinner during processing
 *   - Phase dots with ✓ marks as each phase completes
 *   - Live pair count and quality score
 *   - Animated circle + checkmark on completion
 *   - Summary stats during success hold
 *
 * Modeled after ExtractionProgress (modelmanager/objecttype)
 * but adapted for the training pair generation paradigm.
 *
 * Props:
 *   jobId          — BullMQ job ID to poll
 *   trainingName   — Name of the training run (for display)
 *   onComplete     — Called after success animation (2.5s hold)
 *   onError        — Called on failure
 */

'use client';

import React, { useState, useEffect, useRef } from 'react';
import styles from './outputfolder.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface PairGenResult {
  totalPairs: number;
  totalTokens: number;
  avgQuality: number;
  durationMs: number;
  breakdown: Record<string, number>;
}

interface Props {
  jobId: string;
  trainingName: string;
  onComplete: (result: PairGenResult) => void;
  onError: (error: string) => void;
}

// ============================================================================
// PHASES
// ============================================================================

const PHASES = [
  { key: 'seeding', label: 'Generating seed patterns' },
  { key: 'expanding', label: 'Expanding to training pairs' },
  { key: 'diversifying', label: 'Adding diversity' },
  { key: 'persisting', label: 'Saving to database' },
  { key: 'complete', label: 'Complete' },
];

const PHASE_ORDER: Record<string, number> = {};
PHASES.forEach((p, i) => { PHASE_ORDER[p.key] = i; });

// Map progress percentage to phase (matches worker progress updates)
// Worker: 5→15 preparing, 15→45 seeding, 45→70 expanding, 70→85 diversifying, 85→95 persisting, 100 complete
function progressToPhase(progress: number): string {
  if (progress < 15) return 'seeding';
  if (progress < 50) return 'seeding';
  if (progress < 72) return 'expanding';
  if (progress < 87) return 'diversifying';
  if (progress < 100) return 'persisting';
  return 'complete';
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function PairGenerationProgress({ jobId, trainingName, onComplete, onError }: Props) {
  const [progress, setProgress] = useState(0);
  const [currentPhase, setCurrentPhase] = useState('seeding');
  const [pairCount, setPairCount] = useState(0);
  const [showSuccess, setShowSuccess] = useState(false);
  const [successResult, setSuccessResult] = useState<PairGenResult | null>(null);
  const pollRef = useRef<NodeJS.Timeout | null>(null);
  const completedRef = useRef(false);

  useEffect(() => {
    if (!jobId) return;

    const poll = async () => {
      try {
        const res = await fetch(`/api/studio/pairs?jobId=${encodeURIComponent(jobId)}`);
        if (!res.ok) throw new Error('Failed to check status');

        const data = await res.json();

        if (data.status === 'completed' && !completedRef.current) {
          completedRef.current = true;
          if (pollRef.current) clearInterval(pollRef.current);

          const result: PairGenResult = {
            totalPairs: data.totalPairs || 0,
            totalTokens: data.totalTokens || 0,
            avgQuality: data.avgQuality || 0,
            durationMs: data.durationMs || 0,
            breakdown: data.breakdown || {},
          };

          setProgress(100);
          setCurrentPhase('complete');
          setPairCount(result.totalPairs);
          setShowSuccess(true);
          setSuccessResult(result);

          // Hold success state for 2.5s
          setTimeout(() => onComplete(result), 2500);
          return;
        }

        if (data.status === 'failed') {
          if (pollRef.current) clearInterval(pollRef.current);
          onError(data.error || 'Pair generation failed');
          return;
        }

        // Update progress
        if (typeof data.progress === 'number') {
          setProgress(data.progress);
          setCurrentPhase(progressToPhase(data.progress));

          // Estimate pair count from progress
          // (rough: progress correlates with pairs generated)
          if (data.progress > 5) {
            setPairCount(prev => Math.max(prev, Math.floor(data.progress * 5)));
          }
        }

      } catch (err: any) {
        console.error('[PairGenProgress] Poll error:', err);
      }
    };

    poll();
    pollRef.current = setInterval(poll, 2000);

    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [jobId, onComplete, onError]);

  const currentIndex = PHASE_ORDER[currentPhase] ?? 0;

  // ══════════════════════════════════════════════════════════════
  // SUCCESS STATE — Animated circle + checkmark
  // ══════════════════════════════════════════════════════════════

  if (showSuccess && successResult) {
    return (
      <div className={styles.pgpCenter}>
        {/* Animated circle + checkmark */}
        <div className={styles.pgpSuccessIcon}>
          <svg width="56" height="56" viewBox="0 0 56 56" className={styles.pgpSuccessCircleSvg}>
            <circle
              cx="28" cy="28" r="24"
              fill="none" stroke="#2d72d2" strokeWidth="2.5"
              strokeDasharray="150.8" strokeDashoffset="150.8"
              className={styles.pgpSuccessCircle}
            />
          </svg>
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none"
            stroke="#2d72d2" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
            className={styles.pgpSuccessCheck}
          >
            <polyline points="20 6 9 17 4 12" />
          </svg>
        </div>

        <div className={styles.pgpSuccessTitle}>Generation complete</div>

        <div className={styles.pgpSuccessStats}>
          <div className={styles.pgpStat}>
            <span className={styles.pgpStatValue}>{successResult.totalPairs.toLocaleString()}</span>
            <span className={styles.pgpStatLabel}>pairs</span>
          </div>
          <div className={styles.pgpStatDivider} />
          <div className={styles.pgpStat}>
            <span className={styles.pgpStatValue}>{Math.round(successResult.avgQuality * 100)}%</span>
            <span className={styles.pgpStatLabel}>avg quality</span>
          </div>
          <div className={styles.pgpStatDivider} />
          <div className={styles.pgpStat}>
            <span className={styles.pgpStatValue}>{(successResult.totalTokens / 1000).toFixed(1)}K</span>
            <span className={styles.pgpStatLabel}>tokens</span>
          </div>
        </div>

        <div className={styles.pgpSuccessTime}>
          Completed in {(successResult.durationMs / 1000).toFixed(1)}s
        </div>
      </div>
    );
  }

  // ══════════════════════════════════════════════════════════════
  // LOADING STATE — Spinner + phases
  // ══════════════════════════════════════════════════════════════

  return (
    <div className={styles.pgpCenter}>
      <div className={styles.pgpSpinner} />

      <div className={styles.pgpTitle}>
        Generating training pairs
      </div>

      <div className={styles.pgpSubtitle}>
        {currentPhase === 'seeding' && 'AI is learning patterns from your data…'}
        {currentPhase === 'expanding' && `Applying patterns to generate pairs${pairCount > 0 ? ` — ${pairCount} so far` : '…'}`}
        {currentPhase === 'diversifying' && 'Adding question variations and edge cases…'}
        {currentPhase === 'persisting' && 'Writing training pairs to database…'}
      </div>

      {/* Progress bar */}
      <div className={styles.pgpProgressBar}>
        <div className={styles.pgpProgressFill} style={{ width: `${progress}%` }} />
      </div>
      <div className={styles.pgpProgressLabel}>{Math.round(progress)}%</div>

      {/* Phase indicators */}
      <div className={styles.pgpPhases}>
        {PHASES.map((phase, i) => {
          const isDone = i < currentIndex;
          const isActive = i === currentIndex && currentPhase !== 'complete';

          return (
            <div key={phase.key} className={styles.pgpPhase}>
              <span className={[
                styles.pgpPhaseDot,
                isDone ? styles.pgpPhaseDotDone : '',
                isActive ? styles.pgpPhaseDotActive : '',
              ].filter(Boolean).join(' ')} />
              <span className={[
                styles.pgpPhaseLabel,
                isDone ? styles.pgpPhaseLabelDone : '',
                isActive ? styles.pgpPhaseLabelActive : '',
              ].filter(Boolean).join(' ')}>
                {phase.label}
                {isDone && ' ✓'}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}