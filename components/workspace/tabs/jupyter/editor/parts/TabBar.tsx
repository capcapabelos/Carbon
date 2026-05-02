// ═══════════════════════════════════════════════════════════════════
// parts/TabBar.tsx — JupyterLab tab strip (notebook tabs + Launcher
// + add-tab). Active tab gets the orange Jupyter top accent.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import Image from 'next/image';
import styles from './tabBar.module.css';

export type TabKind = 'notebook' | 'launcher' | 'console' | 'terminal' | 'text' | 'markdown';

export interface EditorTab {
  id: string;
  kind: TabKind;
  name: string;
}

interface Props {
  tabs: EditorTab[];
  activeId: string;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onAdd: () => void;
}

export default function TabBar({ tabs, activeId, onSelect, onClose, onAdd }: Props) {
  return (
    <div className={styles.bar}>
      {tabs.map(tab => (
        <button
          key={tab.id}
          className={`${styles.tab} ${tab.id === activeId ? styles.tabActive : ''}`}
          onClick={() => onSelect(tab.id)}
          title={tab.name}
        >
          <span className={styles.tabIcon}>
            <TabIcon kind={tab.kind} />
          </span>
          <span className={styles.tabName}>{tab.name}</span>
          <span
            className={styles.tabClose}
            onClick={e => { e.stopPropagation(); onClose(tab.id); }}
            role="button"
            aria-label={`Close ${tab.name}`}
          >
            <CloseIcon />
          </span>
        </button>
      ))}
      <button className={styles.add} onClick={onAdd} title="New launcher" aria-label="New launcher">
        <PlusIcon />
      </button>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// ICONS
// ─────────────────────────────────────────────────────────────────

function TabIcon({ kind }: { kind: TabKind }) {
  if (kind === 'notebook') {
    return <Image src="/logos/notebook1.png" alt="" width={14} height={14} quality={100} />;
  }
  if (kind === 'launcher') {
    return (
      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M11 3l2 2-7 7-3 1 1-3 7-7z" />
        <path d="M9 5l2 2" />
      </svg>
    );
  }
  if (kind === 'console') {
    return (
      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 4l3 3-3 3M8 11h5" />
      </svg>
    );
  }
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <path d="M9 2H4.5C4.22 2 4 2.22 4 2.5v11c0 .28.22.5.5.5h7c.28 0 .5-.22.5-.5V5L9 2z" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
      <path d="M3 3l6 6M9 3l-6 6" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="M8 3v10M3 8h10" />
    </svg>
  );
}
