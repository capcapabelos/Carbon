// blocks/ThinkingBlock.tsx — Collapsible reasoning trace
// Shows HOW Ciro thought, not what it concluded.
// Collapsed by default — the user opens it when curious.
'use client';

import React, { useState } from 'react';
import styles from './blocks.module.css';

interface ThinkingBlockProps {
  content: string;
}

const ChevronRight = () => (
  <svg width="11" height="11" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <polyline points="9 18 15 12 9 6" />
  </svg>
);

const Sparkle = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" opacity="0.6">
    <path d="M12 1l2.4 8.5L23 12l-8.5 2.5L12 23l-2.5-8.5L1 12l8.5-2.5z" />
  </svg>
);

export default function ThinkingBlock({ content }: ThinkingBlockProps) {
  const [open, setOpen] = useState(false);

  if (!content) return null;

  return (
    <div className={styles.thinking}>
      <button className={styles.thinkingToggle} onClick={() => setOpen(!open)}>
        <span className={`${styles.thinkingChevron} ${open ? styles.thinkingChevronOpen : ''}`}>
          <ChevronRight />
        </span>
        <span className={styles.thinkingLabel}>
          <Sparkle />
          <span>Ciro&apos;s reasoning</span>
        </span>
      </button>
      {open && (
        <div className={styles.thinkingContent}>{content}</div>
      )}
    </div>
  );
}