// blocks/InvestigationCard.tsx — Investigation progress
// Shows when Ciro is running a multi-step investigation.
// The user sees the question, progress, and can continue or skip.
'use client';

import React from 'react';
import type { CiroInvestigation } from '../hooks/useCiroMind';
import styles from './blocks.module.css';

interface InvestigationCardProps {
  investigation: CiroInvestigation;
  onContinue: (description: string) => void;
  onSkip: () => void;
}

export default function InvestigationCard({
  investigation, onContinue, onSkip,
}: InvestigationCardProps) {
  const progress = investigation.stepsTotal > 0
    ? (investigation.stepsDone / investigation.stepsTotal) * 100 : 0;
  const isComplete = investigation.status === 'complete';

  return (
    <div className={`${styles.investigation} ${isComplete ? styles.investigationComplete : ''}`}>
      <div className={styles.investigationHeader}>
        <span className={styles.investigationIcon}>
          {isComplete ? '✓' : '🔍'}
        </span>
        <span className={styles.investigationLabel}>Investigation</span>
        <span className={styles.investigationStep}>
          {investigation.stepsDone}/{investigation.stepsTotal}
        </span>
      </div>

      <div className={styles.investigationQuestion}>
        {investigation.question}
      </div>

      <div className={styles.progressBar}>
        <div className={styles.progressFill} style={{ width: `${progress}%` }} />
      </div>

      {investigation.currentStep && !isComplete && (
        <div className={styles.investigationCurrent}>
          Running: {investigation.currentStep}
        </div>
      )}

      {investigation.nextStep && !isComplete && (
        <div className={styles.investigationNext}>
          Next: {investigation.nextStep.description}
        </div>
      )}

      {!isComplete && (
        <div className={styles.investigationActions}>
          <button
            className={styles.investigationContinueBtn}
            onClick={() => onContinue(
              investigation.nextStep
                ? `Continue investigation: ${investigation.nextStep.description}`
                : 'Continue the investigation',
            )}
          >
            {investigation.nextStep ? 'Continue ▶' : 'Start ▶'}
          </button>
          <button className={styles.investigationSkipBtn} onClick={onSkip}>
            Skip remaining
          </button>
        </div>
      )}

      {isComplete && (
        <div className={styles.investigationDone}>Investigation complete</div>
      )}
    </div>
  );
}