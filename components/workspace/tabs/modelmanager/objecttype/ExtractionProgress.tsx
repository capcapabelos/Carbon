// components/workspace/tabs/modelmanager/objecttype/ExtractionProgress.tsx — v2
// Changes:
//   - Success state: spinner morphs to animated circle + checkmark (identical to AutoDetectWizard)
//   - Holds success state for 2.5s before calling onComplete
//   - Shows summary (X objects found) during success hold
'use client';

import React, { useState, useEffect, useRef } from 'react';
import styles from './objecttype.module.css';

interface ExtractionResult {
  objectsCreated: number;
  objectsMerged: number;
  linksCreated: number;
  objects: Array<{ id: string; name: string; isNew: boolean }>;
  errors: string[];
}

interface Props {
  jobId: string;
  objectTypeName: string;
  onComplete: (result: ExtractionResult) => void;
  onError: (error: string) => void;
}

const PHASES = [
  { key: 'loading', label: 'Loading schema' },
  { key: 'reading', label: 'Reading dataset content' },
  { key: 'dedup', label: 'Checking existing objects' },
  { key: 'analyzing', label: 'AI extracting instances' },
  { key: 'saving', label: 'Saving objects' },
  { key: 'linking', label: 'Resolving relationships' },
  { key: 'complete', label: 'Complete' },
];

const PHASE_ORDER: Record<string, number> = {};
PHASES.forEach((p, i) => { PHASE_ORDER[p.key] = i; });

