// blocks/HypothesisCard.tsx — Hypothesis lifecycle
// Shows when Ciro proposes, confirms, or invalidates a hypothesis.
// The user can verify or explore further.
'use client';

import React from 'react';
import type { CiroHypothesis } from '../hooks/useCiroMind';
import styles from './blocks.module.css';

interface HypothesisCardProps {
  hypothesis: CiroHypothesis;
  onVerify: (statement: string) => void;
  onExplore: (statement: string) => void;
}

export default function HypothesisCard({
  hypothesis, onVerify, onExplore,
}: HypothesisCardProps) {
  const isResolved = hypothesis.status === 'confirmed' || hypothesis.status === 'invalidated';

  return (
    <div className={`${styles.hypothesis} ${
      hypothesis.status === 'confirmed' ? styles.hypothesisConfirmed
        : hypothesis.status === 'invalidated' ? styles.hypothesisInvalidated
        : ''
    }`}>
      <div className={styles.hypothesisHeader}>
        <span className={styles.hypothesisIcon}>
          {hypothesis.status === 'confirmed' ? '✓'
            : hypothesis.status === 'invalidated' ? '✗' : '⚡'}
        </span>
        <span className={styles.hypothesisLabel}>Hypothesis</span>
        {isResolved && (
          <span className={styles.hypothesisStatus}>
            {hypothesis.status}
          </span>
        )}
      </div>

      <div className={styles.hypothesisStatement}>
        {hypothesis.statement}
      </div>

      <div className={styles.hypothesisEvidence}>
        <span className={styles.evidenceFor}>
          {hypothesis.evidenceFor} supporting
        </span>
        <span className={styles.evidenceSep}>·</span>
        <span className={styles.evidenceAgainst}>
          {hypothesis.evidenceAgainst} against
        </span>
      </div>

      {!isResolved && (
        <div className={styles.hypothesisActions}>
          <button
            className={styles.hypothesisVerifyBtn}
            onClick={() => onVerify(hypothesis.statement)}
          >
            Verify ▶
          </button>
          <button
            className={styles.hypothesisExploreBtn}
            onClick={() => onExplore(hypothesis.statement)}
          >
            Tell me more
          </button>
        </div>
      )}
    </div>
  );
}