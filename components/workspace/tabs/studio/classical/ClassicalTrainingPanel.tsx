// components/workspace/tabs/studio/classical/ClassicalTrainingPanel.tsx
/**
 * Training panel for Classical ML runs.
 * Train button, status, logs, hyperparameters.
 */

'use client';

import React, { useState, useCallback, CSSProperties } from 'react';

interface ClassicalTrainingPanelProps {
  userId: string;
  trainingRunId: string;
  metadata: any;
  onStatusChange: () => void;
}

// ── Styles ──

const accent = '#8B5CF6';

const card: CSSProperties = {
  padding: '20px 24px', borderRadius: 8,
  background: 'var(--ws-bg-elevated, #f3f4f6)',
  borderWidth: 1, borderStyle: 'solid', borderColor: 'var(--ws-border, #e5e7eb)',
};

const sectionTitle: CSSProperties = {
  fontSize: 11, fontWeight: 700, textTransform: 'uppercase' as const,
  letterSpacing: '0.5px', color: 'var(--ws-text-tertiary, #9ca3af)',
  marginBottom: 12,
};

const row: CSSProperties = {
  display: 'flex', justifyContent: 'space-between', alignItems: 'center',
  padding: '8px 0',
  borderBottomWidth: 1, borderBottomStyle: 'solid', borderBottomColor: 'var(--ws-border, #e5e7eb)',
};

const label: CSSProperties = { fontSize: 12, fontWeight: 500, color: 'var(--ws-text-tertiary, #9ca3af)' };
const val: CSSProperties = { fontSize: 13, fontWeight: 500, color: 'var(--ws-text, #1f2937)' };

const btnTrain: CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10,
  padding: '14px 32px', borderRadius: 8, fontSize: 15, fontWeight: 700,
  fontFamily: 'inherit', cursor: 'pointer',
  color: '#fff', background: accent,
  borderWidth: 0, borderStyle: 'none', borderColor: 'transparent',
  transition: 'opacity 0.12s',
};

const logBox: CSSProperties = {
  padding: '14px 16px', borderRadius: 6, maxHeight: 280, overflowY: 'auto' as const,
  background: 'var(--ws-input-bg, #0d0f13)',
  borderWidth: 1, borderStyle: 'solid', borderColor: 'var(--ws-border, #e5e7eb)',
  fontFamily: "'SF Mono', 'Fira Code', monospace", fontSize: 11.5,
  lineHeight: '1.7', color: 'var(--ws-text-secondary, #6b7280)',
  whiteSpace: 'pre-wrap' as const,
};

const CSS = `
@keyframes ctp-spin { to { transform: rotate(360deg); } }
.ctp-spinner {
  width: 18px; height: 18px; border-radius: 50%;
  border: 2.5px solid rgba(255,255,255,0.25);
  border-top-color: #fff;
  animation: ctp-spin 0.6s linear infinite;
}
@keyframes ctp-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.4; }
}
`;

// ── Component ──

