// components/workspace/tabs/studio/outputfolder/MLConfigStep.tsx
/**
 * ML Configuration Step — Self-contained wizard step for Classical ML.
 *
 * Configures: target column, forecasting params, train/test split.
 * Task type is read-only (set in step 1).
 * Fully autonomous with inline styles, dark/light mode via CSS vars.
 */

'use client';

import React, { CSSProperties } from 'react';

// ============================================================================
// TYPES (exported for parent)
// ============================================================================

export type MLTaskType = 'classification' | 'regression' | 'forecasting' | 'anomaly-detection' | 'clustering';

export interface MLConfig {
  taskType: MLTaskType;
  targetColumn: string;
  featureColumns: string[];
  timeColumn: string;
  forecastHorizon: number;
  forecastFrequency: 'daily' | 'weekly' | 'monthly' | 'yearly';
}

export const ML_TASKS: Array<{ id: MLTaskType; label: string; desc: string; icon: string; needsTarget: boolean }> = [
  { id: 'classification', label: 'Classification', desc: 'Predict a category', icon: '⊞', needsTarget: true },
  { id: 'regression', label: 'Regression', desc: 'Predict a number', icon: '⊿', needsTarget: true },
  { id: 'forecasting', label: 'Forecasting', desc: 'Predict future values', icon: '⏱', needsTarget: true },
  { id: 'anomaly-detection', label: 'Anomaly Detection', desc: 'Find outliers', icon: '⚡', needsTarget: false },
  { id: 'clustering', label: 'Clustering', desc: 'Group similar records', icon: '◎', needsTarget: false },
];

export function createDefaultMLConfig(): MLConfig {
  return {
    taskType: 'classification',
    targetColumn: '',
    featureColumns: [],
    timeColumn: '',
    forecastHorizon: 7,
    forecastFrequency: 'daily',
  };
}

interface MLConfigStepProps {
  config: MLConfig;
  onChange: (config: MLConfig) => void;
  columns: string[];
  isLoadingColumns: boolean;
}

// ============================================================================
// STYLES — all via CSS variables for dark/light mode
// ============================================================================

const accent = '#8B5CF6';

const s = {
  root: {
    display: 'flex', flexDirection: 'column', gap: 22,
  } as CSSProperties,

  section: {
    display: 'flex', flexDirection: 'column', gap: 8,
  } as CSSProperties,

  label: {
    fontSize: 12, fontWeight: 600,
    color: 'var(--ws-text-secondary, #6b7280)',
  } as CSSProperties,

  hint: {
    fontSize: 11, lineHeight: '1.4', marginTop: -2,
    color: 'var(--ws-text-quaternary, #9ca3af)',
  } as CSSProperties,

  input: {
    padding: '9px 12px', fontSize: 13, fontFamily: 'inherit',
    color: 'var(--ws-text, #1f2937)',
    background: 'var(--ws-input-bg, #f9fafb)',
    borderWidth: 1, borderStyle: 'solid',
    borderColor: 'var(--ws-border, #e5e7eb)',
    borderRadius: 6, outline: 'none',
    width: '100%', boxSizing: 'border-box' as const,
    transition: 'border-color 0.12s',
  } as CSSProperties,

  divider: {
    height: 1, margin: '4px 0',
    background: 'var(--ws-border, #e5e7eb)',
  } as CSSProperties,

  forecastGrid: {
    display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16,
  } as CSSProperties,

  loadingRow: {
    display: 'flex', alignItems: 'center', gap: 8,
    padding: '8px 0', fontSize: 12,
    color: 'var(--ws-text-tertiary, #9ca3af)',
  } as CSSProperties,

  taskBadge: {
    display: 'flex', alignItems: 'center', gap: 10,
    padding: '10px 14px', borderRadius: 8,
    background: 'var(--ws-bg-elevated, #f3f4f6)',
    borderWidth: 1, borderStyle: 'solid',
    borderColor: 'var(--ws-border, #e5e7eb)',
  } as CSSProperties,

  taskBadgeIcon: {
    fontSize: 20, lineHeight: '1',
  } as CSSProperties,

  taskBadgeLabel: {
    fontSize: 14, fontWeight: 600,
    color: 'var(--ws-text, #1f2937)',
  } as CSSProperties,

  taskBadgeDesc: {
    fontSize: 12, marginLeft: 8,
    color: 'var(--ws-text-tertiary, #9ca3af)',
  } as CSSProperties,
};

