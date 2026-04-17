// components/workspace/tabs/pages/folio/sidebar/TableConfig.tsx
'use client';

import React from 'react';
import styles from './sidebar.module.css';

export interface TableSettings {
  rows: number;
  cols: number;
  allowBreakRows: boolean;
  avoidPageBreak: boolean;
}

interface Props {
  settings: TableSettings;
  onChange: (settings: TableSettings) => void;
}

export default function TableConfig({ settings, onChange }: Props) {
  return (
    <>
      <div className={styles.field}>
        <span className={styles.fieldLabel} style={{ color: '#2d72d2', fontWeight: 600, fontSize: 13, borderBottom: '2px solid #2d72d2', paddingBottom: 4, display: 'inline-block' }}>Print settings</span>
      </div>

      <div className={styles.field}>
        <span className={styles.fieldLabel} style={{ fontSize: 13, fontWeight: 600 }}>Print behavior</span>
      </div>

      <div className={styles.field}>
        <div className={styles.fieldRow} style={{ justifyContent: 'space-between' }}>
          <span style={{ fontSize: 13, color: 'var(--ws-text)' }}>Allow table rows to break across pages</span>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              className={styles.toggleInput}
              checked={settings.allowBreakRows}
              onChange={e => onChange({ ...settings, allowBreakRows: e.target.checked })}
            />
            <span className={styles.toggleTrack} />
          </label>
        </div>
      </div>

      <div className={styles.field}>
        <div className={styles.fieldRow} style={{ justifyContent: 'space-between' }}>
          <span style={{ fontSize: 13, color: 'var(--ws-text)' }}>Avoid page break inside table</span>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              className={styles.toggleInput}
              checked={settings.avoidPageBreak}
              onChange={e => onChange({ ...settings, avoidPageBreak: e.target.checked })}
            />
            <span className={styles.toggleTrack} />
          </label>
        </div>
      </div>
    </>
  );
}