export default function ClassicalTrainingPanel({ userId, trainingRunId, metadata, onStatusChange }: ClassicalTrainingPanelProps) {
  const [isTraining, setIsTraining] = useState(false);
  const [logs, setLogs] = useState<string[]>([]);

  const config = metadata.config || {};
  const tj = metadata.training_job;
  const jobStatus = tj?.status || 'idle';
  const hasResults = metadata.metrics?.accuracy !== undefined || metadata.metrics?.loss !== undefined
    || metadata.metrics?.rmse !== undefined || metadata.metrics?.cluster_count !== undefined
    || metadata.metrics?.anomaly_count !== undefined || (metadata.metrics?.feature_importance || []).length > 0;

  const algoLabel: Record<string, string> = {
    xgboost: 'XGBoost', 'random-forest': 'Random Forest',
    lightgbm: 'LightGBM', linear: 'Linear / Logistic',
  };

  const handleTrain = useCallback(async () => {
    setIsTraining(true);
    setLogs([
      '[INFO] Starting training...',
      `[INFO] Algorithm: ${algoLabel[metadata.base_model] || metadata.base_model}`,
      `[INFO] Task: ${config.ml_task || 'classification'}`,
      `[INFO] Target: ${config.target_column || '(auto)'}`,
    ]);

    try {
      const res = await fetch('/api/studio/train-classical', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, trainingRunId }),
      });

      const data = await res.json();

      if (!res.ok) {
        setLogs(prev => [...prev, `[ERROR] ${data.error || 'Training failed'}`]);
      } else {
        const m = data.metrics || {};
        const lb = data.leaderboard || [];
        const logLines: string[] = [];

        // AutoML leaderboard summary
        if (data.totalTrials) {
          logLines.push(`[INFO] AutoML: ${data.totalTrials} trials evaluated`);
        }
        if (lb.length > 0) {
          logLines.push('[INFO] ── Leaderboard ──');
          lb.slice(0, 5).forEach((t: any, i: number) => {
            const score = t.score >= 0 ? t.score.toFixed(4) : `RMSE ${Math.abs(t.score).toFixed(4)}`;
            logLines.push(`[INFO]  ${i + 1}. ${t.algorithm} — ${score} (±${(t.scoreStd || 0).toFixed(4)})`);
          });
          if (lb.length > 5) logLines.push(`[INFO]  ... and ${lb.length - 5} more`);
        }
        if (data.bestAlgorithm) {
          logLines.push(`[INFO] Best: ${data.bestAlgorithm}`);
        }

        logLines.push(`[INFO] ── Results ──`);
        logLines.push(`[INFO] ${data.rowsProcessed || 0} rows · ${m.training_time_ms || 0}ms`);
        if (m.accuracy !== undefined) logLines.push(`[INFO] Accuracy: ${(m.accuracy * 100).toFixed(1)}%`);
        if (m.f1 !== undefined) logLines.push(`[INFO] F1: ${m.f1.toFixed(3)}`);
        if (m.rmse !== undefined) logLines.push(`[INFO] RMSE: ${m.rmse.toFixed(4)}`);
        if (m.r2 !== undefined) logLines.push(`[INFO] R²: ${m.r2.toFixed(4)}`);
        if (m.cluster_count !== undefined) logLines.push(`[INFO] Clusters: ${m.cluster_count}`);
        if (m.feature_importance?.length > 0) {
          logLines.push(`[INFO] Top features: ${m.feature_importance.slice(0, 3).map((f: any) => f.name).join(', ')}`);
        }
        logLines.push('[INFO] Model serialized and ready for predictions');
        setLogs(prev => [...prev, ...logLines]);
        onStatusChange();
      }
    } catch (err: any) {
      setLogs(prev => [...prev, `[ERROR] ${err.message || 'Network error'}`]);
    } finally {
      setIsTraining(false);
    }
  }, [userId, trainingRunId, metadata.base_model, config, algoLabel, onStatusChange]);

  const canTrain = !isTraining && jobStatus !== 'running' && !hasResults;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20, padding: '20px 24px' }}>
      <style>{CSS}</style>

      {/* ── Train action ── */}
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16, padding: '24px 0' }}>
        {canTrain ? (
          <>
            <button style={btnTrain} onClick={handleTrain}>
              <svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor" stroke="none"><path d="M4 2l10 6-10 6V2z" /></svg>
              Train Model
            </button>
            <span style={{ fontSize: 12, color: 'var(--ws-text-quaternary, #d1d5db)' }}>
              This will train a {algoLabel[metadata.base_model] || metadata.base_model} model on your data
            </span>
          </>
        ) : jobStatus === 'running' || isTraining ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 16 }}>
            <div className="ctp-spinner" />
            <div>
              <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ws-text, #1f2937)' }}>Training in progress…</div>
              <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary, #9ca3af)', marginTop: 2 }}>
                {metadata.base_model_name || metadata.base_model}
              </div>
            </div>
          </div>
        ) : hasResults ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 16, color: '#22c55e' }}>
            <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 8l3 3 5-6" /></svg>
            <span style={{ fontSize: 14, fontWeight: 600 }}>Training complete</span>
          </div>
        ) : null}
      </div>

      {/* ── Hyperparameters ── */}
      <div style={card}>
        <div style={sectionTitle}>Hyperparameters</div>
        {[
          ['Algorithm', algoLabel[metadata.base_model] || metadata.base_model],
          ['Max iterations', String(config.epochs || 100)],
          ['Learning rate', config.learning_rate || '0.1'],
          ['Batch size', String(config.batch_size || 32)],
          ['Train/test split', '80% / 20%'],
        ].map(([l, v], i) => (
          <div key={i} style={row}>
            <span style={label}>{l}</span>
            <span style={val}>{v}</span>
          </div>
        ))}
      </div>

      {/* ── Logs ── */}
      {logs.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={sectionTitle}>Training Log</div>
          <div style={logBox}>
            {logs.map((line, i) => (
              <div key={i} style={{
                color: line.includes('[ERROR]') ? '#ef4444'
                  : line.includes('[WARN]') ? '#f59e0b'
                  : 'var(--ws-text-secondary, #6b7280)',
              }}>
                {line}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
