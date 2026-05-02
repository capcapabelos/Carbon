// ═══════════════════════════════════════════════════════════════════
// parts/BottomBar.tsx — JupyterLab status strip at the bottom of the
// editor. Simple toggle + counts on the left, Launcher count + bell
// on the right.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState } from 'react';
import styles from './bottomBar.module.css';

interface Props {
  launcherCount?: number;
}

export default function BottomBar({ launcherCount = 0 }: Props) {
  const [simple, setSimple] = useState(false);

  return (
    <footer className={styles.bar}>
      <button
        className={styles.simpleToggle}
        onClick={() => setSimple(s => !s)}
        title={simple ? 'Switch to advanced mode' : 'Switch to simple mode'}
        aria-pressed={simple}
        type="button"
      >
        Simple
        <span className={`${styles.toggle} ${simple ? styles.toggleOn : ''}`}>
          <span className={styles.toggleKnob} />
        </span>
      </button>

      <span className={styles.cell}>1</span>
      <button className={styles.iconBtn} title="Settings" type="button" aria-label="Settings">
        <GearIcon />
      </button>

      <span className={styles.spacer} />

      <span className={styles.right}>Launcher</span>
      <span className={styles.cell}>{launcherCount}</span>
      <button className={styles.iconBtn} title="Notifications" type="button" aria-label="Notifications">
        <BellIcon />
      </button>
    </footer>
  );
}

function GearIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="8" cy="8" r="2" />
      <path d="M13.4 9.7a5.5 5.5 0 000-3.4L14.6 5l-1.4-2.4-1.4.6a5.6 5.6 0 00-3-1.7L8.4.6h-2L6.2 2a5.6 5.6 0 00-3 1.7l-1.4-.6L.4 5.5l1.2.8a5.5 5.5 0 000 3.4L.4 10.5l1.4 2.4 1.4-.6a5.6 5.6 0 003 1.7l.4 1.4h2l.4-1.4a5.6 5.6 0 003-1.7l1.4.6 1.4-2.4-1.4-.8z" />
    </svg>
  );
}

function BellIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 1.5a4 4 0 014 4v3l1.5 2.5h-11L4 8.5v-3a4 4 0 014-4z" />
      <path d="M6.5 13a1.5 1.5 0 003 0" />
    </svg>
  );
}
