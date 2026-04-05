// components/workspace/tabs/studio/classical/DeployTab.tsx
/**
 * Deploy tab for Classical ML runs.
 * Live prediction form, API endpoint, model export.
 */

'use client';

import React, { useState, useCallback, CSSProperties } from 'react';

interface DeployTabProps {
  userId: string;
  trainingRunId: string;
  runName: string;
  metadata: any;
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
  marginBottom: 14,
};

const codeBlock: CSSProperties = {
  padding: '14px 16px', borderRadius: 6, overflowX: 'auto' as const,
  background: 'var(--ws-input-bg, #0d0f13)',
  borderWidth: 1, borderStyle: 'solid', borderColor: 'var(--ws-border, #e5e7eb)',
  fontFamily: "'SF Mono', 'Fira Code', monospace", fontSize: 12,
  lineHeight: '1.65', color: 'var(--ws-text, #1f2937)',
  whiteSpace: 'pre' as const,
};

const inputStyle: CSSProperties = {
  padding: '8px 12px', fontSize: 13, fontFamily: 'inherit',
  color: 'var(--ws-text, #1f2937)',
  background: 'var(--ws-input-bg, #f9fafb)',
  borderWidth: 1, borderStyle: 'solid', borderColor: 'var(--ws-border, #e5e7eb)',
  borderRadius: 6, outline: 'none', width: '100%', boxSizing: 'border-box' as const,
};

const labelStyle: CSSProperties = {
  fontSize: 11.5, fontWeight: 500, color: 'var(--ws-text-tertiary, #9ca3af)',
  marginBottom: 4,
};

const btnPrimary: CSSProperties = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8,
  padding: '10px 24px', borderRadius: 6, fontSize: 13, fontWeight: 600,
  fontFamily: 'inherit', cursor: 'pointer',
  color: '#fff', background: accent,
  borderWidth: 0, borderStyle: 'none', borderColor: 'transparent',
  transition: 'opacity 0.12s',
};

const btnOutline: CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 8,
  padding: '10px 20px', borderRadius: 6, fontSize: 13, fontWeight: 500,
  fontFamily: 'inherit', cursor: 'pointer',
  color: 'var(--ws-text-secondary, #6b7280)', background: 'none',
  borderWidth: 1, borderStyle: 'solid', borderColor: 'var(--ws-border, #e5e7eb)',
  transition: 'all 0.12s',
};

const resultBox: CSSProperties = {
  padding: '16px 20px', borderRadius: 8, marginTop: 12,
  background: 'rgba(34,197,94,0.06)',
  borderWidth: 1, borderStyle: 'solid', borderColor: 'rgba(34,197,94,0.2)',
};

const emptyState: CSSProperties = {
  display: 'flex', flexDirection: 'column', alignItems: 'center',
  gap: 12, padding: '60px 20px', textAlign: 'center' as const,
};

const CSS = `
@keyframes dpl-spin { to { transform: rotate(360deg); } }
.dpl-spinner { width: 14px; height: 14px; border-radius: 50%; border: 2px solid var(--ws-border, #e5e7eb); border-top-color: ${accent}; animation: dpl-spin 0.6s linear infinite; display: inline-block; }
.dpl-select { padding: 8px 12px; font-size: 13px; font-family: inherit; color: var(--ws-text, #1f2937); background: var(--ws-input-bg, #f9fafb); border: 1px solid var(--ws-border, #e5e7eb); border-radius: 6px; outline: none; cursor: pointer; width: 100%; box-sizing: border-box; }
.dpl-select option { background: var(--ws-bg-elevated, #f3f4f6); color: var(--ws-text, #1f2937); }
`;

// ── Component ──

