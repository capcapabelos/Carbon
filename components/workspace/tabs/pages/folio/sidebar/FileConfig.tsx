'use client';
import React from 'react';
import styles from './sidebar.module.css';

export interface FileSettings {
  url: string;
  fileName: string;
}

interface FileConfigProps {
  settings?: FileSettings;
  onChange: (settings: FileSettings) => void;
}

export default function FileConfig({ settings, onChange }: FileConfigProps) {
  const current = settings || { url: '', fileName: '' };

  const handleChange = (field: keyof FileSettings, value: string) => {
    onChange({ ...current, [field]: value });
  };

  return (
    <div className={styles.configGroup}>
      <div className={styles.field}>
        <label className={styles.label}>File URL</label>
        <input 
          className={styles.input} 
          value={current.url || ''} 
          onChange={(e) => handleChange('url', e.target.value)}
          placeholder="https://example.com/document.pdf"
        />
      </div>
      <div className={styles.field}>
        <label className={styles.label}>Display Name</label>
        <input 
          className={styles.input} 
          value={current.fileName || ''} 
          onChange={(e) => handleChange('fileName', e.target.value)}
          placeholder="Q3 Report.pdf"
        />
      </div>
    </div>
  );
}
