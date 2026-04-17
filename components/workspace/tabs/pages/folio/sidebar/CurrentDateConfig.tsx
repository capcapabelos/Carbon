// components/workspace/tabs/pages/folio/sidebar/CurrentDateConfig.tsx
/**
 * Current Date block configurator
 * Controls: auto-update toggle, date format, timezone
 * Changes reflect immediately on the block element in the editor.
 */

'use client';

import React from 'react';
import styles from './sidebar.module.css';

export interface CurrentDateSettings {
  autoUpdate: boolean;
  format: 'date' | 'datetime' | 'iso' | 'relative' | 'time';
  timezone: 'local' | 'utc';
}

interface Props {
  settings: CurrentDateSettings;
  onChange: (settings: CurrentDateSettings) => void;
}

const FORMAT_OPTIONS = [
  { value: 'date', label: 'Date' },
  { value: 'datetime', label: 'Date & Time' },
  { value: 'iso', label: 'ISO instant' },
  { value: 'relative', label: 'Relative (e.g. "2 hours ago")' },
  { value: 'time', label: 'Time only' },
];

const TIMEZONE_OPTIONS = [
  { value: 'local', label: "The user's timezone" },
  { value: 'utc', label: 'UTC' },
];

export default function CurrentDateConfig({ settings, onChange }: Props) {
  return (
    <>
      {/* Auto-update */}
      <div className={styles.field}>
        <div className={styles.fieldRow} style={{ justifyContent: 'space-between' }}>
          <span className={styles.fieldLabel} style={{ fontSize: 13 }}>Auto-update date</span>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              className={styles.toggleInput}
              checked={settings.autoUpdate}
              onChange={e => onChange({ ...settings, autoUpdate: e.target.checked })}
            />
            <span className={styles.toggleTrack} />
          </label>
        </div>
      </div>

      {/* Format */}
      <div className={styles.field}>
        <span className={styles.fieldLabel}>Select date format and timezone</span>
        <select
          className={styles.select}
          value={settings.format}
          onChange={e => onChange({ ...settings, format: e.target.value as CurrentDateSettings['format'] })}
        >
          {FORMAT_OPTIONS.map(o => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      </div>

      {/* Timezone */}
      <div className={styles.field}>
        <span className={styles.fieldLabel}>Timezone</span>
        <select
          className={styles.select}
          value={settings.timezone}
          onChange={e => onChange({ ...settings, timezone: e.target.value as CurrentDateSettings['timezone'] })}
        >
          {TIMEZONE_OPTIONS.map(o => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      </div>

      {/* Warning callout */}
      {settings.timezone === 'local' && (
        <div className={styles.calloutWarning}>
          <svg className={styles.calloutIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M8 1.5L1 14h14L8 1.5z" /><path d="M8 6v4M8 11.5v.5" />
          </svg>
          <span className={styles.calloutText}>
            Setting the timezone to the user's timezone can cause the date displayed to be inconsistent with the currently displayed date while printing or exporting the document.
            <br /><br />
            To avoid these inconsistencies, please set the timezone to a static timezone.
          </span>
        </div>
      )}

      {settings.format === 'iso' && (
        <div className={styles.calloutWarning}>
          <svg className={styles.calloutIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M8 1.5L1 14h14L8 1.5z" /><path d="M8 6v4M8 11.5v.5" />
          </svg>
          <span className={styles.calloutText}>
            Rendering a date as an ISO instant automatically converts the time into UTC. For example: "01/01/20 12:00 EST" will be displayed as "2020-01-01T17:00:00.000Z".
          </span>
        </div>
      )}
    </>
  );
}
