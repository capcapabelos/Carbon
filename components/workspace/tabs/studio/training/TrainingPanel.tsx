// components/workspace/tabs/studio/training/TrainingPanel.tsx
/**
 * Training Panel — Fine-tuning Command Center
 *
 * 3-phase UI that renders based on the training run status:
 *
 *   Phase A (status = 'ready', no training_job)
 *     → Pre-training config: hyperparams, API key, cost estimate, start button
 *
 *   Phase B (status = 'training', training_job.status = running/queued)
 *     → Live monitor: progress bar, metric cards, loss chart, event log, cancel
 *
 *   Phase C (training_job.status = succeeded/failed)
 *     → Results: model ID, final metrics, loss curve, checkpoints, actions
 *
 * The training happens server-side via providers (OpenAI, Vertex, Together).
 * A background worker polls every 30s and updates metadata.
 * This component polls GET /api/studio/train for cached status (no API key needed after start).
 *
 * Props:
 *   userId, trainingRunId — identify the run
 *   metadata — the training run's full metadata (from project_files)
 *   onStatusChange — called when training completes (to refresh parent)
 *   onNavigate — navigate to other tabs (e.g. playground)
 */

'use client';

import React, { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import { toast } from 'sonner';
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts';
import { estimateCost } from '@/lib/training/providers';
import type { ProviderName } from '@/lib/training/providers';
import styles from './TrainingPanel.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface TrainingJob {
  externalJobId: string;
  provider: ProviderName;
  status: string;
  startedAt: string;
  completedAt: string | null;
  trainingFileId: string;
  config: {
    baseModel: string;
    method: string;
    epochs: number;
    learningRateMultiplier?: number;
    batchSize?: number | 'auto';
  };
  costEstimate: number;
  pairCount: number;
  estimatedTokens: number;
  fineTunedModelId: string | null;
  metrics: {
    trainingLoss?: number;
    validationLoss?: number;
    stepNumber?: number;
    totalSteps?: number;
  } | null;
  error: string | null;
}

interface TrainingRunMetadata {
   base_model: string;
  base_model_name?: string;
  provider: string;
  model_type: string;
  status: string;
  progress: number;
  config: { epochs: number; learning_rate: string; batch_size: number };
  metrics: {
    total_pairs?: number;
    total_tokens?: number;
    avg_quality?: number;
    fine_tuned_model_id?: string;
    training_loss?: number;
    validation_loss?: number;
  };
  training_job?: TrainingJob;
  started_at: string | null;
  completed_at: string | null;
}

interface Props {
  userId: string;
  trainingRunId: string;
  metadata: TrainingRunMetadata;
  onStatusChange: () => void;
  onNavigate: (tab: string) => void;
}

interface LossDataPoint {
  step: number;
  epoch?: number;
  trainingLoss?: number;
  validationLoss?: number;
  timestamp?: string;
}

interface EventLogItem {
  time: string;
  text: string;
  type: 'active' | 'done' | 'error' | 'pending';
}

// ============================================================================
// HELPERS
// ============================================================================

function resolveProviderName(p: string): ProviderName {
  const map: Record<string, ProviderName> = {
    openai: 'openai', google: 'google', together: 'together',
    meta: 'together', mistral: 'together', local: 'together',
  };
  return map[p?.toLowerCase()] || 'openai';
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
}

