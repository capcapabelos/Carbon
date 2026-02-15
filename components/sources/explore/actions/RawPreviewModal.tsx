// components/sources/explore/actions/RawPreviewModal.tsx
// Palantir Foundry — Raw data preview modal (monospace, unformatted)

'use client';

import React, { useEffect, useCallback } from 'react';
import styles from './actions.module.css';

interface RawPreviewModalProps {
  fileName: string;
  content: string;
  onClose: () => void;
}

export default function RawPreviewModal({ fileName, content, onClose }: RawPreviewModalProps) {
  // Close on Escape
  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    if (e.key === 'Escape') onClose();
  }, [onClose]);

  useEffect(() => {
    document.addEventListener('keydown', handleKeyDown);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = '';
    };
  }, [handleKeyDown]);

  return (
    <div className={styles.rawOverlay} onClick={onClose}>
      <div className={styles.rawModal} onClick={e => e.stopPropagation()}>
        {/* Header */}
        <div className={styles.rawHeader}>
          <div className={styles.rawTitle}>
            <svg className={styles.rawTitleIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M3 2h7l3 3v9a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z" />
              <path d="M10 2v3h3" />
            </svg>
            {fileName}
          </div>
          <button className={styles.rawClose} onClick={onClose} title="Close">
            ×
          </button>
        </div>

        {/* Body */}
        <div className={styles.rawBody}>
          <div className={styles.rawContent}>{content}</div>
        </div>
      </div>
    </div>
  );
}