// components/workspace/tabs/studio/classical/ClassicalOverview.tsx
/**
 * Overview tab for Classical ML runs.
 * Shows: algorithm, task type, target column, dataset, status, post-training metrics.
 */

'use client';

import React, { CSSProperties } from 'react';

interface ClassicalOverviewProps {
  metadata: any;
  runName: string;
  createdAt: string;
  onNavigate: (tab: string) => void;
}

// ── Styles ──

const accent = '#8B5CF6';

const card: CSSProperties = {
  padding: '16px 20px', borderRadius: 8,
  background: 'var(--ws-bg-elevated, #f3f4f6)',
  borderWidth: 1, borderStyle: 'solid', borderColor: 'var(--ws-border, #e5e7eb)',
};

const row: CSSProperties = {
  display: 'flex', justifyContent: 'space-between', alignItems: 'center',
  padding: '8px 0',
  borderBottomWidth: 1, borderBottomStyle: 'solid', borderBottomColor: 'var(--ws-border, #e5e7eb)',
};

const label: CSSProperties = {
  fontSize: 12, fontWeight: 500, color: 'var(--ws-text-tertiary, #9ca3af)',
};

const value: CSSProperties = {
  fontSize: 13, fontWeight: 500, color: 'var(--ws-text, #1f2937)',
};

const sectionTitle: CSSProperties = {
  fontSize: 11, fontWeight: 700, textTransform: 'uppercase' as const,
  letterSpacing: '0.5px', color: 'var(--ws-text-tertiary, #9ca3af)',
  marginBottom: 8,
};

const statCard: CSSProperties = {
  display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4,
  padding: '16px 12px', borderRadius: 8, flex: 1, minWidth: 80,
  background: 'var(--ws-bg-elevated, #f3f4f6)',
  borderWidth: 1, borderStyle: 'solid', borderColor: 'var(--ws-border, #e5e7eb)',
};

const statValue: CSSProperties = {
  fontSize: 22, fontWeight: 700, color: 'var(--ws-text, #1f2937)',
  lineHeight: '1',
};

const statLabel: CSSProperties = {
  fontSize: 10.5, fontWeight: 500, color: 'var(--ws-text-tertiary, #9ca3af)',
  textTransform: 'uppercase' as const, letterSpacing: '0.3px',
};

const statusBadge = (status: string): CSSProperties => {
  const colors: Record<string, { bg: string; text: string }> = {
    queued: { bg: 'rgba(156,163,175,0.12)', text: '#9ca3af' },
    training: { bg: 'rgba(251,191,36,0.12)', text: '#f59e0b' },
    ready: { bg: 'rgba(34,197,94,0.12)', text: '#22c55e' },
    failed: { bg: 'rgba(239,68,68,0.12)', text: '#ef4444' },
  };
  const c = colors[status] || colors.queued;
  return {
    display: 'inline-flex', alignItems: 'center', gap: 6,
    padding: '3px 10px', borderRadius: 12, fontSize: 12, fontWeight: 600,
    background: c.bg, color: c.text,
  };
};

const btnPrimary: CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
  padding: '10px 20px', borderRadius: 6, fontSize: 13, fontWeight: 600,
  fontFamily: 'inherit', cursor: 'pointer',
  color: '#fff', background: accent,
  borderWidth: 0, borderStyle: 'none', borderColor: 'transparent',
  transition: 'opacity 0.12s',
};

const btnSecondary: CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
  padding: '10px 20px', borderRadius: 6, fontSize: 13, fontWeight: 500,
  fontFamily: 'inherit', cursor: 'pointer',
  color: 'var(--ws-text-secondary, #6b7280)',
  background: 'none',
  borderWidth: 1, borderStyle: 'solid', borderColor: 'var(--ws-border, #e5e7eb)',
  transition: 'all 0.12s',
};

// ── Helpers ──

