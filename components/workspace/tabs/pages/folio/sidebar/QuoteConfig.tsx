// components/workspace/tabs/pages/folio/sidebar/QuoteConfig.tsx
/**
 * Quote Block Sidebar Config
 *
 * Settings: style variant, attribution text, show attribution toggle.
 */

'use client';

import React from 'react';
import styles from './sidebar.module.css';

// ============================================================================
// TYPES
// ============================================================================

export type QuoteStyle = 'default' | 'accent' | 'minimal' | 'bold';

export interface QuoteSettings {
  style: QuoteStyle;
  attribution: string;
  showAttribution: boolean;
}

export const QUOTE_STYLES: { id: QuoteStyle; label: string; borderColor: string }[] = [
  { id: 'default', label: 'Default', borderColor: 'var(--ws-border-strong)' },
  { id: 'accent', label: 'Accent', borderColor: '#2d72d2' },
  { id: 'minimal', label: 'Minimal', borderColor: 'var(--ws-text-quaternary)' },
  { id: 'bold', label: 'Bold', borderColor: 'var(--ws-text)' },
];

// ============================================================================
// COMPONENT
// ============================================================================

interface QuoteConfigProps {
  settings: QuoteSettings;
  onChange: (settings: QuoteSettings) => void;
}

export default function QuoteConfig({ settings, onChange }: QuoteConfigProps) {
  return (
    <>
      {/* Style selector */}
      <div className={styles.field}>
        <label className={styles.fieldLabel}>Style</label>
        <select
          className={styles.select}
          value={settings.style}
          onChange={e => onChange({ ...settings, style: e.target.value as QuoteStyle })}
        >
          {QUOTE_STYLES.map(s => (
            <option key={s.id} value={s.id}>{s.label}</option>
          ))}
        </select>
      </div>

      <div className={styles.divider} />

      {/* Show attribution */}
      <div className={styles.field}>
        <div className={styles.fieldRow}>
          <label className={styles.fieldLabel}>Show attribution</label>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              className={styles.toggleInput}
              checked={settings.showAttribution}
              onChange={e => onChange({ ...settings, showAttribution: e.target.checked })}
            />
            <span className={styles.toggleTrack} />
          </label>
        </div>
      </div>

      {/* Attribution text */}
      {settings.showAttribution && (
        <div className={styles.field}>
          <label className={styles.fieldLabel}>Attribution</label>
          <input
            className={styles.textInput}
            style={{ fontFamily: 'inherit' }}
            value={settings.attribution}
            onChange={e => onChange({ ...settings, attribution: e.target.value })}
            placeholder="Author name…"
          />
        </div>
      )}
    </>
  );
}
