'use client';
import React from 'react';
import styles from './sidebar.module.css';

export interface ChartSettings {
  type: 'bar' | 'line' | 'pie';
  dataJson: string;
  colorTheme: 'blue' | 'green' | 'orange' | 'purple';
  showValues: boolean;
  title: string;
}

interface ChartConfigProps {
  settings?: ChartSettings;
  onChange: (settings: ChartSettings) => void;
}

const COLOR_PREVIEWS: Record<string, string[]> = {
  blue:   ['#3B82F6', '#60A5FA', '#93C5FD'],
  green:  ['#22C55E', '#4ADE80', '#86EFAC'],
  orange: ['#F97316', '#FB923C', '#FDBA74'],
  purple: ['#8B5CF6', '#A78BFA', '#C4B5FD'],
};

export default function ChartConfig({ settings, onChange }: ChartConfigProps) {
  const current: ChartSettings = {
    type: settings?.type || 'bar',
    dataJson: settings?.dataJson || '',
    colorTheme: settings?.colorTheme || 'blue',
    showValues: settings?.showValues !== false,
    title: settings?.title || '',
  };

  const update = (patch: Partial<ChartSettings>) => {
    onChange({ ...current, ...patch });
  };

  return (
    <div className={styles.configGroup}>
      {/* Chart Title */}
      <div className={styles.field}>
        <label className={styles.label}>Chart Title</label>
        <input
          className={styles.input}
          type="text"
          value={current.title}
          onChange={(e) => update({ title: e.target.value })}
          placeholder="e.g. Monthly Revenue"
          style={{ fontSize: 13 }}
        />
      </div>

      {/* Chart Type */}
      <div className={styles.field}>
        <label className={styles.label}>Chart Type</label>
        <select
          className={styles.select}
          value={current.type}
          onChange={(e) => update({ type: e.target.value as ChartSettings['type'] })}
        >
          <option value="bar">Bar Chart</option>
          <option value="line">Line Chart</option>
          <option value="pie">Pie Chart</option>
        </select>
      </div>

      {/* Color Theme */}
      <div className={styles.field}>
        <label className={styles.label}>Color Theme</label>
        <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
          {Object.entries(COLOR_PREVIEWS).map(([key, colors]) => (
            <button
              key={key}
              onClick={() => update({ colorTheme: key as ChartSettings['colorTheme'] })}
              title={key.charAt(0).toUpperCase() + key.slice(1)}
              style={{
                display: 'flex',
                gap: 2,
                padding: '4px 6px',
                borderRadius: 6,
                border: current.colorTheme === key
                  ? '2px solid var(--ws-primary, #2d72d2)'
                  : '2px solid var(--ws-border, #333)',
                background: current.colorTheme === key
                  ? 'var(--ws-bg-hover, rgba(255,255,255,0.04))'
                  : 'transparent',
                cursor: 'pointer',
                transition: 'border-color 0.15s',
              }}
            >
              {colors.map((c, i) => (
                <div
                  key={i}
                  style={{
                    width: 12,
                    height: 12,
                    borderRadius: 3,
                    background: c,
                  }}
                />
              ))}
            </button>
          ))}
        </div>
      </div>

      {/* Show Values */}
      <div className={styles.field}>
        <label className={styles.label} style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={current.showValues}
            onChange={(e) => update({ showValues: e.target.checked })}
            style={{ accentColor: 'var(--ws-primary, #2d72d2)' }}
          />
          Show Values
        </label>
      </div>

      {/* Data JSON */}
      <div className={styles.field}>
        <label className={styles.label}>Data (JSON format)</label>
        <textarea
          className={styles.textarea}
          value={current.dataJson || ''}
          onChange={(e) => update({ dataJson: e.target.value })}
          placeholder={'[\n  {"name": "Jan", "value": 400},\n  {"name": "Feb", "value": 650},\n  {"name": "Mar", "value": 320}\n]'}
          rows={8}
          style={{ fontFamily: '"Fira Code", monospace', fontSize: 12, lineHeight: 1.6 }}
        />
      </div>
    </div>
  );
}