export default function DeployTab({ userId, trainingRunId, runName, metadata }: DeployTabProps) {
  const metrics = metadata.metrics || {};
  const config = metadata.config || {};
  const featureImportance: Array<{ name: string; score: number }> = metrics.feature_importance || [];
  const hasModel = metrics.accuracy !== undefined || metrics.loss !== undefined
    || metrics.rmse !== undefined || metrics.cluster_count !== undefined
    || metrics.anomaly_count !== undefined || featureImportance.length > 0;

  const task = config.ml_task || 'classification';
  const targetCol = config.target_column || '';

  // Feature columns = all columns from feature_importance names
  const featureCols = featureImportance.map(f => f.name);

  // ── Prediction form state ──
  const [formValues, setFormValues] = useState<Record<string, string>>({});
  const [prediction, setPrediction] = useState<any>(null);
  const [isPredicting, setIsPredicting] = useState(false);
  const [predError, setPredError] = useState<string | null>(null);

  // ── Copy state ──
  const [copied, setCopied] = useState(false);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  const curlSnippet = `curl -X POST \\
  ${origin}/api/studio/predict \\
  -H "Content-Type: application/json" \\
  -d '{
    "userId": "${userId}",
    "trainingRunId": "${trainingRunId}",
    "data": {
${featureCols.slice(0, 4).map(c => `      "${c}": <value>`).join(',\n')}${featureCols.length > 4 ? ',\n      ...' : ''}
    }
  }'`;

  const copySnippet = () => {
    navigator.clipboard.writeText(curlSnippet);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handlePredict = useCallback(async () => {
    setIsPredicting(true);
    setPredError(null);
    setPrediction(null);
    try {
      const res = await fetch('/api/studio/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, trainingRunId, data: formValues }),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'Prediction failed');
      setPrediction(result);
    } catch (err: any) {
      setPredError(err.message);
    } finally {
      setIsPredicting(false);
    }
  }, [userId, trainingRunId, formValues]);

  const handleExport = useCallback(async (format: string) => {
    try {
      const res = await fetch(`/api/studio/export-ml?trainingRunId=${trainingRunId}&userId=${userId}&format=${format}`);
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        alert(err.error || 'Export failed');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${runName.replace(/\s+/g, '_')}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      alert(err.message || 'Export failed');
    }
  }, [trainingRunId, userId, runName]);

  if (!hasModel) {
    return (
      <div style={emptyState}>
        <style>{CSS}</style>
        <svg width="48" height="48" viewBox="0 0 48 48" fill="none" stroke="var(--ws-text-quaternary, #d1d5db)" strokeWidth="1.5">
          <path d="M8 32v6a2 2 0 002 2h28a2 2 0 002-2v-6M24 8v22M16 14l8-6 8 6" />
        </svg>
        <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--ws-text-secondary, #6b7280)' }}>No model to deploy</div>
        <div style={{ fontSize: 13, color: 'var(--ws-text-tertiary, #9ca3af)', maxWidth: 320 }}>
          Train your model first to use predictions and exports.
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20, padding: '20px 24px' }}>
      <style>{CSS}</style>

      {/* ── Live prediction ── */}
      {task !== 'clustering' && task !== 'anomaly-detection' && featureCols.length > 0 && (
        <div style={card}>
          <div style={sectionTitle}>Predict</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 12 }}>
            {featureCols.map(col => (
              <div key={col} style={{ display: 'flex', flexDirection: 'column' }}>
                <span style={labelStyle}>{col}</span>
                <input
                  style={inputStyle}
                  placeholder={col}
                  value={formValues[col] || ''}
                  onChange={e => setFormValues(prev => ({ ...prev, [col]: e.target.value }))}
                />
              </div>
            ))}
          </div>
          <div style={{ marginTop: 14, display: 'flex', alignItems: 'center', gap: 12 }}>
            <button
              style={{ ...btnPrimary, opacity: isPredicting ? 0.6 : 1 }}
              onClick={handlePredict}
              disabled={isPredicting}
            >
              {isPredicting ? <><span className="dpl-spinner" /> Predicting…</> : (
                <>
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 13V3l10 5-10 5z" /></svg>
                  Run Prediction
                </>
              )}
            </button>
            {targetCol && (
              <span style={{ fontSize: 12, color: 'var(--ws-text-tertiary, #9ca3af)' }}>
                Predicts: <strong>{targetCol}</strong>
              </span>
            )}
          </div>

          {predError && (
            <div style={{ ...resultBox, background: 'rgba(239,68,68,0.06)', borderColor: 'rgba(239,68,68,0.2)', marginTop: 12 }}>
              <span style={{ fontSize: 13, color: '#ef4444' }}>{predError}</span>
            </div>
          )}

          {prediction && (
            <div style={resultBox}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
                <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--ws-text-tertiary, #9ca3af)', textTransform: 'uppercase', letterSpacing: '0.4px' }}>Prediction</span>
                <span style={{ fontSize: 22, fontWeight: 800, color: '#22c55e' }}>
                  {prediction.prediction !== undefined ? String(prediction.prediction) : JSON.stringify(prediction.result)}
                </span>
                {prediction.label && (
                  <span style={{ fontSize: 14, fontWeight: 500, color: 'var(--ws-text, #1f2937)' }}>({prediction.label})</span>
                )}
              </div>
              {prediction.confidence !== undefined && (
                <span style={{ fontSize: 12, color: 'var(--ws-text-tertiary, #9ca3af)', marginTop: 4, display: 'block' }}>
                  Confidence: {(prediction.confidence * 100).toFixed(1)}%
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── API Endpoint ── */}
      <div style={card}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
          <div style={{ ...sectionTitle, marginBottom: 0 }}>Prediction API</div>
          <button style={{ ...btnOutline, padding: '5px 12px', fontSize: 11 }} onClick={copySnippet}>
            {copied ? '✓ Copied' : 'Copy'}
          </button>
        </div>
        <div style={codeBlock}>{curlSnippet}</div>
        {targetCol && (
          <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary, #9ca3af)', marginTop: 10 }}>
            Returns the predicted <strong>{targetCol}</strong> value.
          </div>
        )}
      </div>

      {/* ── Export ── */}
      <div style={card}>
        <div style={sectionTitle}>Export Model</div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' as const }}>
          <button style={btnPrimary} onClick={() => handleExport('json')}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 11v2a1 1 0 001 1h10a1 1 0 001-1v-2M8 2v9M5 8l3 3 3-3" /></svg>
            Download JSON
          </button>
          <button style={btnOutline} onClick={() => handleExport('csv')}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 11v2a1 1 0 001 1h10a1 1 0 001-1v-2M8 2v9M5 8l3 3 3-3" /></svg>
            Download CSV (metrics)
          </button>
        </div>
        <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary, #9ca3af)', marginTop: 10, lineHeight: '1.5' }}>
          <strong>JSON</strong> — Full model config, metrics, and feature importance.
          <strong style={{ marginLeft: 12 }}>CSV</strong> — Metrics summary for reporting.
        </div>
      </div>

      {/* ── Model info ── */}
      <div style={card}>
        <div style={sectionTitle}>Model Info</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px 24px', fontSize: 12.5 }}>
          {[
            ['Run ID', trainingRunId.slice(0, 8) + '…'],
            ['Name', runName],
            ['Algorithm', metadata.base_model_name || metadata.base_model],
            ['Task', task],
            ...(targetCol ? [['Target', targetCol]] : []),
            ['Status', metadata.status || '—'],
          ].map(([l, v]) => (
            <div key={l} style={{
              display: 'flex', justifyContent: 'space-between', padding: '6px 0',
              borderBottomWidth: 1, borderBottomStyle: 'solid', borderBottomColor: 'var(--ws-border, #e5e7eb)',
            }}>
              <span style={{ color: 'var(--ws-text-tertiary, #9ca3af)', fontWeight: 500 }}>{l}</span>
              <span style={{ color: 'var(--ws-text, #1f2937)', fontWeight: 500 }}>{v}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
