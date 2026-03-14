// components/workspace/tabs/studio/export/ApiExportTab.tsx
'use client';

import React, { useState, useCallback, useMemo } from 'react';
import { toast } from 'sonner';
import styles from './ApiExportTab.module.css';

// ─── Types ────────────────────────────────────────────────────────────────────

interface TrainingJobMeta {
  externalJobId?: string;
  fineTunedModelId?: string;
  provider?: string;
  status?: string;
  startedAt?: string;
  completedAt?: string;
  costEstimate?: number;
  pairCount?: number;
  estimatedTokens?: number;
  metrics?: { trainingLoss?: number; validationLoss?: number; stepNumber?: number; totalSteps?: number };
}

interface TrainingRunMetadata {
  base_model?: string;
  base_model_name?: string;
  provider?: string;
  provider_label?: string;
  status?: string;
  config?: { epochs?: number; learning_rate?: string; batch_size?: number };
  metrics?: {
    total_pairs?: number;
    total_tokens?: number;
    avg_quality?: number;
    fine_tuned_model_id?: string;
    training_loss?: number;
    validation_loss?: number;
  };
  training_job?: TrainingJobMeta;
  purposes?: Array<{ title?: string; system_prompt?: string; description?: string; taskType?: string }>;
  output_folder?: { projectId?: string; folderId?: string | null; folderPath?: string };
}

interface ApiExportTabProps {
  userId: string;
  trainingRunId: string;
  runName: string;
  metadata: TrainingRunMetadata;
  onNavigate?: (tab: string) => void;
}

// ─── Snippet generators ───────────────────────────────────────────────────────

type Lang = 'curl' | 'python' | 'node';

function getModelId(meta: TrainingRunMetadata): string {
  return (
    meta.training_job?.fineTunedModelId ||
    meta.metrics?.fine_tuned_model_id ||
    '<your-fine-tuned-model-id>'
  );
}

function getSystemPrompt(meta: TrainingRunMetadata): string {
  if (meta.purposes?.length) {
    for (const p of meta.purposes) {
      if (p.system_prompt) return p.system_prompt;
    }
  }
  return 'You are a helpful assistant.';
}

function getProviderEndpoint(provider?: string): string {
  switch (provider) {
    case 'openai': return 'https://api.openai.com/v1/chat/completions';
    case 'together': return 'https://api.together.xyz/v1/chat/completions';
    case 'google': return 'https://generativelanguage.googleapis.com/v1beta/models';
    default: return 'https://api.openai.com/v1/chat/completions';
  }
}

function getEnvVarName(provider?: string): string {
  switch (provider) {
    case 'openai': return 'OPENAI_API_KEY';
    case 'together': return 'TOGETHER_API_KEY';
    case 'google': return 'GOOGLE_API_KEY';
    default: return 'API_KEY';
  }
}

