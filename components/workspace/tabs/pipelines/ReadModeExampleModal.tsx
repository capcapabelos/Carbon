'use client';

// "Computation modes for inputs" help modal — opened from the dataset
// Read mode submenu's "Example" row. Centered overlay (RenameModal
// pattern) with an info banner (the incremental restriction) and two
// columns — Snapshot vs Incremental computation — each carrying a
// description, a small build-progression diagram, and "BEST USED WHEN"
// bullets. Pure help/reference: it changes nothing.

import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Info } from 'lucide-react';
import { READ_MODE_CATALOG, READ_MODE_RESTRICTION, type ReadModeCatalogEntry } from '@/lib/pipelines/readMode';
import styles from './readModeExampleModal.module.css';

interface Props {
  open: boolean;
  onClose: () => void;
}

// Each column gets a 2-build illustration. Snapshot reprocesses + fully
// replaces every build (all output rows "new"); incremental only adds
// the appended rows (only the delta highlighted).
interface MiniBuild {
  label: string;
  input: number[];
  output: number[];
  /** Output ids rendered as freshly produced (blue tint). */
  highlight: number[];
}

const DIAGRAMS: Record<'snapshot' | 'incremental', MiniBuild[]> = {
  snapshot: [
    { label: 'Build 1', input: [1, 2], output: [1, 2], highlight: [] },
    { label: 'Build 2', input: [1, 2, 3, 4], output: [1, 2, 3, 4], highlight: [1, 2, 3, 4] },
  ],
  incremental: [
    { label: 'Build 1', input: [1, 2, 3], output: [1, 2, 3], highlight: [] },
    { label: 'Build 2', input: [4], output: [1, 2, 3, 4], highlight: [4] },
  ],
};

function MiniTable({ title, ids, highlight }: { title: string; ids: number[]; highlight: number[] }) {
  return (
    <div className={styles.miniTable}>
      <div className={styles.miniHead}>{title}</div>
      {ids.map((id) => (
        <div key={id} className={`${styles.miniRow} ${highlight.includes(id) ? styles.miniRowNew : ''}`}>
          {id}
        </div>
      ))}
    </div>
  );
}

function Diagram({ mode }: { mode: 'snapshot' | 'incremental' }) {
  return (
    <div className={styles.diagram}>
      {DIAGRAMS[mode].map((b) => (
        <div key={b.label} className={styles.build}>
          <span className={styles.buildLabel}>{b.label}</span>
          <div className={styles.buildFlow}>
            <MiniTable title={mode === 'incremental' && b.label === 'Build 2' ? 'New' : 'Input'} ids={b.input} highlight={mode === 'incremental' ? b.input : []} />
            <span className={styles.arrow}>→</span>
            <MiniTable title="Output" ids={b.output} highlight={b.highlight} />
          </div>
        </div>
      ))}
    </div>
  );
}

// Highlight APPEND / UPDATE / SNAPSHOT as inline code chips wherever
// they appear (banner, bullet titles, bullet details).
function withTxnChips(text: string): React.ReactNode {
  return text.split(/(\bAPPEND\b|\bUPDATE\b|\bSNAPSHOT\b)/).map((part, i) =>
    /^(APPEND|UPDATE|SNAPSHOT)$/.test(part)
      ? <code key={i} className={styles.chip}>{part}</code>
      : <React.Fragment key={i}>{part}</React.Fragment>,
  );
}

function Column({ entry }: { entry: ReadModeCatalogEntry }) {
  return (
    <div className={styles.column}>
      <div className={styles.colTitle}>{entry.label}</div>
      <p className={styles.colDesc}>{entry.description}</p>
      <Diagram mode={entry.value} />
      <div className={styles.bestLabel}>BEST USED WHEN</div>
      <div className={styles.bullets}>
        {entry.bestUsedWhen.map((b, i) => (
          <div key={i} className={styles.bullet}>
            <div className={styles.bulletTitle}>{withTxnChips(b.title)}</div>
            <div className={styles.bulletDetail}>{withTxnChips(b.detail)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function ReadModeExampleModal({ open, onClose }: Props) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div className={styles.overlay} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={styles.modal} role="dialog" aria-modal="true" aria-label="Computation modes for inputs">
        <div className={styles.header}>
          <span className={styles.title}>Computation modes for inputs</span>
          <button type="button" className={styles.close} onClick={onClose} aria-label="Close">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div className={styles.banner}>
          <Info size={15} className={styles.bannerIcon} />
          <span>{withTxnChips(READ_MODE_RESTRICTION)}</span>
        </div>

        <div className={styles.columns}>
          {READ_MODE_CATALOG.map((entry) => (
            <Column key={entry.value} entry={entry} />
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
