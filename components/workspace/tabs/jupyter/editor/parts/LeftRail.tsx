// ═══════════════════════════════════════════════════════════════════
// parts/LeftRail.tsx — vertical icon strip (Files / Running / TOC).
// JupyterLab "left tab bar" — selected item gets the orange Jupyter
// underline accent.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import styles from './leftRail.module.css';

export type LeftRailItem = 'files' | 'running' | 'toc';

interface Props {
  active: LeftRailItem;
  onSelect: (item: LeftRailItem) => void;
}

const ITEMS: { id: LeftRailItem; label: string; icon: React.ReactNode }[] = [
  {
    id: 'files',
    label: 'File browser',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 6.5C3 5.67 3.67 5 4.5 5h4l2 2H19.5c.83 0 1.5.67 1.5 1.5V18.5c0 .83-.67 1.5-1.5 1.5h-15C3.67 20 3 19.33 3 18.5V6.5z" />
      </svg>
    ),
  },
  {
    id: 'running',
    label: 'Running terminals and kernels',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <circle cx="12" cy="12" r="3" fill="currentColor" stroke="none" />
      </svg>
    ),
  },
  {
    id: 'toc',
    label: 'Table of contents',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
        <path d="M4 6h16M4 12h16M4 18h10" />
      </svg>
    ),
  },
];

export default function LeftRail({ active, onSelect }: Props) {
  return (
    <aside className={styles.rail}>
      {ITEMS.map(item => (
        <button
          key={item.id}
          className={`${styles.btn} ${active === item.id ? styles.btnActive : ''}`}
          onClick={() => onSelect(item.id)}
          title={item.label}
          aria-label={item.label}
          aria-pressed={active === item.id}
        >
          {item.icon}
        </button>
      ))}
    </aside>
  );
}
