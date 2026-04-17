// components/workspace/tabs/pages/folio/sidebar/ToggleConfig.tsx
/**
 * Toggle Block Sidebar Config
 *
 * Settings: heading text, default expanded/collapsed state.
 */

'use client';

import React from 'react';
import styles from './sidebar.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface ToggleSettings {
  heading: string;
  defaultExpanded: boolean;
}

// ============================================================================
// COMPONENT
// ============================================================================

interface ToggleConfigProps {
  settings: ToggleSettings;
  onChange: (settings: ToggleSettings) => void;
}

export default function ToggleConfig({ settings, onChange }: ToggleConfigProps) {
  return (
    <>
      {/* Heading */}
      <div className={styles.field}>
        <label className={styles.fieldLabel}>Heading</label>
        <input
          className={styles.textInput}
          style={{ fontFamily: 'inherit' }}
          value={settings.heading}
          onChange={e => onChange({ ...settings, heading: e.target.value })}
          placeholder="Toggle heading…"
        />
      </div>

      <div className={styles.divider} />

      {/* Default expanded */}
      <div className={styles.field}>
        <div className={styles.fieldRow}>
          <label className={styles.toggleInput ? styles.fieldLabel : styles.fieldLabel}>Default expanded</label>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              className={styles.toggleInput}
              checked={settings.defaultExpanded}
              onChange={e => onChange({ ...settings, defaultExpanded: e.target.checked })}
            />
            <span className={styles.toggleTrack} />
          </label>
        </div>
      </div>
    </>
  );
}
