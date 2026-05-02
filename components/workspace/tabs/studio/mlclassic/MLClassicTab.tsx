// components/workspace/tabs/studio/mlclassic/MLClassicTab.tsx
//
// Parent shell for the ML Classic ecosystem (PR7).
//
// This component owns the entire ML page surface: header, sub-tab
// navigation (Runs / Registry / Predict / Notebooks / SDK) and the
// content frame each sub-view will render into.
//
// PR7.0 (this file): empty shell + placeholder content. The sub-tabs
// land in subsequent sub-phases as the ecosystem is built up. Keeping
// the wrapper introduced now means StudioTab.tsx can drop its old ML
// branches in a single move and not be touched again — every future
// ML feature lives below this component.

'use client';

import React from 'react';
import styles from './mlclassic.module.css';


interface MLClassicTabProps {
  userId: string;
}


export default function MLClassicTab({ userId: _userId }: MLClassicTabProps) {
  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <h1 className={styles.title}>ML Classic</h1>
        <p className={styles.subtitle}>
          Train, register and serve classical models — boosting, sklearn,
          KMeans, isolation forests. Bring your own notebooks or drive
          the platform from the SDK.
        </p>
      </div>

      <div className={styles.body}>
        <div className={styles.placeholder}>
          <svg
            className={styles.placeholderIcon}
            viewBox="0 0 48 48"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="6" y="6" width="36" height="36" rx="4" />
            <path d="M6 18h36M18 6v36" />
            <circle cx="29" cy="29" r="4" />
          </svg>
          <h3 className={styles.placeholderTitle}>ML Classic ecosystem coming online</h3>
          <p className={styles.placeholderDesc}>
            This is the home of the new ML workflow. Runs, Registry,
            Predict, Notebooks and SDK will land here as the ecosystem
            ships. The legacy LLM Studio sub-tabs have been retired —
            classical ML now lives in its own dedicated space.
          </p>
        </div>
      </div>
    </div>
  );
}
