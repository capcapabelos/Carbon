// components/workspace/tabs/modelmanager/objecttype/ExtractionProgress.tsx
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
  const pollRef = useRef<NodeJS.Timeout | null>(null);
  const completedRef = useRef(false);

  useEffect(() => {
    if (!jobId) return;

    const poll = async () => {
      try {
        const res = await fetch(`/api/model/objects/extract?jobId=${encodeURIComponent(jobId)}`);
        if (!res.ok) throw new Error('Failed to check status');

        const data = await res.json();

        if (data.status === 'completed' && !completedRef.current) {
          completedRef.current = true;
          setCurrentPhase('complete');
          setMessage('Extraction complete');
          if (pollRef.current) clearInterval(pollRef.current);
          onComplete(data.result || {
            objectsCreated: 0,
            objectsMerged: 0,
            linksCreated: 0,
            objects: [],
            errors: [],
          });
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

    // Poll immediately, then every 2 seconds
    poll();
    pollRef.current = setInterval(poll, 2000);

    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [jobId, onComplete, onError]);

  const currentIndex = PHASE_ORDER[currentPhase] ?? 0;

  return (
    <div className={styles.progressCenter}>
      {currentPhase !== 'complete' ? (
        <div className={styles.progressSpinner} />
      ) : (
        <div className={styles.successCheck}>
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#1a7f37" strokeWidth="2.5" strokeLinecap="round">
            <polyline points="20 6 9 17 4 12" />
          </svg>
        </div>
      )}

      <div className={styles.progressTitle}>
        {currentPhase === 'complete'
          ? 'Extraction complete'
          : `Extracting ${objectTypeName} instances…`}
      </div>

      <div className={styles.progressMsg}>{message}</div>

      {/* Phase indicators */}
      <div className={styles.progressPhases}>
        {PHASES.map((phase, i) => {
          const isDone = i < currentIndex;
          const isActive = i === currentIndex && currentPhase !== 'complete';
          const isCurrent = phase.key === currentPhase;

          return (
            <div key={phase.key} className={styles.progressPhase}>
              <span className={[
                styles.progressPhaseDot,
                isDone || isCurrent && currentPhase === 'complete' ? styles.progressPhaseDotDone : '',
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