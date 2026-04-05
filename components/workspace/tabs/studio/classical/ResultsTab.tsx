// components/workspace/tabs/studio/classical/ResultsTab.tsx
/**
 * Results tab for Classical ML runs.
 * Shows: metrics, feature importance, model performance summary.
 */

'use client';

import React, { CSSProperties } from 'react';

interface ResultsTabProps {
  metadata: any;
  onNavigate: (tab: string) => void;
}

// ── Styles ──

const accent = '#8B5CF6';

const metricCard: CSSProperties = {
  display: 'flex', flexDirection: 'column', alignItems: 'center',
  gap: 6, padding: '20px 16px', borderRadius: 10, flex: 1, minWidth: 100,
  background: 'var(--ws-bg-elevated, #f3f4f6)',
  borderWidth: 1, borderStyle: 'solid', borderColor: 'var(--ws-border, #e5e7eb)',
};

const metricValue: CSSProperties = {
  fontSize: 28, fontWeight: 800, lineHeight: '1',
  color: 'var(--ws-text, #1f2937)',
};

const metricLabel: CSSProperties = {
  fontSize: 11, fontWeight: 600, textTransform: 'uppercase' as const,
  letterSpacing: '0.4px', color: 'var(--ws-text-tertiary, #9ca3af)',
};

const card: CSSProperties = {
  padding: '20px 24px', borderRadius: 8,
  background: 'var(--ws-bg-elevated, #f3f4f6)',
  borderWidth: 1, borderStyle: 'solid', borderColor: 'var(--ws-border, #e5e7eb)',
};

const sectionTitle: CSSProperties = {
  fontSize: 11, fontWeight: 700, textTransform: 'uppercase' as const,
  letterSpacing: '0.5px', color: 'var(--ws-text-tertiary, #9ca3af)',
  marginBottom: 14,
};

const featureRow: CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 10, padding: '6px 0',
};

const featureName: CSSProperties = {
  fontSize: 12, fontWeight: 500, color: 'var(--ws-text, #1f2937)',
  minWidth: 120, flexShrink: 0,
};

const featureBarBg: CSSProperties = {
  flex: 1, height: 8, borderRadius: 4,
  background: 'var(--ws-border, #e5e7eb)',
  overflow: 'hidden',
};

const featureBarFill: CSSProperties = {
  height: '100%', borderRadius: 4,
  background: accent, transition: 'width 0.3s ease',
};

const featureScore: CSSProperties = {
  fontSize: 11, fontWeight: 600, color: 'var(--ws-text-secondary, #6b7280)',
  minWidth: 40, textAlign: 'right' as const,
};

const emptyState: CSSProperties = {
  display: 'flex', flexDirection: 'column', alignItems: 'center',
  gap: 12, padding: '60px 20px', textAlign: 'center' as const,
};

const btnPrimary: CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 8,
  padding: '10px 24px', borderRadius: 6, fontSize: 13, fontWeight: 600,
  fontFamily: 'inherit', cursor: 'pointer',
  color: '#fff', background: accent,
  borderWidth: 0, borderStyle: 'none', borderColor: 'transparent',
};

// ── Component ──

