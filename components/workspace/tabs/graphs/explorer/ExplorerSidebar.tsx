// components/workspace/tabs/graphs/explorer/ExplorerSidebar.tsx
// ═══════════════════════════════════════════════════════════════════
// Explorer config sidebar — opened via the build (hammer) button.
// Technical configurations: edge toggles, filters, etc.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import styles from './explorerSidebar.module.css';

interface Props {
  onClose: () => void;
}

export default function ExplorerSidebar({ onClose }: Props) {
  return (
    <div className={styles.sidebar}>
      <div className={styles.header}>
        <span className={styles.title}>Settings</span>
        <button
          type="button"
          className={styles.closeBtn}
          onClick={onClose}
          title="Close"
        >
          <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M2 2l10 10M12 2L2 12" />
          </svg>
        </button>
      </div>
      <div className={styles.content} />
    </div>
  );
}
