// ═══════════════════════════════════════════════════════════════════
// parts/RightRail.tsx — narrow right strip with Preview / Settings /
// Debug entry points. Mirrors JupyterLab's right tab bar.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import styles from './rightRail.module.css';

const ITEMS = [
  {
    id: 'preview',
    label: 'Preview',
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
        <circle cx="12" cy="12" r="2.6" />
      </svg>
    ),
  },
  {
    id: 'settings',
    label: 'Property inspector',
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 14.7a7.97 7.97 0 000-5.4l1.7-1.4-2-3.4-2.1.8a8.06 8.06 0 00-4.7-2.7L12 0l-4 1.6.5 2.2a8.06 8.06 0 00-4.7 2.7l-2.1-.8-2 3.4 1.7 1.4a7.97 7.97 0 000 5.4L-.4 16.5l2 3.4 2.1-.8a8.06 8.06 0 004.7 2.7L8.5 24l4-1.6-.5-2.2a8.06 8.06 0 004.7-2.7l2.1.8 2-3.4-1.4-1.2z" />
      </svg>
    ),
  },
  {
    id: 'debug',
    label: 'Debugger',
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M8 4l8 4-8 4z" fill="currentColor" />
        <path d="M4 18h16M4 22h16" />
      </svg>
    ),
  },
];

export default function RightRail() {
  return (
    <aside className={styles.rail}>
      {ITEMS.map(item => (
        <button
          key={item.id}
          className={styles.btn}
          title={item.label}
          aria-label={item.label}
          type="button"
        >
          {item.icon}
        </button>
      ))}
    </aside>
  );
}
