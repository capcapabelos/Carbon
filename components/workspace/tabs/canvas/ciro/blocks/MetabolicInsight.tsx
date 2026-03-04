// blocks/MetabolicInsight.tsx — Learning feedback
// A quiet card showing what pattern Ciro confirmed or discovered.
// Appears after actions complete — the metabolic loop made visible.
'use client';

import React from 'react';
import type { MetabolicInsight as InsightData } from '../hooks/useCiroMind';
import styles from './blocks.module.css';

interface MetabolicInsightProps {
  insight: InsightData;
}

const IconZap = () => (
  <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor">
    <polygon points="13 2 3 14 12 14 11 22 21 10 12 10" />
  </svg>
);

export default function MetabolicInsight({ insight }: MetabolicInsightProps) {
  if (!insight || !insight.learned) return null;

  return (
    <div className={styles.metabolicInsight}>
      <span className={styles.metabolicIcon}><IconZap /></span>
      <div className={styles.metabolicBody}>
        <div className={styles.metabolicTitle}>Learned: {insight.learned}</div>
        {(insight.techniqueUsed || insight.patternConfidence > 0) && (
          <div className={styles.metabolicSub}>
            {insight.techniqueUsed && `via ${insight.techniqueUsed}`}
            {insight.techniqueUsed && insight.patternConfidence > 0 && ' · '}
            {insight.patternConfidence > 0 && `${Math.round(insight.patternConfidence * 100)}% confidence`}
          </div>
        )}
      </div>
    </div>
  );
}