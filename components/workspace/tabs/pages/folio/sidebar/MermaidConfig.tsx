'use client';
import React from 'react';
import styles from './sidebar.module.css';

export interface MermaidSettings {
  code: string;
}

interface MermaidConfigProps {
  settings?: MermaidSettings;
  onChange: (settings: MermaidSettings) => void;
}

export default function MermaidConfig({ settings, onChange }: MermaidConfigProps) {
  const current = settings || { code: '' };

  return (
    <div className={styles.configGroup}>
      <div className={styles.field}>
        <label className={styles.label}>Mermaid Syntax</label>
        <textarea 
          className={styles.textarea} 
          value={current.code || ''} 
          onChange={(e) => onChange({ ...current, code: e.target.value })}
          placeholder="graph TD;\n  A-->B;"
          rows={8}
          style={{ fontFamily: 'monospace', whiteSpace: 'pre' }}
        />
      </div>
    </div>
  );
}