const INJECT_CSS = `
@keyframes mlc-spin { to { transform: rotate(360deg); } }
.mlc-spinner {
  width: 14px; height: 14px; border-radius: 50%;
  border: 2px solid var(--ws-border, #e5e7eb);
  border-top-color: ${accent};
  animation: mlc-spin 0.6s linear infinite;
}
.mlc-select {
  padding: 9px 12px;
  font-size: 13px;
  font-family: inherit;
  color: var(--ws-text, #1f2937);
  background: var(--ws-input-bg, #f9fafb);
  border: 1px solid var(--ws-border, #e5e7eb);
  border-radius: 6px;
  outline: none;
  cursor: pointer;
  width: 100%;
  box-sizing: border-box;
  transition: border-color 0.12s;
}
.mlc-select:focus {
  border-color: ${accent};
}
.mlc-select option {
  background: var(--ws-bg-elevated, #f3f4f6);
  color: var(--ws-text, #1f2937);
}
`;

// ============================================================================
// COMPONENT
// ============================================================================

export default function MLConfigStep({ config, onChange, columns, isLoadingColumns }: MLConfigStepProps) {
  const set = (patch: Partial<MLConfig>) => onChange({ ...config, ...patch });

  const currentTask = ML_TASKS.find(t => t.id === config.taskType);
  const horizonUnit = config.forecastFrequency === 'daily' ? 'days'
    : config.forecastFrequency === 'weekly' ? 'weeks'
    : config.forecastFrequency === 'monthly' ? 'months' : 'years';

  return (
    <div style={s.root}>
      <style>{INJECT_CSS}</style>

      {/* ── Task badge (read-only, set in step 1) ── */}
      <div style={s.taskBadge}>
        <span style={s.taskBadgeIcon}>{currentTask?.icon}</span>
        <div>
          <span style={s.taskBadgeLabel}>{currentTask?.label}</span>
          <span style={s.taskBadgeDesc}>{currentTask?.desc}</span>
        </div>
      </div>

      <div style={s.divider} />

      {/* ── Target column ── */}
      {currentTask?.needsTarget && (
        <div style={s.section}>
          <span style={s.label}>Target column</span>
          <span style={s.hint}>The column the model will learn to predict.</span>
          {isLoadingColumns ? (
            <div style={s.loadingRow}><div className="mlc-spinner" /> Loading columns…</div>
          ) : columns.length > 0 ? (
            <select
              className="mlc-select"
              value={config.targetColumn}
              onChange={e => set({ targetColumn: e.target.value })}
            >
              <option value="">Select target column</option>
              {columns.map(col => <option key={col} value={col}>{col}</option>)}
            </select>
          ) : (
            <input
              style={s.input}
              placeholder="e.g. churn, price, category"
              value={config.targetColumn}
              onChange={e => set({ targetColumn: e.target.value })}
            />
          )}
        </div>
      )}

      {/* ── Forecasting fields ── */}
      {config.taskType === 'forecasting' && (
        <>
          <div style={s.section}>
            <span style={s.label}>Time column</span>
            <span style={s.hint}>The column representing timestamps or dates.</span>
            {columns.length > 0 ? (
              <select
                className="mlc-select"
                value={config.timeColumn}
                onChange={e => set({ timeColumn: e.target.value })}
              >
                <option value="">Select time column</option>
                {columns.map(col => <option key={col} value={col}>{col}</option>)}
              </select>
            ) : (
              <input
                style={s.input}
                placeholder="e.g. date, timestamp, created_at"
                value={config.timeColumn}
                onChange={e => set({ timeColumn: e.target.value })}
              />
            )}
          </div>
          <div style={s.forecastGrid}>
            <div style={s.section}>
              <span style={s.label}>Frequency</span>
              <select
                className="mlc-select"
                value={config.forecastFrequency}
                onChange={e => set({ forecastFrequency: e.target.value as MLConfig['forecastFrequency'] })}
              >
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
                <option value="yearly">Yearly</option>
              </select>
            </div>
            <div style={s.section}>
              <span style={s.label}>Horizon</span>
              <input
                style={s.input}
                type="number"
                min={1}
                max={365}
                value={config.forecastHorizon}
                onChange={e => set({ forecastHorizon: Math.max(1, parseInt(e.target.value) || 1) })}
              />
              <span style={s.hint}>{config.forecastHorizon} {horizonUnit} ahead</span>
            </div>
          </div>
        </>
      )}

    </div>
  );
}