function formatDate(d: string) {
  return new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function taskLabel(t: string) {
  const map: Record<string, string> = {
    classification: 'Classification', regression: 'Regression',
    forecasting: 'Forecasting', 'anomaly-detection': 'Anomaly Detection',
    clustering: 'Clustering',
  };
  return map[t] || t;
}

function algoLabel(id: string) {
  const map: Record<string, string> = {
    xgboost: 'XGBoost', 'random-forest': 'Random Forest',
    lightgbm: 'LightGBM', linear: 'Linear / Logistic',
  };
  return map[id] || id;
}

// ── Component ──

export default function ClassicalOverview({ metadata, runName, createdAt, onNavigate }: ClassicalOverviewProps) {
  const config = metadata.config || {};
  const metrics = metadata.metrics || {};
  const st = metadata.status || 'queued';
  const dataSources = metadata.data_sources || [];
  const hasResults = metrics.accuracy !== undefined || metrics.loss !== undefined
    || metrics.rmse !== undefined || metrics.cluster_count !== undefined
    || metrics.anomaly_count !== undefined || (metrics.feature_importance || []).length > 0;
  const isTraining = metadata.training_job?.status === 'running';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20, padding: '20px 24px' }}>

      {/* ── Metrics bar (only if trained) ── */}
      {hasResults && (
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' as const }}>
          {metrics.accuracy !== undefined && (
            <div style={statCard}>
              <span style={statValue}>{(metrics.accuracy * 100).toFixed(1)}%</span>
              <span style={statLabel}>Accuracy</span>
            </div>
          )}
          {metrics.f1 !== undefined && (
            <div style={statCard}>
              <span style={statValue}>{metrics.f1.toFixed(3)}</span>
              <span style={statLabel}>F1 Score</span>
            </div>
          )}
          {metrics.loss !== undefined && (
            <div style={statCard}>
              <span style={statValue}>{metrics.loss.toFixed(4)}</span>
              <span style={statLabel}>Loss</span>
            </div>
          )}
          {metrics.training_loss !== undefined && (
            <div style={statCard}>
              <span style={statValue}>{metrics.training_loss.toFixed(4)}</span>
              <span style={statLabel}>Train Loss</span>
            </div>
          )}
          {metrics.validation_loss !== undefined && (
            <div style={statCard}>
              <span style={statValue}>{metrics.validation_loss.toFixed(4)}</span>
              <span style={statLabel}>Val Loss</span>
            </div>
          )}
        </div>
      )}

      {/* ── Two-column grid ── */}
      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 20 }}>

        {/* Left: Configuration */}
        <div style={card}>
          <div style={sectionTitle}>Configuration</div>
          {[
            ['Algorithm', algoLabel(metadata.base_model || '')],
            ['Task', taskLabel(config.ml_task || '')],
            ['Target column', config.target_column || '—'],
            ...(config.ml_task === 'forecasting' ? [
              ['Time column', config.time_column || '—'],
              ['Horizon', `${config.forecast_horizon || '—'} ${config.forecast_frequency || ''}`],
            ] : []),
            ['Dataset', dataSources[0]?.name || '—'],
            ['Rows', dataSources[0]?.rows?.toLocaleString() || '—'],
          ].map(([l, v], i) => (
            <div key={i} style={{ ...row, ...(i === 0 ? { borderTopWidth: 0 } : {}) }}>
              <span style={label}>{l}</span>
              <span style={value}>{v}</span>
            </div>
          ))}
        </div>

        {/* Right: Status + Actions */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={card}>
            <div style={sectionTitle}>Status</div>
            <div style={{ ...row, borderBottom: 'none' }}>
              <span style={label}>State</span>
              <span style={statusBadge(st)}>
                {st.charAt(0).toUpperCase() + st.slice(1)}
              </span>
            </div>
            <div style={row}>
              <span style={label}>Created</span>
              <span style={value}>{formatDate(createdAt)}</span>
            </div>
            {metadata.started_at && (
              <div style={row}>
                <span style={label}>Started</span>
                <span style={value}>{formatDate(metadata.started_at)}</span>
              </div>
            )}
            {metadata.completed_at && (
              <div style={row}>
                <span style={label}>Completed</span>
                <span style={value}>{formatDate(metadata.completed_at)}</span>
              </div>
            )}
            {metadata.description && (
              <div style={{ ...row, borderBottom: 'none' }}>
                <span style={label}>Description</span>
                <span style={{ ...value, maxWidth: 180, textAlign: 'right' as const }}>{metadata.description}</span>
              </div>
            )}
          </div>

          {/* Actions */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {!isTraining && !hasResults && (
              <button style={btnPrimary} onClick={() => onNavigate('training')}>
                <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" stroke="none"><path d="M4 2l10 6-10 6V2z" /></svg>
                Start Training
              </button>
            )}
            {hasResults && (
              <button style={btnPrimary} onClick={() => onNavigate('results')}>
                View Results
              </button>
            )}
            <button style={btnSecondary} onClick={() => onNavigate('data-preview')}>
              Preview Data
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