function generateSnippet(lang: Lang, meta: TrainingRunMetadata): string {
  const modelId = getModelId(meta);
  const sysPrompt = getSystemPrompt(meta);
  const endpoint = getProviderEndpoint(meta.provider);
  const envVar = getEnvVarName(meta.provider);

  if (lang === 'curl') {
    return `curl ${endpoint} \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer $${envVar}" \\
  -d '{
    "model": "${modelId}",
    "messages": [
      {"role": "system", "content": "${sysPrompt.slice(0, 120).replace(/"/g, '\\"')}"},
      {"role": "user", "content": "Your prompt here"}
    ],
    "temperature": 0.7,
    "max_tokens": 2048
  }'`;
  }

  if (lang === 'python') {
    return `import os
from openai import OpenAI

client = OpenAI(
    api_key=os.environ["${envVar}"],${meta.provider === 'together' ? '\n    base_url="https://api.together.xyz/v1",' : ''}
)

response = client.chat.completions.create(
    model="${modelId}",
    messages=[
        {"role": "system", "content": """${sysPrompt.slice(0, 200)}"""},
        {"role": "user", "content": "Your prompt here"},
    ],
    temperature=0.7,
    max_tokens=2048,
)

print(response.choices[0].message.content)`;
  }

  // node
  return `import OpenAI from "openai";

const client = new OpenAI({
  apiKey: process.env.${envVar},${meta.provider === 'together' ? '\n  baseURL: "https://api.together.xyz/v1",' : ''}
});

const response = await client.chat.completions.create({
  model: "${modelId}",
  messages: [
    { role: "system", content: \`${sysPrompt.slice(0, 200)}\` },
    { role: "user", content: "Your prompt here" },
  ],
  temperature: 0.7,
  max_tokens: 2048,
});

console.log(response.choices[0].message.content);`;
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function ApiExportTab({
  userId,
  trainingRunId,
  runName,
  metadata,
  onNavigate,
}: ApiExportTabProps) {
  const [lang, setLang] = useState<Lang>('curl');
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const [exportingJsonl, setExportingJsonl] = useState(false);
  const [savingSnippet, setSavingSnippet] = useState(false);

  const modelId = getModelId(metadata);
  const hasModel = modelId !== '<your-fine-tuned-model-id>';
  const provider = metadata.provider || 'openai';
  const providerLabel = metadata.provider_label || (provider === 'openai' ? 'OpenAI' : provider === 'google' ? 'Google Vertex' : provider === 'together' ? 'Together AI' : provider);
  const trainingLoss = metadata.metrics?.training_loss || metadata.training_job?.metrics?.trainingLoss;
  const totalPairs = metadata.metrics?.total_pairs || metadata.training_job?.pairCount || 0;
  const totalTokens = metadata.metrics?.total_tokens || metadata.training_job?.estimatedTokens || 0;
  const cost = metadata.training_job?.costEstimate;

  const snippet = useMemo(() => generateSnippet(lang, metadata), [lang, metadata]);

  // ── Copy snippet ──────────────────────────────────────────────────────────
  const handleCopySnippet = useCallback(async () => {
    await navigator.clipboard.writeText(snippet);
    setCopiedSnippet(true);
    setTimeout(() => setCopiedSnippet(false), 2000);
  }, [snippet]);

  // ── Copy model ID ─────────────────────────────────────────────────────────
  const handleCopyId = useCallback(async () => {
    await navigator.clipboard.writeText(modelId);
    setCopiedId(true);
    toast.success('Model ID copied');
    setTimeout(() => setCopiedId(false), 2000);
  }, [modelId]);

  // ── Unified export handler (saves to output folder + downloads) ─────────
  const handleExportArtifact = useCallback(async (
    artifactType: 'jsonl' | 'metrics' | 'prompt' | 'snippet',
    snippetLang?: 'curl' | 'python' | 'node'
  ) => {
    try {
      const res = await fetch('/api/studio/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          trainingRunId,
          artifactType,
          language: snippetLang || lang,
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Export failed');
      }

      const data = await res.json();
      const folderPath = data.folderPath || metadata.output_folder?.folderPath || 'project';
      toast.success(`${data.action === 'updated' ? 'Updated' : 'Saved'} ${data.fileName} → ${folderPath}`);
      return data;
    } catch (err: any) {
      toast.error(err.message || 'Export failed');
      return null;
    }
  }, [userId, trainingRunId, lang, metadata.output_folder]);

  // ── Export JSONL ──────────────────────────────────────────────────────────
  const handleExportJsonl = useCallback(async () => {
    setExportingJsonl(true);
    try {
      // Save to project folder
      await handleExportArtifact('jsonl');
      // Also trigger browser download
      const url = `/api/studio/pairs?userId=${userId}&trainingRunId=${trainingRunId}&format=jsonl`;
      const res = await fetch(url);
      if (res.ok) {
        const blob = await res.blob();
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `${runName.replace(/\s+/g, '_')}_training_data.jsonl`;
        a.click();
        URL.revokeObjectURL(a.href);
      }
    } catch {
      toast.error('Export failed');
    } finally {
      setExportingJsonl(false);
    }
  }, [handleExportArtifact, userId, trainingRunId, runName]);

  // ── Export metrics JSON ───────────────────────────────────────────────────
  const handleExportMetrics = useCallback(async () => {
    await handleExportArtifact('metrics');
  }, [handleExportArtifact]);

  // ── Export system prompt ──────────────────────────────────────────────────
  const handleExportPrompt = useCallback(async () => {
    await handleExportArtifact('prompt');
  }, [handleExportArtifact]);

  // ── Save snippet to project ───────────────────────────────────────────────
  const handleSaveSnippet = useCallback(async () => {
    setSavingSnippet(true);
    try {
      await handleExportArtifact('snippet', lang);
    } finally {
      setSavingSnippet(false);
    }
  }, [handleExportArtifact, lang]);

  // ═══════════════════════════════════════════════════════════════════════════
  // RENDER
  // ═══════════════════════════════════════════════════════════════════════════

  // ── Empty state: no model yet ─────────────────────────────────────────────
  if (!hasModel) {
    return (
      <div className={styles.container}>
        <div className={styles.emptyState}>
          <div className={styles.emptyIcon}>{'</>'}</div>
          <h3 className={styles.emptyTitle}>No hay modelo desplegado</h3>
          <p className={styles.emptyDescription}>
            Completa el entrenamiento para acceder a los endpoints API,
            snippets de código y opciones de exportación.
          </p>
          {onNavigate && (
            <button className={styles.emptyAction} onClick={() => onNavigate('training')}>
              Ir a Training →
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={styles.container}>
      <div className={styles.content}>

        {/* ═══ MODEL IDENTITY CARD ═══ */}
        <div className={styles.modelCard}>
          <div className={styles.modelCardIcon}>⚡</div>
          <div className={styles.modelCardInfo}>
            <h3 className={styles.modelCardName}>{runName}</h3>
            <div className={styles.modelCardId}>{modelId}</div>
          </div>
          <div className={styles.modelCardMeta}>
            <div className={styles.modelCardStat}>
              <span className={styles.modelCardStatValue}>{providerLabel}</span>
              <span className={styles.modelCardStatLabel}>Provider</span>
            </div>
            {trainingLoss !== undefined && (
              <div className={styles.modelCardStat}>
                <span className={styles.modelCardStatValue}>{trainingLoss.toFixed(4)}</span>
                <span className={styles.modelCardStatLabel}>Loss</span>
              </div>
            )}
            <div className={styles.modelCardStat}>
              <span className={styles.modelCardStatValue}>{totalPairs.toLocaleString()}</span>
              <span className={styles.modelCardStatLabel}>Pairs</span>
            </div>
            {cost !== undefined && (
              <div className={styles.modelCardStat}>
                <span className={styles.modelCardStatValue}>${cost.toFixed(2)}</span>
                <span className={styles.modelCardStatLabel}>Cost</span>
              </div>
            )}
          </div>
          <button
            className={styles.copyIdBtn}
            onClick={handleCopyId}
            title="Copy model ID"
          >
            {copiedId ? '✓' : (
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                <rect x="5" y="5" width="8" height="8" rx="1" />
                <path d="M3 11V3h8" />
              </svg>
            )}
          </button>
        </div>

        {/* ═══ SECTION 1: API QUICK START ═══ */}
        <div className={styles.section}>
          <div className={styles.sectionHeader}>
            <div className={`${styles.sectionIcon} ${styles.sectionIconApi}`}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
                <path d="M4 4l-2 4 2 4M12 4l2 4-2 4M9 2l-2 12" />
              </svg>
            </div>
            <h4 className={styles.sectionTitle}>API Quick Start</h4>
            <span className={styles.sectionBadge}>OpenAI-compatible</span>
          </div>

          <div className={styles.langTabs}>
            {([
              { id: 'curl' as Lang, label: 'cURL' },
              { id: 'python' as Lang, label: 'Python' },
              { id: 'node' as Lang, label: 'Node.js' },
            ]).map((t) => (
              <button
                key={t.id}
                className={`${styles.langTab} ${lang === t.id ? styles.langTabActive : ''}`}
                onClick={() => setLang(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className={styles.sectionBody}>
            <div className={styles.codeBlock}>
              <button
                className={`${styles.copyBtn} ${copiedSnippet ? styles.copyBtnDone : ''}`}
                onClick={handleCopySnippet}
              >
                {copiedSnippet ? '✓ Copied' : 'Copy'}
              </button>
              <div className={styles.codeBlockInner}>{snippet}</div>
            </div>

            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button
                className={styles.integrationBtn}
                onClick={handleSaveSnippet}
                disabled={savingSnippet}
              >
                {savingSnippet ? (
                  <><div className={styles.spinner} /> Saving...</>
                ) : (
                  '💾 Save to project'
                )}
              </button>
              <span className={styles.outputFolderLink}>
                📁 {metadata.output_folder?.folderPath || 'Output folder'}
              </span>
            </div>
          </div>
        </div>

        {/* ═══ SECTION 2: EXPORT ═══ */}
        <div className={styles.section}>
          <div className={styles.sectionHeader}>
            <div className={`${styles.sectionIcon} ${styles.sectionIconExport}`}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
                <path d="M2 11v2a1 1 0 001 1h10a1 1 0 001-1v-2M8 2v9M5 8l3 3 3-3" />
              </svg>
            </div>
            <h4 className={styles.sectionTitle}>Export</h4>
          </div>

          <div className={styles.sectionBody}>
            <div className={styles.exportGrid}>
              {/* JSONL */}
              <div className={styles.exportCard} onClick={exportingJsonl ? undefined : handleExportJsonl}>
                <div className={styles.exportCardTop}>
                  <div className={`${styles.exportCardIcon} ${styles.exportCardIconJsonl}`}>
                    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
                      <rect x="2" y="3" width="12" height="10" rx="1.5" />
                      <path d="M2 6h12M6 6v7" />
                    </svg>
                  </div>
                  <span className={styles.exportCardTitle}>Training Data</span>
                </div>
                <span className={styles.exportCardDesc}>
                  {totalPairs.toLocaleString()} pairs · {(totalTokens / 1000).toFixed(1)}K tokens · JSONL
                </span>
                <span className={`${styles.exportCardTag} ${styles.exportCardTagReady}`}>
                  {exportingJsonl ? 'Exporting...' : 'Ready'}
                </span>
              </div>

              {/* Metrics */}
              <div className={styles.exportCard} onClick={handleExportMetrics}>
                <div className={styles.exportCardTop}>
                  <div className={`${styles.exportCardIcon} ${styles.exportCardIconMetrics}`}>
                    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
                      <path d="M2 12l3-4 3 2 4-6" /><path d="M10 4h4v4" />
                    </svg>
                  </div>
                  <span className={styles.exportCardTitle}>Training Metrics</span>
                </div>
                <span className={styles.exportCardDesc}>
                  Loss, config, cost, timestamps · JSON
                </span>
                <span className={`${styles.exportCardTag} ${styles.exportCardTagReady}`}>Ready</span>
              </div>

              {/* System prompt */}
              <div className={styles.exportCard} onClick={handleExportPrompt}>
                <div className={styles.exportCardTop}>
                  <div className={`${styles.exportCardIcon} ${styles.exportCardIconPrompt}`}>
                    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
                      <circle cx="8" cy="8" r="6" /><circle cx="8" cy="8" r="2.5" /><circle cx="8" cy="8" r="0.5" fill="currentColor" />
                    </svg>
                  </div>
                  <span className={styles.exportCardTitle}>System Prompt</span>
                </div>
                <span className={styles.exportCardDesc}>
                  The system prompt used during training · TXT
                </span>
                <span className={`${styles.exportCardTag} ${styles.exportCardTagReady}`}>Ready</span>
              </div>

              {/* Weights — provider-dependent */}
              <div className={`${styles.exportCard} ${provider === 'openai' ? styles.exportCardDisabled : ''}`}>
                <div className={styles.exportCardTop}>
                  <div className={`${styles.exportCardIcon} ${styles.exportCardIconWeights}`}>
                    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
                      <path d="M8 2v12M4 6l4-4 4 4M4 10l4 4 4-4" />
                    </svg>
                  </div>
                  <span className={styles.exportCardTitle}>Model Weights</span>
                </div>
                <span className={styles.exportCardDesc}>
                  {provider === 'openai'
                    ? 'OpenAI does not allow weight downloads for fine-tuned models'
                    : provider === 'together'
                    ? 'Download weights from Together AI dashboard'
                    : 'Download from provider dashboard'}
                </span>
                <span className={`${styles.exportCardTag} ${provider === 'openai' ? styles.exportCardTagSoon : styles.exportCardTagReady}`}>
                  {provider === 'openai' ? 'N/A' : 'External'}
                </span>
              </div>

              {/* HuggingFace */}
              <div className={`${styles.exportCard} ${provider === 'openai' ? styles.exportCardDisabled : ''}`}>
                <div className={styles.exportCardTop}>
                  <div className={`${styles.exportCardIcon} ${styles.exportCardIconHf}`}>🤗</div>
                  <span className={styles.exportCardTitle}>HuggingFace Hub</span>
                </div>
                <span className={styles.exportCardDesc}>
                  {provider === 'openai'
                    ? 'Not available for OpenAI fine-tuned models'
                    : 'Push model to HuggingFace Hub'}
                </span>
                <span className={`${styles.exportCardTag} ${styles.exportCardTagSoon}`}>
                  {provider === 'openai' ? 'N/A' : 'Soon'}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* ═══ SECTION 3: CONNECT & INTEGRATE ═══ */}
        <div className={styles.section}>
          <div className={styles.sectionHeader}>
            <div className={`${styles.sectionIcon} ${styles.sectionIconIntegrate}`}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
                <circle cx="4" cy="8" r="2" /><circle cx="12" cy="4" r="2" /><circle cx="12" cy="12" r="2" />
                <path d="M6 8h4M10 4.5L6 7.5M10 11.5L6 8.5" />
              </svg>
            </div>
            <h4 className={styles.sectionTitle}>Connect & Integrate</h4>
          </div>

          <div className={styles.sectionBody}>
            {/* Playground */}
            <div className={styles.integrationRow}>
              <div className={styles.integrationIcon}>▶</div>
              <div className={styles.integrationInfo}>
                <div className={styles.integrationName}>Playground</div>
                <div className={styles.integrationDesc}>Test your model with interactive chat</div>
              </div>
              <button
                className={`${styles.integrationBtn} ${styles.integrationBtnPrimary}`}
                onClick={() => onNavigate?.('playground')}
              >
                Open
              </button>
            </div>

            {/* Workflow integration */}
            <div className={styles.integrationRow}>
              <div className={styles.integrationIcon}>⚙</div>
              <div className={styles.integrationInfo}>
                <div className={styles.integrationName}>Workflows</div>
                <div className={styles.integrationDesc}>Use this model as a step in automated pipelines</div>
              </div>
              <button className={`${styles.integrationBtn} ${styles.integrationBtnDisabled}`}>
                Soon
              </button>
            </div>

            {/* Batch inference */}
            <div className={styles.integrationRow}>
              <div className={styles.integrationIcon}>📊</div>
              <div className={styles.integrationInfo}>
                <div className={styles.integrationName}>Batch Inference</div>
                <div className={styles.integrationDesc}>Run the model against an entire dataset</div>
              </div>
              <button className={`${styles.integrationBtn} ${styles.integrationBtnDisabled}`}>
                Soon
              </button>
            </div>

            {/* Schedule retraining */}
            <div className={styles.integrationRow}>
              <div className={styles.integrationIcon}>🔄</div>
              <div className={styles.integrationInfo}>
                <div className={styles.integrationName}>Scheduled Retraining</div>
                <div className={styles.integrationDesc}>Periodically retrain with fresh data</div>
              </div>
              <button className={`${styles.integrationBtn} ${styles.integrationBtnDisabled}`}>
                Soon
              </button>
            </div>
          </div>
        </div>

      </div>
    </div>
  );
}