// components/workspace/tabs/pages/folio/sidebar/ChecklistConfig.tsx
/**
 * Checklist Config — sidebar panel for checklist/to-do blocks
 *
 * Shows:
 * - Progress summary
 * - Display toggles (show progress bar, hide completed)
 * - Bulk actions (check all, uncheck all, clear completed)
 */

'use client';

import React, { useMemo } from 'react';
import styles from './sidebar.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface ChecklistItem {
  id: string;
  text: string;
  checked: boolean;
}

export interface ChecklistSettings {
  items: ChecklistItem[];
  hideChecked: boolean;
  showProgress: boolean;
}

interface Props {
  settings: ChecklistSettings;
  onChange: (settings: ChecklistSettings) => void;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function ChecklistConfig({ settings, onChange }: Props) {
  const update = (patch: Partial<ChecklistSettings>) => {
    onChange({ ...settings, ...patch });
  };

  const checked = useMemo(() => settings.items.filter(i => i.checked).length, [settings.items]);
  const total = settings.items.length;
  const pct = total > 0 ? Math.round((checked / total) * 100) : 0;

  return (
    <>
      {/* Progress summary */}
      <div className={styles.field}>
        <span className={styles.fieldLabel}>Progress</span>
        <div style={{
          display: 'flex', alignItems: 'center', gap: 10,
          padding: '10px 0',
        }}>
          <div style={{
            flex: 1, height: 6, background: 'var(--ws-border)',
            borderRadius: 3, overflow: 'hidden',
          }}>
            <div style={{
              height: '100%', width: `${pct}%`,
              background: pct === 100 ? '#238551' : '#2d72d2',
              borderRadius: 3, transition: 'width 0.3s, background 0.3s',
            }} />
          </div>
          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text)', minWidth: 48, textAlign: 'right' }}>
            {checked}/{total}
          </span>
        </div>
        {pct === 100 && (
          <div style={{
            fontSize: 12, color: '#238551', fontWeight: 500,
            display: 'flex', alignItems: 'center', gap: 4,
          }}>
            <svg width={14} height={14} viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="7" cy="7" r="5.5" />
              <path d="M4.5 7l1.5 1.5 3-3" />
            </svg>
            All tasks complete
          </div>
        )}
      </div>

      <div className={styles.divider} />

      {/* Display options */}
      <div className={styles.field}>
        <span className={styles.fieldLabel} style={{ fontWeight: 600, fontSize: 13, color: 'var(--ws-text)' }}>
          Display options
        </span>
      </div>

      <div className={styles.field}>
        <div className={styles.fieldRow} style={{ justifyContent: 'space-between' }}>
          <span style={{ fontSize: 13, color: 'var(--ws-text)' }}>Show progress bar</span>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              className={styles.toggleInput}
              checked={settings.showProgress ?? true}
              onChange={e => update({ showProgress: e.target.checked })}
            />
            <span className={styles.toggleTrack} />
          </label>
        </div>
      </div>

      <div className={styles.field}>
        <div className={styles.fieldRow} style={{ justifyContent: 'space-between' }}>
          <span style={{ fontSize: 13, color: 'var(--ws-text)' }}>Hide completed items</span>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              className={styles.toggleInput}
              checked={settings.hideChecked ?? false}
              onChange={e => update({ hideChecked: e.target.checked })}
            />
            <span className={styles.toggleTrack} />
          </label>
        </div>
      </div>

      <div className={styles.divider} />

      {/* Bulk actions */}
      <div className={styles.field}>
        <span className={styles.fieldLabel} style={{ fontWeight: 600, fontSize: 13, color: 'var(--ws-text)' }}>
          Actions
        </span>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <button
          style={{
            display: 'flex', alignItems: 'center', gap: 8,
            padding: '8px 10px', border: 'none', borderRadius: 4,
            background: 'none', cursor: 'pointer', fontFamily: 'inherit',
            fontSize: 13, color: 'var(--ws-text)', textAlign: 'left',
          }}
          onMouseEnter={e => (e.currentTarget.style.background = 'var(--ws-bg-hover)')}
          onMouseLeave={e => (e.currentTarget.style.background = 'none')}
          onClick={() => update({ items: settings.items.map(i => ({ ...i, checked: true })) })}
        >
          <svg width={14} height={14} viewBox="0 0 14 14" fill="none" stroke="#238551" strokeWidth="1.5">
            <rect x="1.5" y="1.5" width="11" height="11" rx="2" />
            <path d="M4 7l2 2 4-4" />
          </svg>
          Check all
        </button>

        <button
          style={{
            display: 'flex', alignItems: 'center', gap: 8,
            padding: '8px 10px', border: 'none', borderRadius: 4,
            background: 'none', cursor: 'pointer', fontFamily: 'inherit',
            fontSize: 13, color: 'var(--ws-text)', textAlign: 'left',
          }}
          onMouseEnter={e => (e.currentTarget.style.background = 'var(--ws-bg-hover)')}
          onMouseLeave={e => (e.currentTarget.style.background = 'none')}
          onClick={() => update({ items: settings.items.map(i => ({ ...i, checked: false })) })}
        >
          <svg width={14} height={14} viewBox="0 0 14 14" fill="none" stroke="var(--ws-text-secondary)" strokeWidth="1.5">
            <rect x="1.5" y="1.5" width="11" height="11" rx="2" />
          </svg>
          Uncheck all
        </button>

        <button
          style={{
            display: 'flex', alignItems: 'center', gap: 8,
            padding: '8px 10px', border: 'none', borderRadius: 4,
            background: 'none', cursor: 'pointer', fontFamily: 'inherit',
            fontSize: 13, color: checked > 0 ? '#db3737' : 'var(--ws-text-quaternary)', textAlign: 'left',
          }}
          onMouseEnter={e => { if (checked > 0) e.currentTarget.style.background = 'rgba(219,55,55,0.06)'; }}
          onMouseLeave={e => (e.currentTarget.style.background = 'none')}
          onClick={() => {
            if (checked > 0) {
              update({ items: settings.items.filter(i => !i.checked) });
            }
          }}
        >
          <svg width={14} height={14} viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M2 4h10M4 4V2.5a.5.5 0 01.5-.5h5a.5.5 0 01.5.5V4M5.5 6.5v3M8.5 6.5v3" />
            <path d="M3 4l.5 7.5a1 1 0 001 .5h5a1 1 0 001-.5L11 4" />
          </svg>
          Clear completed ({checked})
        </button>
      </div>
    </>
  );
}
