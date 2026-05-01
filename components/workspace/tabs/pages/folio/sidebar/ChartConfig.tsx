'use client';
import React from 'react';
import styles from './sidebar.module.css';

export interface ChartSettings {
  type: 'bar' | 'line' | 'pie';
  dataJson: string;
}

interface ChartConfigProps {
  settings?: ChartSettings;
  onChange: (settings: ChartSettings) => void;
}

export default function ChartConfig({ settings, onChange }: ChartConfigProps) {
  const current = settings || { type: 'bar', dataJson: '' };

  const handleChange = (field: keyof ChartSettings, value: string) => {
    onChange({ ...current, [field]: value });
  };

  return (
    <div className={styles.configGroup}>
      <div className={styles.field}>
        <label className={styles.label}>Chart Type</label>
        <select 
          className={styles.select}
          value={current.type}
          onChange={(e) => handleChange('type', e.target.value)}
        >
          <option value="bar">Bar Chart</option>
          <option value="line">Line Chart</option>
          <option value="pie">Pie Chart</option>
        </select>
      </div>
      <div className={styles.field}>
        <label className={styles.label}>Data (JSON format)</label>
        <textarea 
          className={styles.textarea} 
          value={current.dataJson || ''} 
          onChange={(e) => handleChange('dataJson', e.target.value)}
          placeholder='[{"name": "Jan", "value": 400}]'
          rows={6}
          style={{ fontFamily: 'monospace' }}
        />
      </div>
    </div>
  );
}