function formatDuration(ms: number): string {
  if (ms < 60000) return `${Math.round(ms / 1000)}s`;
  const mins = Math.floor(ms / 60000);
  const secs = Math.round((ms % 60000) / 1000);
  return `${mins}m ${secs}s`;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function TrainingPanel({ userId, trainingRunId, metadata, onStatusChange, onNavigate }: Props) {
  const meta = metadata;
  const trainingJob = meta.training_job;
  const providerName = resolveProviderName(meta.provider);

  // Determine current phase
  const phase = useMemo((): 'config' | 'training' | 'completed' | 'failed' => {
    if (!trainingJob?.externalJobId) return 'config';
    const st = trainingJob.status;
    if (st === 'succeeded') return 'completed';
    if (st === 'failed' || st === 'cancelled') return 'failed';
    return 'training';
  }, [trainingJob]);

  // ── Config state (Phase A) ──
  const [apiKey, setApiKey] = useState('');
  const [epochs, setEpochs] = useState(meta.config?.epochs || 3);
  const [learningRate, setLearningRate] = useState<'auto' | string>('auto');
  const [batchSize, setBatchSize] = useState<'auto' | string>('auto');
  const [validationSplit, setValidationSplit] = useState(0.1);
  const [isStarting, setIsStarting] = useState(false);

  // ── Monitor state (Phase B) ──
  const [liveStatus, setLiveStatus] = useState<any>(null);
  const [lossHistory, setLossHistory] = useState<LossDataPoint[]>([]);
  const [eventLog, setEventLog] = useState<EventLogItem[]>([]);
  const pollRef = useRef<NodeJS.Timeout | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);

  // ── Cost estimation ──
  const totalTokens = meta.metrics?.total_tokens || 0;
  const totalPairs = meta.metrics?.total_pairs || 0;
  const costEstimate = useMemo(() => {
    if (!totalTokens) return null;
    return estimateCost(providerName, meta.base_model || '', totalTokens, epochs);
  }, [providerName, meta.base_model, totalTokens, epochs]);

  // ── Polling (Phase B) ──
  useEffect(() => {
    if (phase !== 'training') return;

    const poll = async () => {
      try {
        const res = await fetch(
          `/api/studio/train?userId=${userId}&trainingRunId=${trainingRunId}`
        );
        if (!res.ok) return;
        const data = await res.json();
        setLiveStatus(data);

        // Append to loss history if we have new metrics
        if (data.metrics?.trainingLoss !== undefined) {
          setLossHistory(prev => {
            const step = data.metrics.stepNumber || prev.length;
            // Don't duplicate
            if (prev.some(p => p.step === step)) return prev;
            return [...prev, {
              step,
              trainingLoss: data.metrics.trainingLoss,
              validationLoss: data.metrics.validationLoss,
              timestamp: new Date().toISOString(),
            }];
          });
        }

        // Build event log from status changes
        if (data.status === 'succeeded' || data.status === 'failed') {
          onStatusChange();
        }
      } catch { /* silently retry */ }
    };

    poll(); // immediate first poll
    pollRef.current = setInterval(poll, 10_000); // every 10s for responsive UI

    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [phase, userId, trainingRunId, onStatusChange]);

  // Initialize event log
  useEffect(() => {
    if (!trainingJob) return;
    const events: EventLogItem[] = [];
    if (trainingJob.startedAt) {
      events.push({ time: formatTime(trainingJob.startedAt), text: `Training started on ${trainingJob.provider}`, type: 'done' });
      events.push({ time: formatTime(trainingJob.startedAt), text: `${trainingJob.pairCount} pairs uploaded (${(trainingJob.estimatedTokens / 1000).toFixed(1)}K tokens)`, type: 'done' });
    }
    if (liveStatus?.epochs?.completed && liveStatus.epochs.completed > 0) {
      for (let i = 1; i <= liveStatus.epochs.completed; i++) {
        events.push({ time: '', text: `Epoch ${i}/${liveStatus.epochs.total} completed`, type: 'done' });
      }
    }
    if (liveStatus?.status === 'running') {
      events.push({
        time: '',
        text: `Step ${liveStatus.metrics?.stepNumber || '?'}/${liveStatus.metrics?.totalSteps || '?'} — loss: ${liveStatus.metrics?.trainingLoss?.toFixed(4) || '...'}`,
        type: 'active',
      });
    }
    if (liveStatus?.status === 'succeeded') {
      events.push({ time: liveStatus.completedAt ? formatTime(liveStatus.completedAt) : '', text: 'Training completed successfully', type: 'done' });
    }
    if (liveStatus?.status === 'failed') {
      events.push({ time: '', text: `Training failed: ${liveStatus.error || 'Unknown error'}`, type: 'error' });
    }
    setEventLog(events);
  }, [trainingJob, liveStatus]);

  // ── Start Training (Phase A → B) ──
  const handleStart = useCallback(async () => {
    if (!apiKey.trim()) {
      toast.error('Please enter your provider API key');
      return;
    }
    setIsStarting(true);
    try {
      const res = await fetch('/api/studio/train', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          trainingRunId,
          apiKey: apiKey.trim(),
          config: {
            epochs,
            learningRateMultiplier: learningRate === 'auto' ? undefined : parseFloat(learningRate),
            batchSize: batchSize === 'auto' ? 'auto' : parseInt(batchSize),
            validationSplit,
          },
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to start training');
      }

      const data = await res.json();
      toast.success(`Training started on ${data.provider} — est. $${data.estimatedCost?.estimatedCostUsd || '?'}`);
      setApiKey(''); // clear key from memory
      onStatusChange();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setIsStarting(false);
    }
  }, [userId, trainingRunId, apiKey, epochs, learningRate, batchSize, validationSplit, onStatusChange]);

  // ── Cancel Training ──
  const handleCancel = useCallback(async () => {
    if (!trainingJob?.externalJobId) return;
    setIsCancelling(true);
    try {
      const res = await fetch(
        `/api/studio/train?userId=${userId}&trainingRunId=${trainingRunId}&apiKey=${encodeURIComponent(apiKey || '')}`,
        { method: 'DELETE' },
      );
      if (res.ok) {
        toast.success('Training cancelled');
        onStatusChange();
      }
    } catch {
      toast.error('Failed to cancel');
    } finally {
      setIsCancelling(false);
    }
  }, [userId, trainingRunId, trainingJob, apiKey, onStatusChange]);

  // ── Copy model ID ──
  const copyModelId = useCallback(() => {
    const id = trainingJob?.fineTunedModelId || liveStatus?.fineTunedModelId;
    if (id) {
      navigator.clipboard.writeText(id);
      toast.success('Model ID copied');
    }
  }, [trainingJob, liveStatus]);

  // Current status values (from live poll or cached metadata)
  const currentStatus = liveStatus?.status || trainingJob?.status || 'not_started';
  const currentProgress = liveStatus?.progress || meta.progress || 0;
  const currentMetrics = liveStatus?.metrics || trainingJob?.metrics;
  const fineTunedModelId = liveStatus?.fineTunedModelId || trainingJob?.fineTunedModelId || meta.metrics?.fine_tuned_model_id;

  // ══════════════════════════════════════════════════════════════
  // PHASE A: PRE-TRAINING CONFIG
  // ══════════════════════════════════════════════════════════════

  if (phase === 'config') {
    // Check if there are pairs to train on
    if (!totalPairs || totalPairs === 0) {
      return (
        <div className={styles.container}>
          <div className={styles.notStarted}>
            <svg className={styles.notStartedIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.5">
              <rect x="6" y="10" width="36" height="28" rx="3" />
              <path d="M6 18h36M18 18v20" />
            </svg>
            <h3 className={styles.notStartedTitle}>No training data yet</h3>
            <p className={styles.notStartedDesc}>
              Generate and curate training pairs before starting fine-tuning.
              Go to the Training Data tab to review your pairs.
            </p>
            <button className={styles.btnPrimary} onClick={() => onNavigate('training-data')}>
              Go to Training Data
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className={styles.container}>
        {/* Header */}
        <div className={styles.phaseHeader}>
          <div className={`${styles.phaseIcon} ${styles.phaseIconConfig}`}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
              <circle cx="12" cy="12" r="3" />
              <path d="M12 1v4M12 19v4M4.22 4.22l2.83 2.83M16.95 16.95l2.83 2.83M1 12h4M19 12h4M4.22 19.78l2.83-2.83M16.95 7.05l2.83-2.83" />
            </svg>
          </div>
          <div className={styles.phaseTitleGroup}>
            <h2 className={styles.phaseTitle}>Configure Fine-tuning</h2>
            <span className={styles.phaseSubtitle}>Set hyperparameters, provide your API key, and start training</span>
          </div>
          <span className={styles.providerBadge}>
            {meta.provider === 'openai' ? 'OpenAI' : meta.provider === 'google' ? 'Google Vertex' : meta.provider === 'together' ? 'Together AI' : meta.provider}
            {' · '}
            {meta.base_model}
          </span>
        </div>

        {/* Data summary */}
        <div className={styles.dataSummary}>
          <div className={styles.dataSummaryItem}>
            <span className={styles.dataSummaryValue}>{totalPairs.toLocaleString()}</span> active pairs
          </div>
          <div className={styles.dataSummaryItem}>
            <span className={styles.dataSummaryValue}>{(totalTokens / 1000).toFixed(1)}K</span> tokens
          </div>
          {meta.metrics?.avg_quality !== undefined && (
            <div className={styles.dataSummaryItem}>
              <span className={styles.dataSummaryValue}>{Math.round(meta.metrics.avg_quality * 100)}%</span> avg quality
            </div>
          )}
        </div>

        <div className={styles.configGrid}>
          {/* Left: Hyperparameters */}
          <div className={styles.configSection}>
            <h4 className={styles.configSectionTitle}>Hyperparameters</h4>

            <div className={styles.field}>
              <div className={styles.fieldRow}>
                <span className={styles.fieldLabel}>Epochs</span>
                <div className={styles.sliderWrap}>
                  <input
                    type="range"
                    className={styles.slider}
                    min={1} max={10} step={1}
                    value={epochs}
                    onChange={e => setEpochs(parseInt(e.target.value))}
                  />
                  <span className={styles.sliderValue}>{epochs}</span>
                </div>
              </div>
              <span className={styles.fieldHint}>Number of complete passes over the training data</span>
            </div>

            <div className={styles.field}>
              <div className={styles.fieldRow}>
                <span className={styles.fieldLabel}>Learning rate</span>
                <select
                  className={styles.fieldSelect}
                  value={learningRate}
                  onChange={e => setLearningRate(e.target.value)}
                >
                  <option value="auto">Auto (recommended)</option>
                  <option value="0.5">0.5× (conservative)</option>
                  <option value="1">1× (default)</option>
                  <option value="1.5">1.5× (aggressive)</option>
                  <option value="2">2× (very aggressive)</option>
                </select>
              </div>
              <span className={styles.fieldHint}>Multiplier applied to the provider's recommended learning rate</span>
            </div>

            <div className={styles.field}>
              <div className={styles.fieldRow}>
                <span className={styles.fieldLabel}>Batch size</span>
                <select
                  className={styles.fieldSelect}
                  value={batchSize}
                  onChange={e => setBatchSize(e.target.value)}
                >
                  <option value="auto">Auto (recommended)</option>
                  <option value="1">1</option>
                  <option value="2">2</option>
                  <option value="4">4</option>
                  <option value="8">8</option>
                  <option value="16">16</option>
                  <option value="32">32</option>
                </select>
              </div>
            </div>

            <div className={styles.field}>
              <div className={styles.fieldRow}>
                <span className={styles.fieldLabel}>Validation split</span>
                <div className={styles.sliderWrap}>
                  <input
                    type="range"
                    className={styles.slider}
                    min={0} max={0.3} step={0.05}
                    value={validationSplit}
                    onChange={e => setValidationSplit(parseFloat(e.target.value))}
                  />
                  <span className={styles.sliderValue}>{(validationSplit * 100).toFixed(0)}%</span>
                </div>
              </div>
              <span className={styles.fieldHint}>
                {validationSplit > 0
                  ? `${Math.floor(totalPairs * (1 - validationSplit))} training + ${Math.ceil(totalPairs * validationSplit)} validation pairs`
                  : 'No validation set (not recommended)'}
              </span>
            </div>
          </div>

          {/* Right: API Key + Cost */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            <div className={styles.configSection}>
              <h4 className={styles.configSectionTitle}>Provider API Key</h4>
              <div className={styles.field}>
                <div className={styles.apiKeyWrap}>
                  <input
                    type="password"
                    className={styles.apiKeyInput}
                    placeholder={meta.provider === 'openai' ? 'sk-...' : meta.provider === 'google' ? 'Access token or service account JSON' : 'API key'}
                    value={apiKey}
                    onChange={e => setApiKey(e.target.value)}
                  />
                  <span className={styles.apiKeyLock}>
                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                      <rect x="3" y="7" width="10" height="7" rx="1.5" />
                      <path d="M5 7V5a3 3 0 016 0v2" />
                    </svg>
                  </span>
                </div>
                <span className={styles.fieldHint}>
                  Your key is used once to start training and is never stored. The background worker uses an encrypted, temporary cache that auto-deletes after 24h.
                </span>
              </div>
            </div>

            {costEstimate && (
              <div className={styles.costBox}>
                <span className={styles.costTitle}>Cost Estimate</span>
                <div className={styles.costRow}>
                  <span className={styles.costLabel}>Training tokens</span>
                  <span className={styles.costValue}>{(costEstimate.trainingTokens / 1000).toFixed(1)}K</span>
                </div>
                <div className={styles.costRow}>
                  <span className={styles.costLabel}>Price per M tokens</span>
                  <span className={styles.costValue}>${costEstimate.pricePerMillionTokens}</span>
                </div>
                <div className={styles.costRow}>
                  <span className={styles.costLabel}>Epochs</span>
                  <span className={styles.costValue}>{epochs}×</span>
                </div>
                <div className={styles.costTotal}>
                  <span className={styles.costTotalLabel}>Estimated total</span>
                  <span className={styles.costTotalValue}>${costEstimate.estimatedCostUsd.toFixed(2)}</span>
                </div>
                <span className={styles.costPerPair}>
                  ${(costEstimate.estimatedCostUsd / Math.max(totalPairs, 1)).toFixed(4)} per pair
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className={styles.configFooter}>
          <div className={styles.configFooterSpacer} />
          <button
            className={styles.btnStart}
            onClick={handleStart}
            disabled={isStarting || !apiKey.trim() || totalPairs === 0}
          >
            {isStarting ? (
              <><div className={`${styles.spinner} ${styles.spinnerSmall}`} /> Starting…</>
            ) : (
              <>
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M4 2l10 6-10 6V2z" fill="currentColor" stroke="none" />
                </svg>
                Start Training
                {costEstimate && (
                  <span className={styles.btnStartCost}>~${costEstimate.estimatedCostUsd.toFixed(2)}</span>
                )}
              </>
            )}
          </button>
        </div>
      </div>
    );
  }

  // ══════════════════════════════════════════════════════════════
  // PHASE B: LIVE TRAINING MONITOR
  // ══════════════════════════════════════════════════════════════

  if (phase === 'training') {
    // Derive more descriptive status
    const statusLabel =
      currentStatus === 'queued' ? 'Queued — waiting for compute…' :
      currentStatus === 'validating' ? 'Validating — provider is finalizing your model…' :
      currentStatus === 'running' && currentProgress >= 95 ? 'Finalizing — almost done…' :
      currentStatus === 'running' ? 'Training…' : currentStatus;

    return (
      <div className={styles.container}>
        {/* Header */}
        <div className={styles.phaseHeader}>
          <div className={`${styles.phaseIcon} ${styles.phaseIconTraining}`}>
            <div className={styles.pulsingDot} />
          </div>
          <div className={styles.phaseTitleGroup}>
            <h2 className={styles.phaseTitle}>Training in Progress</h2>
            <span className={styles.phaseSubtitle}>
              {meta.base_model_name || meta.base_model} on {trainingJob?.provider || 'provider'} — {trainingJob?.pairCount || 0} pairs
            </span>
          </div>
          <span className={styles.providerBadge}>
            {trainingJob?.provider} · {statusLabel}
          </span>
        </div>

        {/* Safe to leave notice */}
        <div className={styles.safeToLeave}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
            <circle cx="8" cy="8" r="6" /><path d="M8 5v3.5M8 10.5v.5" />
          </svg>
          <span>Training runs on {trainingJob?.provider === 'openai' ? 'OpenAI' : trainingJob?.provider === 'google' ? 'Google' : 'Together AI'} servers. You can safely leave this page — your model will keep training and we'll track the progress in the background.</span>
        </div>

        {/* Progress */}
        <div className={styles.progressSection}>
          <div className={styles.progressHeader}>
            <span className={styles.progressLabel}>
              {currentProgress >= 95 && currentStatus !== 'succeeded'
                ? 'Finalizing model…'
                : liveStatus?.epochs
                  ? `Epoch ${liveStatus.epochs.completed}/${liveStatus.epochs.total}`
                  : currentStatus === 'queued' ? 'Waiting for compute…'
                  : currentStatus === 'validating' ? 'Provider is validating…'
                  : 'Training…'}
            </span>
            <span className={styles.progressPercent}>{Math.round(currentProgress)}%</span>
          </div>
          <div className={styles.progressBar}>
            <div
              className={`${styles.progressFill} ${currentProgress >= 95 && currentStatus !== 'succeeded' ? styles.progressFillPulsing : ''}`}
              style={{ width: `${currentProgress}%` }}
            />
          </div>
          <div className={styles.progressMeta}>
            <span>
              {liveStatus?.metrics?.stepNumber && liveStatus?.metrics?.totalSteps
                ? `Step ${liveStatus.metrics.stepNumber}/${liveStatus.metrics.totalSteps}`
                : liveStatus?.trainedTokens ? `${(liveStatus.trainedTokens / 1000).toFixed(1)}K tokens trained` : ''}
            </span>
            <span>
              {currentProgress >= 95 && currentStatus !== 'succeeded'
                ? 'This may take a few minutes…'
                : liveStatus?.estimatedFinish ? `Est. finish: ${formatTime(liveStatus.estimatedFinish)}` : ''}
            </span>
          </div>
        </div>

        {/* Metric cards */}
        <div className={styles.metricsGrid}>
          <div className={styles.metricCard}>
            <span className={`${styles.metricValue} ${currentMetrics?.trainingLoss !== undefined ? styles.metricValueDown : ''}`}>
              {currentMetrics?.trainingLoss !== undefined ? currentMetrics.trainingLoss.toFixed(4) : '—'}
            </span>
            <span className={styles.metricLabel}>Training Loss</span>
          </div>
          <div className={styles.metricCard}>
            <span className={`${styles.metricValue} ${currentMetrics?.validationLoss !== undefined ? styles.metricValueDown : ''}`}>
              {currentMetrics?.validationLoss !== undefined ? currentMetrics.validationLoss.toFixed(4) : '—'}
            </span>
            <span className={styles.metricLabel}>Validation Loss</span>
          </div>
          <div className={styles.metricCard}>
            <span className={styles.metricValue}>
              {liveStatus?.trainedTokens ? `${(liveStatus.trainedTokens / 1000).toFixed(1)}K` : '—'}
            </span>
            <span className={styles.metricLabel}>Tokens Trained</span>
          </div>
          <div className={styles.metricCard}>
            <span className={styles.metricValue}>
              {trainingJob?.startedAt
                ? formatDuration(Date.now() - new Date(trainingJob.startedAt).getTime())
                : '—'}
            </span>
            <span className={styles.metricLabel}>Elapsed</span>
          </div>
        </div>

        {/* Loss curve chart */}
        <div className={styles.chartSection}>
          <div className={styles.chartHeader}>
            <span className={styles.chartTitle}>Loss Curve</span>
            <div className={styles.chartLegend}>
              <span className={styles.chartLegendItem}>
                <span className={styles.chartLegendDot} style={{ background: '#6c9eff' }} />
                Training
              </span>
              <span className={styles.chartLegendItem}>
                <span className={styles.chartLegendDot} style={{ background: '#f59e0b' }} />
                Validation
              </span>
            </div>
          </div>
          <div className={styles.chartWrap}>
            {lossHistory.length > 1 ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={lossHistory} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.04)" />
                  <XAxis
                    dataKey="step"
                    tick={{ fill: '#6b7280', fontSize: 11 }}
                    axisLine={{ stroke: 'rgba(255,255,255,0.06)' }}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: '#6b7280', fontSize: 11 }}
                    axisLine={{ stroke: 'rgba(255,255,255,0.06)' }}
                    tickLine={false}
                    width={45}
                  />
                  <Tooltip
                    contentStyle={{
                      background: '#161b22',
                      border: '1px solid rgba(255,255,255,0.1)',
                      borderRadius: 6,
                      fontSize: 12,
                      color: '#e1e4e8',
                    }}
                  />
                  <Line
                    type="monotone" dataKey="trainingLoss" name="Training"
                    stroke="#6c9eff" strokeWidth={2} dot={false} animationDuration={300}
                  />
                  <Line
                    type="monotone" dataKey="validationLoss" name="Validation"
                    stroke="#f59e0b" strokeWidth={2} dot={false} strokeDasharray="5 5" animationDuration={300}
                  />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <div className={styles.chartEmpty}>
                <div className={styles.spinner} style={{ marginRight: 8 }} />
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span>Waiting for training metrics…</span>
                  <span style={{ fontSize: 11, opacity: 0.6 }}>
                    {currentStatus === 'queued'
                      ? 'Job is queued. Metrics will appear once training starts.'
                      : 'First metrics typically arrive 1–3 minutes after training begins.'}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Event log */}
        <div className={styles.eventLog}>
          <div className={styles.eventLogTitle}>Event Log</div>
          {eventLog.map((event, i) => (
            <div key={i} className={styles.eventItem}>
              <span className={`${styles.eventDot} ${
                event.type === 'active' ? styles.eventDotActive :
                event.type === 'done' ? styles.eventDotDone :
                event.type === 'error' ? styles.eventDotError :
                styles.eventDotPending
              }`} />
              {event.time && <span className={styles.eventTime}>{event.time}</span>}
              <span className={`${styles.eventText} ${event.type === 'active' ? styles.eventTextHighlight : ''}`}>
                {event.text}
              </span>
            </div>
          ))}
          {eventLog.length === 0 && (
            <div className={styles.eventItem}>
              <span className={`${styles.eventDot} ${styles.eventDotActive}`} />
              <span className={styles.eventText}>Waiting for updates from provider…</span>
            </div>
          )}
        </div>

        {/* Cancel */}
        <button
          className={styles.btnCancelTraining}
          onClick={handleCancel}
          disabled={isCancelling}
        >
          {isCancelling ? (
            <><div className={`${styles.spinner} ${styles.spinnerSmall}`} /> Cancelling…</>
          ) : (
            <>
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                <circle cx="8" cy="8" r="6" /><path d="M10 6L6 10M6 6l4 4" />
              </svg>
              Cancel Training
            </>
          )}
        </button>
      </div>
    );
  }

  // ══════════════════════════════════════════════════════════════
  // PHASE C: COMPLETED or FAILED
  // ══════════════════════════════════════════════════════════════

  const isSuccess = phase === 'completed';

  return (
    <div className={styles.container}>
      {/* Banner */}
      <div className={`${styles.completeBanner} ${!isSuccess ? styles.completeBannerFailed : ''}`}>
        <div className={`${styles.completeBannerIcon} ${!isSuccess ? styles.completeBannerIconFailed : ''}`}>
          {isSuccess ? (
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <polyline points="20 6 9 17 4 12" />
            </svg>
          ) : (
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="12" cy="12" r="10" /><path d="M15 9l-6 6M9 9l6 6" />
            </svg>
          )}
        </div>
        <div className={styles.completeBannerText}>
          <h3 className={styles.completeBannerTitle}>
            {isSuccess ? 'Training Complete' : `Training ${trainingJob?.status === 'cancelled' ? 'Cancelled' : 'Failed'}`}
          </h3>
          <span className={styles.completeBannerSub}>
            {isSuccess
              ? `${meta.base_model} fine-tuned on ${trainingJob?.pairCount || 0} pairs in ${
                  trainingJob?.startedAt && trainingJob?.completedAt
                    ? formatDuration(new Date(trainingJob.completedAt).getTime() - new Date(trainingJob.startedAt).getTime())
                    : '—'
                }`
              : trainingJob?.error || 'An error occurred during training'}
          </span>
        </div>
      </div>

      {/* Error detail */}
      {!isSuccess && trainingJob?.error && (
        <div className={styles.errorBox}>
          {trainingJob.error}
        </div>
      )}

      {/* Summary metrics */}
      {isSuccess && (
        <div className={styles.metricsGrid}>
          <div className={styles.metricCard}>
            <span className={styles.metricValue}>
              {meta.metrics?.training_loss?.toFixed(4) || currentMetrics?.trainingLoss?.toFixed(4) || '—'}
            </span>
            <span className={styles.metricLabel}>Final Train Loss</span>
          </div>
          <div className={styles.metricCard}>
            <span className={styles.metricValue}>
              {meta.metrics?.validation_loss?.toFixed(4) || currentMetrics?.validationLoss?.toFixed(4) || '—'}
            </span>
            <span className={styles.metricLabel}>Final Val Loss</span>
          </div>
          <div className={styles.metricCard}>
            <span className={styles.metricValue}>
              ${trainingJob?.costEstimate?.toFixed(2) || '—'}
            </span>
            <span className={styles.metricLabel}>Total Cost</span>
          </div>
          <div className={styles.metricCard}>
            <span className={styles.metricValue}>
              {trainingJob?.startedAt && trainingJob?.completedAt
                ? formatDuration(new Date(trainingJob.completedAt).getTime() - new Date(trainingJob.startedAt).getTime())
                : '—'}
            </span>
            <span className={styles.metricLabel}>Duration</span>
          </div>
        </div>
      )}

      {/* Model ID */}
      {fineTunedModelId && (
        <div className={styles.modelIdBox}>
          <span className={styles.modelIdLabel}>Model ID</span>
          <span className={styles.modelIdValue}>{fineTunedModelId}</span>
          <button className={styles.modelIdCopy} onClick={copyModelId} title="Copy model ID">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              <rect x="5" y="5" width="8" height="8" rx="1" />
              <path d="M3 11V3h8" />
            </svg>
          </button>
        </div>
      )}

      {/* Complete loss curve */}
      {lossHistory.length > 1 && (
        <div className={styles.chartSection}>
          <div className={styles.chartHeader}>
            <span className={styles.chartTitle}>Training Loss Curve</span>
            <div className={styles.chartLegend}>
              <span className={styles.chartLegendItem}>
                <span className={styles.chartLegendDot} style={{ background: '#6c9eff' }} />
                Training
              </span>
              <span className={styles.chartLegendItem}>
                <span className={styles.chartLegendDot} style={{ background: '#f59e0b' }} />
                Validation
              </span>
            </div>
          </div>
          <div className={styles.chartWrap}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={lossHistory} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.04)" />
                <XAxis dataKey="step" tick={{ fill: '#6b7280', fontSize: 11 }} axisLine={{ stroke: 'rgba(255,255,255,0.06)' }} tickLine={false} />
                <YAxis tick={{ fill: '#6b7280', fontSize: 11 }} axisLine={{ stroke: 'rgba(255,255,255,0.06)' }} tickLine={false} width={45} />
                <Tooltip contentStyle={{ background: '#161b22', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 6, fontSize: 12, color: '#e1e4e8' }} />
                <Line type="monotone" dataKey="trainingLoss" name="Training" stroke="#6c9eff" strokeWidth={2} dot={{ r: 3, fill: '#6c9eff' }} />
                <Line type="monotone" dataKey="validationLoss" name="Validation" stroke="#f59e0b" strokeWidth={2} dot={{ r: 3, fill: '#f59e0b' }} strokeDasharray="5 5" />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Actions */}
      <div className={styles.completeActions}>
        {isSuccess && (
          <>
            <button className={styles.btnPrimary} onClick={() => onNavigate('playground')}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M3 13V3l10 5-10 5z" />
              </svg>
              Test in Playground
            </button>
            <button className={styles.btnSecondary} onClick={() => onNavigate('api')}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M4 4l-2 4 2 4M12 4l2 4-2 4M9 2l-2 12" />
              </svg>
              API & Deploy
            </button>
          </>
        )}
        <button className={styles.btnSecondary} onClick={() => {
          // Reset to allow re-training
          toast.info('Configure a new training run with updated parameters');
        }}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M2 8a6 6 0 1111-3M2 3v5h5" />
          </svg>
          Retrain
        </button>
      </div>
    </div>
  );
}