export default function ExtractionProgress({ jobId, objectTypeName, onComplete, onError }: Props) {
  const [currentPhase, setCurrentPhase] = useState('loading');
  const [message, setMessage] = useState('Starting extraction…');
  const [showSuccess, setShowSuccess] = useState(false);
  const [successResult, setSuccessResult] = useState<ExtractionResult | null>(null);
  const pollRef = useRef<NodeJS.Timeout | null>(null);
  const completedRef = useRef(false);
  const emptyResultRetries = useRef(0);

  useEffect(() => {
    if (!jobId) return;

    const poll = async () => {
      try {
        const res = await fetch(`/api/model/objects/extract?jobId=${encodeURIComponent(jobId)}`);
        if (!res.ok) throw new Error('Failed to check status');

        const data = await res.json();

        if (data.status === 'completed' && !completedRef.current) {
          // BullMQ race condition: job.returnvalue may not be ready yet
          // Retry up to 5 times (5s) before accepting empty result
          const hasResult = data.result &&
            (data.result.objectsCreated > 0 || data.result.objectsMerged > 0 ||
             (data.result.objects && data.result.objects.length > 0));

          if (!hasResult && emptyResultRetries.current < 5) {
            emptyResultRetries.current++;
            return; // Let the interval poll again
          }

          completedRef.current = true;
          if (pollRef.current) clearInterval(pollRef.current);

          // If result is still empty after retries, try loading from DB
          let result: ExtractionResult = data.result || {
            objectsCreated: 0,
            objectsMerged: 0,
            linksCreated: 0,
            objects: [],
            errors: [],
          };

          // Fallback: if result seems empty, fetch real counts from extraction record
          if (result.objectsCreated === 0 && result.objectsMerged === 0) {
            try {
              const fallback = await fetch(
                `/api/model/objects/extract?extractionId=${encodeURIComponent(jobId)}`
              );
              if (fallback.ok) {
                const fbData = await fallback.json();
                if (fbData.objectsNew > 0 || fbData.objectsMerged > 0) {
                  result = {
                    objectsCreated: fbData.objectsNew || 0,
                    objectsMerged: fbData.objectsMerged || 0,
                    linksCreated: fbData.linksCreated || 0,
                    objects: result.objects || [],
                    errors: result.errors || [],
                  };
                }
              }
            } catch {}
          }

          // Show success animation
          setCurrentPhase('complete');
          setShowSuccess(true);
          setSuccessResult(result);

          // Hold success state for 2.5s, then transition to review
          setTimeout(() => {
            onComplete(result);
          }, 2500);
          return;
        }

        if (data.status === 'failed') {
          if (pollRef.current) clearInterval(pollRef.current);
          onError(data.error || 'Extraction failed');
          return;
        }

        // Update progress from worker phases
        if (data.progress) {
          const prog = data.progress;
          if (prog.phase) setCurrentPhase(prog.phase);
          if (prog.message) setMessage(prog.message);
        }

      } catch (err: any) {
        console.error('[ExtractionProgress] Poll error:', err);
      }
    };

    poll();
    pollRef.current = setInterval(poll, 2000);

    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [jobId, onComplete, onError]);

  const currentIndex = PHASE_ORDER[currentPhase] ?? 0;

  // ── Success state (animated circle + checkmark) ──
  if (showSuccess && successResult) {
    const total = successResult.objectsCreated + successResult.objectsMerged;
    return (
      <div className={styles.progressCenter} style={{ animation: 'epFadeIn 0.3s ease' }}>
        {/* Animated circle + checkmark */}
        <div style={{
          width: 56, height: 56, position: 'relative',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <svg width="56" height="56" viewBox="0 0 56 56" style={{ position: 'absolute' }}>
            <circle
              cx="28" cy="28" r="24"
              fill="none" stroke="#238551" strokeWidth="2.5"
              strokeDasharray="150.8" strokeDashoffset="150.8"
              style={{ animation: 'epSuccessCircle 0.5s ease forwards' }}
            />
          </svg>
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none"
            stroke="#238551" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
            style={{ opacity: 0, animation: 'epSuccessCheck 0.3s ease 0.4s forwards' }}
          >
            <polyline points="20 6 9 17 4 12" />
          </svg>
        </div>

        <div className={styles.progressTitle} style={{ color: '#238551', marginTop: 16 }}>
          Extraction complete
        </div>

        <div className={styles.progressMsg} style={{
          opacity: 0, animation: 'epFadeIn 0.3s ease 0.6s forwards',
        }}>
          Found {total} {objectTypeName.toLowerCase()}{total !== 1 ? 's' : ''}
          {successResult.objectsMerged > 0 && ` (${successResult.objectsMerged} enriched)`}
          {successResult.linksCreated > 0 && ` · ${successResult.linksCreated} link${successResult.linksCreated !== 1 ? 's' : ''}`}
        </div>

        {/* Inline keyframes */}
        <style>{`
          @keyframes epSuccessCircle {
            to { stroke-dashoffset: 0; }
          }
          @keyframes epSuccessCheck {
            0% { opacity: 0; transform: scale(0.5); }
            50% { opacity: 1; transform: scale(1.15); }
            100% { opacity: 1; transform: scale(1); }
          }
          @keyframes epFadeIn {
            from { opacity: 0; transform: translateY(6px); }
            to { opacity: 1; transform: translateY(0); }
          }
        `}</style>
      </div>
    );
  }

  // ── Loading state (spinner + phases) ──
  return (
    <div className={styles.progressCenter}>
      <div className={styles.progressSpinner} />

      <div className={styles.progressTitle}>
        Extracting {objectTypeName} instances…
      </div>

      <div className={styles.progressMsg}>{message}</div>

      {/* Phase indicators */}
      <div className={styles.progressPhases}>
        {PHASES.map((phase, i) => {
          const isDone = i < currentIndex;
          const isActive = i === currentIndex && currentPhase !== 'complete';

          return (
            <div key={phase.key} className={styles.progressPhase}>
              <span className={[
                styles.progressPhaseDot,
                isDone ? styles.progressPhaseDotDone : '',
                isActive ? styles.progressPhaseDotActive : '',
              ].filter(Boolean).join(' ')} />
              <span className={[
                styles.progressPhaseLabel,
                isDone ? styles.progressPhaseDone : '',
                isActive ? styles.progressPhaseActive : '',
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