export default function ResultsTab({ metadata, onNavigate }: ResultsTabProps) {
  const metrics = metadata.metrics || {};
  const config = metadata.config || {};
  const featureImportance: Array<{ name: string; score: number }> = metrics.feature_importance || [];
  const hasResults = metrics.accuracy !== undefined || metrics.loss !== undefined
    || metrics.training_loss !== undefined || metrics.f1 !== undefined
    || metrics.rmse !== undefined || metrics.r2 !== undefined
    || metrics.cluster_count !== undefined || metrics.anomaly_count !== undefined
    || featureImportance.length > 0;

  if (!hasResults) {
    return (
      <div style={emptyState}>
        <svg width="48" height="48" viewBox="0 0 48 48" fill="none" stroke="var(--ws-text-quaternary, #d1d5db)" strokeWidth="1.5">
          <path d="M6 38V18h8v20H6zM20 38V10h8v28h-8zM34 38V24h8v14h-8z" />
        </svg>
        <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--ws-text-secondary, #6b7280)' }}>No results yet</div>
        <div style={{ fontSize: 13, color: 'var(--ws-text-tertiary, #9ca3af)', maxWidth: 320 }}>
          Train your model first to see performance metrics, feature importance, and predictions.
        </div>
        <button style={btnPrimary} onClick={() => onNavigate('training')}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" stroke="none"><path d="M4 2l10 6-10 6V2z" /></svg>
          Go to Training
        </button>
      </div>
    );
  }

  const maxImportance = featureImportance.length > 0
    ? Math.max(...featureImportance.map(f => f.score))
    : 1;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20, padding: '20px 24px' }}>

      {/* ── Metrics cards ── */}
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' as const }}>
        {/* Classification */}
        {metrics.accuracy !== undefined && (
          <div style={metricCard}>
            <span style={{ ...metricValue, color: '#22c55e' }}>{(metrics.accuracy * 100).toFixed(1)}%</span>
            <span style={metricLabel}>Accuracy</span>
          </div>
        )}
        {metrics.f1 !== undefined && (
          <div style={metricCard}>
            <span style={{ ...metricValue, color: accent }}>{metrics.f1.toFixed(3)}</span>
            <span style={metricLabel}>F1 Score</span>
          </div>
        )}
        {metrics.precision !== undefined && (
          <div style={metricCard}>
            <span style={metricValue}>{metrics.precision.toFixed(3)}</span>
            <span style={metricLabel}>Precision</span>
          </div>
        )}
        {metrics.recall !== undefined && (
          <div style={metricCard}>
            <span style={metricValue}>{metrics.recall.toFixed(3)}</span>
            <span style={metricLabel}>Recall</span>
          </div>
        )}
        {/* Regression / Forecasting */}
        {metrics.rmse !== undefined && (
          <div style={metricCard}>
            <span style={metricValue}>{metrics.rmse.toFixed(4)}</span>
            <span style={metricLabel}>RMSE</span>
          </div>
        )}
        {metrics.mae !== undefined && (
          <div style={metricCard}>
            <span style={metricValue}>{metrics.mae.toFixed(4)}</span>
            <span style={metricLabel}>MAE</span>
          </div>
        )}
        {metrics.r2 !== undefined && (
          <div style={metricCard}>
            <span style={{ ...metricValue, color: metrics.r2 > 0.7 ? '#22c55e' : metrics.r2 > 0.4 ? '#f59e0b' : '#ef4444' }}>
              {metrics.r2.toFixed(4)}
            </span>
            <span style={metricLabel}>R² Score</span>
          </div>
        )}
        {metrics.mape !== undefined && (
          <div style={metricCard}>
            <span style={metricValue}>{(metrics.mape * 100).toFixed(1)}%</span>
            <span style={metricLabel}>MAPE</span>
          </div>
        )}
        {/* Clustering */}
        {metrics.cluster_count !== undefined && (
          <div style={metricCard}>
            <span style={{ ...metricValue, color: accent }}>{metrics.cluster_count}</span>
            <span style={metricLabel}>Clusters</span>
          </div>
        )}
        {/* Anomaly Detection */}
        {metrics.anomaly_count !== undefined && (
          <div style={metricCard}>
            <span style={{ ...metricValue, color: '#ef4444' }}>{metrics.anomaly_count}</span>
            <span style={metricLabel}>Anomalies</span>
          </div>
        )}
        {metrics.anomaly_percentage !== undefined && (
          <div style={metricCard}>
            <span style={metricValue}>{(metrics.anomaly_percentage * 100).toFixed(1)}%</span>
            <span style={metricLabel}>Anomaly Rate</span>
          </div>
        )}
        {/* General */}
        {metrics.train_size !== undefined && (
          <div style={metricCard}>
            <span style={metricValue}>{metrics.train_size.toLocaleString()}</span>
            <span style={metricLabel}>Train Rows</span>
          </div>
        )}
        {metrics.test_size !== undefined && metrics.test_size > 0 && (
          <div style={metricCard}>
            <span style={metricValue}>{metrics.test_size.toLocaleString()}</span>
            <span style={metricLabel}>Test Rows</span>
          </div>
        )}
      </div>

      {/* ── AutoML Leaderboard ── */}
      {metadata.automl_leaderboard && metadata.automl_leaderboard.length > 0 && (
        <div style={card}>
          <div style={sectionTitle}>AutoML Leaderboard ({metadata.automl_leaderboard.length} trials)</div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
              <thead>
                <tr>
                  <th style={{ padding: '8px 12px', textAlign: 'left', color: 'var(--ws-text-quaternary, #d1d5db)', fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.4px', borderBottomWidth: 1, borderBottomStyle: 'solid', borderBottomColor: 'var(--ws-border, #e5e7eb)' }}>#</th>
                  <th style={{ padding: '8px 12px', textAlign: 'left', color: 'var(--ws-text-quaternary, #d1d5db)', fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.4px', borderBottomWidth: 1, borderBottomStyle: 'solid', borderBottomColor: 'var(--ws-border, #e5e7eb)' }}>Algorithm</th>
                  <th style={{ padding: '8px 12px', textAlign: 'right', color: 'var(--ws-text-quaternary, #d1d5db)', fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.4px', borderBottomWidth: 1, borderBottomStyle: 'solid', borderBottomColor: 'var(--ws-border, #e5e7eb)' }}>CV Score</th>
                  <th style={{ padding: '8px 12px', textAlign: 'right', color: 'var(--ws-text-quaternary, #d1d5db)', fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.4px', borderBottomWidth: 1, borderBottomStyle: 'solid', borderBottomColor: 'var(--ws-border, #e5e7eb)' }}>Std</th>
                  <th style={{ padding: '8px 12px', textAlign: 'left', color: 'var(--ws-text-quaternary, #d1d5db)', fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.4px', borderBottomWidth: 1, borderBottomStyle: 'solid', borderBottomColor: 'var(--ws-border, #e5e7eb)' }}>Params</th>
                </tr>
              </thead>
              <tbody>
                {metadata.automl_leaderboard.map((trial: any, i: number) => (
                  <tr key={i} style={{ background: i === 0 ? 'rgba(34,197,94,0.04)' : i % 2 === 0 ? 'transparent' : 'var(--ws-bg-subtle, rgba(0,0,0,0.015))' }}>
                    <td style={{ padding: '7px 12px', color: i === 0 ? '#22c55e' : 'var(--ws-text-quaternary, #d1d5db)', fontWeight: i === 0 ? 700 : 400, borderBottomWidth: 1, borderBottomStyle: 'solid', borderBottomColor: 'var(--ws-border, #e5e7eb)' }}>
                      {i === 0 ? '★' : i + 1}
                    </td>
                    <td style={{ padding: '7px 12px', color: 'var(--ws-text, #1f2937)', fontWeight: i === 0 ? 600 : 400, borderBottomWidth: 1, borderBottomStyle: 'solid', borderBottomColor: 'var(--ws-border, #e5e7eb)' }}>
                      {trial.algorithm}
                    </td>
                    <td style={{ padding: '7px 12px', textAlign: 'right', fontWeight: 600, fontFamily: "'SF Mono', monospace", color: i === 0 ? '#22c55e' : 'var(--ws-text, #1f2937)', borderBottomWidth: 1, borderBottomStyle: 'solid', borderBottomColor: 'var(--ws-border, #e5e7eb)' }}>
                      {trial.score >= 0 ? trial.score.toFixed(4) : Math.abs(trial.score).toFixed(4)}
                    </td>
                    <td style={{ padding: '7px 12px', textAlign: 'right', color: 'var(--ws-text-tertiary, #9ca3af)', fontFamily: "'SF Mono', monospace", borderBottomWidth: 1, borderBottomStyle: 'solid', borderBottomColor: 'var(--ws-border, #e5e7eb)' }}>
                      ±{(trial.scoreStd || 0).toFixed(4)}
                    </td>
                    <td style={{ padding: '7px 12px', color: 'var(--ws-text-tertiary, #9ca3af)', fontSize: 11, borderBottomWidth: 1, borderBottomStyle: 'solid', borderBottomColor: 'var(--ws-border, #e5e7eb)' }}>
                      {Object.entries(trial.hyperparams || {}).map(([k, v]) => `${k}=${v}`).join(', ') || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Feature importance ── */}
      {featureImportance.length > 0 && (
        <div style={card}>
          <div style={sectionTitle}>Feature Importance</div>
          {featureImportance
            .sort((a, b) => b.score - a.score)
            .slice(0, 15)
            .map((f, i) => (
              <div key={i} style={featureRow}>
                <span style={featureName}>{f.name}</span>
                <div style={featureBarBg}>
                  <div style={{ ...featureBarFill, width: `${(f.score / maxImportance) * 100}%` }} />
                </div>
                <span style={featureScore}>{(f.score * 100).toFixed(0)}%</span>
              </div>
            ))}
        </div>
      )}

      {/* ── Confusion matrix ── */}
      {metrics.confusion_matrix && metrics.confusion_matrix.length > 0 && (
        <div style={card}>
          <div style={sectionTitle}>Confusion Matrix</div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr>
                  <th style={{ padding: '6px 12px', color: 'var(--ws-text-quaternary, #d1d5db)', fontSize: 10, fontWeight: 600 }}>Actual \ Pred</th>
                  {metrics.confusion_matrix[0].map((_: any, j: number) => (
                    <th key={j} style={{ padding: '6px 12px', color: 'var(--ws-text-tertiary, #9ca3af)', fontSize: 11, fontWeight: 600, textAlign: 'center' }}>
                      {j}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {metrics.confusion_matrix.map((row: number[], i: number) => (
                  <tr key={i}>
                    <td style={{ padding: '6px 12px', color: 'var(--ws-text-tertiary, #9ca3af)', fontSize: 11, fontWeight: 600 }}>{i}</td>
                    {row.map((val: number, j: number) => (
                      <td key={j} style={{
                        padding: '8px 14px', textAlign: 'center', fontWeight: i === j ? 700 : 400,
                        color: i === j ? '#22c55e' : 'var(--ws-text, #1f2937)',
                        background: i === j ? 'rgba(34,197,94,0.06)' : 'transparent',
                        borderWidth: 1, borderStyle: 'solid', borderColor: 'var(--ws-border, #e5e7eb)',
                      }}>
                        {val}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Cluster sizes ── */}
      {metrics.cluster_sizes && metrics.cluster_sizes.length > 0 && (
        <div style={card}>
          <div style={sectionTitle}>Cluster Distribution</div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', height: 80 }}>
            {metrics.cluster_sizes.map((size: number, i: number) => {
              const maxSize = Math.max(...metrics.cluster_sizes);
              const pct = maxSize > 0 ? (size / maxSize) * 100 : 0;
              return (
                <div key={i} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, flex: 1 }}>
                  <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--ws-text, #1f2937)' }}>{size}</span>
                  <div style={{ width: '100%', height: `${pct}%`, minHeight: 4, borderRadius: 4, background: accent }} />
                  <span style={{ fontSize: 10, color: 'var(--ws-text-tertiary, #9ca3af)' }}>C{i}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Model info ── */}
      <div style={card}>
        <div style={sectionTitle}>Model Summary</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 24px', fontSize: 12.5 }}>
          {[
            ['Algorithm', metadata.base_model_name || metadata.base_model],
            ['Task', config.ml_task || '—'],
            ['Target', config.target_column || '—'],
            ['Dataset rows', metadata.data_sources?.[0]?.rows?.toLocaleString() || '—'],
          ].map(([l, v]) => (
            <div key={l} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottomWidth: 1, borderBottomStyle: 'solid', borderBottomColor: 'var(--ws-border, #e5e7eb)' }}>
              <span style={{ color: 'var(--ws-text-tertiary, #9ca3af)', fontWeight: 500 }}>{l}</span>
              <span style={{ color: 'var(--ws-text, #1f2937)', fontWeight: 500 }}>{v}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
