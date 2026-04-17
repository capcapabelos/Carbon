// components/workspace/tabs/pages/folio/sidebar/CalloutConfig.tsx
/**
 * Callout Config — sidebar panel for callout blocks
 *
 * Shows:
 * - Style presets (Info, Success, Warning, Danger, Tip, Note)
 * - Icon selector
 * - Color customization
 * - Display options (collapsible, show border)
 */

'use client';

import React from 'react';
import styles from './sidebar.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface CalloutSettings {
  style: 'info' | 'success' | 'warning' | 'danger' | 'tip' | 'note';
  icon: string;
  title: string;
  collapsible: boolean;
  collapsed: boolean;
  showBorder: boolean;
}

// ── Preset definitions ──
const PRESETS: Array<{
  id: CalloutSettings['style'];
  label: string;
  icon: string;
  bg: string;
  border: string;
  text: string;
  accent: string;
}> = [
  { id: 'info',    label: 'Info',    icon: 'ℹ️', bg: 'rgba(45,114,210,0.06)',  border: 'rgba(45,114,210,0.25)',  text: '#1a5bb5', accent: '#2d72d2' },
  { id: 'success', label: 'Success', icon: '✅', bg: 'rgba(35,133,81,0.06)',   border: 'rgba(35,133,81,0.25)',   text: '#1a7a4a', accent: '#238551' },
  { id: 'warning', label: 'Warning', icon: '⚠️', bg: 'rgba(212,168,42,0.08)',  border: 'rgba(212,168,42,0.3)',   text: '#8a6d1b', accent: '#d4a82a' },
  { id: 'danger',  label: 'Danger',  icon: '🚨', bg: 'rgba(219,55,55,0.06)',   border: 'rgba(219,55,55,0.2)',    text: '#b52a2a', accent: '#db3737' },
  { id: 'tip',     label: 'Tip',     icon: '💡', bg: 'rgba(251,191,36,0.06)',   border: 'rgba(251,191,36,0.2)',   text: '#c89b1e', accent: '#FBBF24' },
  { id: 'note',    label: 'Note',    icon: '📝', bg: 'var(--ws-bg-subtle)',      border: 'var(--ws-border-strong)', text: 'var(--ws-text-secondary)', accent: 'var(--ws-text-tertiary)' },
];

export function getPreset(style: CalloutSettings['style']) {
  return PRESETS.find(p => p.id === style) || PRESETS[0];
}

// ── Common icons for quick selection ──
const ICON_OPTIONS = ['ℹ️', '✅', '⚠️', '🚨', '💡', '📝', '🔥', '⭐', '🎯', '📌', '🔔', '💬', '🛑', '🚀', '📢', '🧠'];

interface Props {
  settings: CalloutSettings;
  onChange: (settings: CalloutSettings) => void;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function CalloutConfig({ settings, onChange }: Props) {
  const update = (patch: Partial<CalloutSettings>) => {
    onChange({ ...settings, ...patch });
  };

  const currentPreset = getPreset(settings.style);

  return (
    <>
      {/* ── Style presets ── */}
      <div className={styles.field}>
        <span className={styles.fieldLabel}>Style</span>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6 }}>
          {PRESETS.map(p => (
            <button
              key={p.id}
              onClick={() => update({ style: p.id, icon: p.icon })}
              style={{
                display: 'flex', alignItems: 'center', gap: 6,
                padding: '8px 10px', borderRadius: 6, cursor: 'pointer',
                border: settings.style === p.id ? `2px solid ${p.accent}` : '2px solid transparent',
                background: p.bg, fontFamily: 'inherit', fontSize: 12,
                fontWeight: settings.style === p.id ? 600 : 400,
                color: p.text, transition: 'all 0.1s',
              }}
            >
              <span style={{ fontSize: 14 }}>{p.icon}</span>
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div className={styles.divider} />

      {/* ── Icon selector ── */}
      <div className={styles.field}>
        <span className={styles.fieldLabel}>Icon</span>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {ICON_OPTIONS.map(ic => (
            <button
              key={ic}
              onClick={() => update({ icon: ic })}
              style={{
                width: 32, height: 32, display: 'flex', alignItems: 'center',
                justifyContent: 'center', border: 'none', borderRadius: 6,
                cursor: 'pointer', fontSize: 16,
                background: settings.icon === ic ? 'rgba(45,114,210,0.1)' : 'transparent',
                outline: settings.icon === ic ? '2px solid #2d72d2' : 'none',
                transition: 'all 0.1s',
              }}
            >
              {ic}
            </button>
          ))}
        </div>
      </div>

      <div className={styles.divider} />

      {/* ── Title ── */}
      <div className={styles.field}>
        <span className={styles.fieldLabel}>Title (optional)</span>
        <input
          className={styles.textInput}
          style={{ fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif' }}
          value={settings.title || ''}
          onChange={e => update({ title: e.target.value })}
          placeholder={currentPreset.label}
        />
      </div>

      <div className={styles.divider} />

      {/* ── Display options ── */}
      <div className={styles.field}>
        <span className={styles.fieldLabel} style={{ fontWeight: 600, fontSize: 13, color: 'var(--ws-text)' }}>
          Display options
        </span>
      </div>

      <div className={styles.field}>
        <div className={styles.fieldRow} style={{ justifyContent: 'space-between' }}>
          <span style={{ fontSize: 13, color: 'var(--ws-text)' }}>Collapsible</span>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              className={styles.toggleInput}
              checked={settings.collapsible ?? false}
              onChange={e => update({ collapsible: e.target.checked, collapsed: false })}
            />
            <span className={styles.toggleTrack} />
          </label>
        </div>
      </div>

      <div className={styles.field}>
        <div className={styles.fieldRow} style={{ justifyContent: 'space-between' }}>
          <span style={{ fontSize: 13, color: 'var(--ws-text)' }}>Show border</span>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              className={styles.toggleInput}
              checked={settings.showBorder ?? true}
              onChange={e => update({ showBorder: e.target.checked })}
            />
            <span className={styles.toggleTrack} />
          </label>
        </div>
      </div>
    </>
  );
}
