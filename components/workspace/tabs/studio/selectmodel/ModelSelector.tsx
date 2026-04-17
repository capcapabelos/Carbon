// components/workspace/tabs/studio/selectmodel/ModelSelector.tsx
/**
 * Model Selector — Step 2 of Training Wizard (extracted).
 *
 * Displays all available fine-tunable models grouped by provider:
 *   - OpenAI: gpt-4.1-nano, gpt-4.1-mini, gpt-4.1, gpt-4o-mini, gpt-4o
 *   - Google Vertex AI: gemini-2.5-flash-lite, gemini-2.5-flash, gemini-2.5-pro
 *   - Together AI (open-source): Meta Llama, Qwen, Mistral, Gemma, DeepSeek
 *
 * Features:
 *   - Provider filter tabs with model count badges
 *   - Search across model names and descriptions
 *   - Cards with: params, context window, SFT cost, best-for tags
 *   - "Recommended" badge on sweet-spot models
 *   - Selected model persists into the training run metadata
 *
 * Exports: SelectedModel type used by TrainingWizard + TrainingPanel
 */

'use client';

import React, { useState, useMemo } from 'react';
import Image from 'next/image';
import { useDarkMode } from '@/context/DarkModeContext';
import styles from './ModelSelector.module.css';
import { getModelIconPath } from '../modelIcons';

// ============================================================================
// TYPES (exported for wizard + training panel)
// ============================================================================

export type ProviderKey = 'openai' | 'google' | 'together';

export interface ModelDefinition {
  id: string;              // API model string: "gpt-4.1-mini-2025-04-14"
  name: string;            // Display: "GPT-4.1 Mini"
  provider: ProviderKey;
  providerLabel: string;   // "OpenAI" | "Google Vertex AI" | "Together AI"
  family: string;          // "GPT-4.1" | "Gemini 2.5" | "Llama 3.3" etc.
  params: string;          // "8B" | "70B" | "MoE 128×17B"
  contextWindow: string;   // "1M" | "128K" | "131K"
  sftCost: string;         // "$0.10/M tokens" or "~$2/hr"
  inferenceCost: string;   // "$0.04/M in · $0.16/M out"
  description: string;
  tags: string[];          // ["fast", "cheap", "coding", "instruction-following"]
  recommended?: boolean;
  opensourceUrl?: string;  // HuggingFace link for open models
}

export interface SelectedModel {
  id: string;
  name: string;
  provider: ProviderKey;
  providerLabel: string;
  family: string;
  params: string;
  contextWindow: string;
  sftCost: string;
  inferenceCost: string;
}

// ============================================================================
// MODEL CATALOG — March 2026
// ============================================================================

export const MODEL_CATALOG: ModelDefinition[] = [
  // ── OpenAI ──
  {
    id: 'gpt-4.1-nano-2025-04-14',
    name: 'GPT-4.1 Nano',
    provider: 'openai',
    providerLabel: 'OpenAI',
    family: 'GPT-4.1',
    params: 'Nano',
    contextWindow: '1M',
    sftCost: '$0.10/M tokens',
    inferenceCost: '$0.04/M in · $0.16/M out',
    description: 'Fastest and cheapest OpenAI model. Great for classification, autocomplete, simple extraction, and high-throughput tasks.',
    tags: ['fast', 'cheap', 'classification'],
  },
  {
    id: 'gpt-4.1-mini-2025-04-14',
    name: 'GPT-4.1 Mini',
    provider: 'openai',
    providerLabel: 'OpenAI',
    family: 'GPT-4.1',
    params: 'Mini',
    contextWindow: '1M',
    sftCost: '$0.40/M tokens',
    inferenceCost: '$0.16/M in · $0.64/M out',
    description: 'Best balance of cost and performance. Matches GPT-4o intelligence at 83% lower cost. Ideal for most fine-tuning use cases.',
    tags: ['balanced', 'instruction-following', 'coding'],
    recommended: true,
  },
  {
    id: 'gpt-4.1-2025-04-14',
    name: 'GPT-4.1',
    provider: 'openai',
    providerLabel: 'OpenAI',
    family: 'GPT-4.1',
    params: 'Full',
    contextWindow: '1M',
    sftCost: '$2.00/M tokens',
    inferenceCost: '$2.00/M in · $8.00/M out',
    description: 'Maximum capability. State-of-the-art instruction following and coding. Best for complex domain-specific tasks requiring peak accuracy.',
    tags: ['powerful', 'coding', 'instruction-following', 'long-context'],
  },
  {
    id: 'gpt-4o-mini-2024-07-18',
    name: 'GPT-4o Mini',
    provider: 'openai',
    providerLabel: 'OpenAI',
    family: 'GPT-4o',
    params: 'Mini',
    contextWindow: '128K',
    sftCost: '$3.00/M tokens',
    inferenceCost: '$0.15/M in · $0.60/M out',
    description: 'Legacy model, still available. Consider GPT-4.1 Mini for better performance at lower cost.',
    tags: ['legacy', 'multimodal'],
  },
  {
    id: 'gpt-4o-2024-08-06',
    name: 'GPT-4o',
    provider: 'openai',
    providerLabel: 'OpenAI',
    family: 'GPT-4o',
    params: 'Full',
    contextWindow: '128K',
    sftCost: '$25.00/M tokens',
    inferenceCost: '$2.50/M in · $10.00/M out',
    description: 'Premium legacy model with multimodal capabilities. Consider GPT-4.1 for better coding and instruction following.',
    tags: ['legacy', 'multimodal', 'vision'],
  },

  // ── Google Vertex AI ──
  {
    id: 'gemini-2.5-flash-lite',
    name: 'Gemini 2.5 Flash Lite',
    provider: 'google',
    providerLabel: 'Google Vertex AI',
    family: 'Gemini 2.5',
    params: 'Lite',
    contextWindow: '1M',
    sftCost: '~$0.30/M tokens',
    inferenceCost: '$0.015/M in · $0.06/M out',
    description: 'Built for massive scale. Balances cost and performance for high-throughput tasks. Cheapest Gemini option.',
    tags: ['fast', 'cheap', 'scale'],
  },
  {
    id: 'gemini-2.5-flash',
    name: 'Gemini 2.5 Flash',
    provider: 'google',
    providerLabel: 'Google Vertex AI',
    family: 'Gemini 2.5',
    params: 'Flash',
    contextWindow: '1M',
    sftCost: '~$0.60/M tokens',
    inferenceCost: '$0.075/M in · $0.30/M out',
    description: 'Lightning-fast and highly capable. Best balance of intelligence and latency. Supports multimodal inputs including images and video.',
    tags: ['balanced', 'multimodal', 'fast'],
    recommended: true,
  },
  {
    id: 'gemini-2.5-pro',
    name: 'Gemini 2.5 Pro',
    provider: 'google',
    providerLabel: 'Google Vertex AI',
    family: 'Gemini 2.5',
    params: 'Pro',
    contextWindow: '1M',
    sftCost: '~$2.50/M tokens',
    inferenceCost: '$1.25/M in · $5.00/M out',
    description: 'High-capability model for complex reasoning and coding. Adaptive thinking capabilities for challenging tasks.',
    tags: ['powerful', 'reasoning', 'coding', 'multimodal'],
  },

  // ── Together AI — Meta Llama ──
  {
    id: 'meta-llama/Llama-3.1-8B-Instruct-Reference',
    name: 'Llama 3.1 8B Instruct',
    provider: 'together',
    providerLabel: 'Together AI',
    family: 'Llama 3.1',
    params: '8B',
    contextWindow: '131K',
    sftCost: '~$0.40/hr (LoRA)',
    inferenceCost: '$0.18/M tokens',
    description: 'Compact and fast. Great for quick iteration and prototyping. Supports long-context fine-tuning up to 131K tokens.',
    tags: ['open-source', 'fast', 'cheap', 'long-context'],
    opensourceUrl: 'https://huggingface.co/meta-llama/Llama-3.1-8B-Instruct',
  },
  {
    id: 'meta-llama/Llama-3.1-70B-Instruct-Reference',
    name: 'Llama 3.1 70B Instruct',
    provider: 'together',
    providerLabel: 'Together AI',
    family: 'Llama 3.1',
    params: '70B',
    contextWindow: '131K',
    sftCost: '~$3.20/hr (LoRA)',
    inferenceCost: '$0.88/M tokens',
    description: 'Powerful open-source model. Excellent for complex reasoning and generation. Supports full-context fine-tuning.',
    tags: ['open-source', 'powerful', 'long-context'],
    opensourceUrl: 'https://huggingface.co/meta-llama/Llama-3.1-70B-Instruct',
  },
  {
    id: 'meta-llama/Llama-3.3-70B-Instruct-Reference',
    name: 'Llama 3.3 70B Instruct',
    provider: 'together',
    providerLabel: 'Together AI',
    family: 'Llama 3.3',
    params: '70B',
    contextWindow: '128K',
    sftCost: '~$3.20/hr (LoRA)',
    inferenceCost: '$0.88/M tokens',
    description: 'Latest Llama 3.x series. Improved reasoning and instruction following over 3.1. Best open-source general-purpose model.',
    tags: ['open-source', 'powerful', 'instruction-following'],
    recommended: true,
    opensourceUrl: 'https://huggingface.co/meta-llama/Llama-3.3-70B-Instruct',
  },
  {
    id: 'meta-llama/Llama-4-Maverick-17Bx128E-Instruct-FP8',
    name: 'Llama 4 Maverick',
    provider: 'together',
    providerLabel: 'Together AI',
    family: 'Llama 4',
    params: 'MoE 17B×128',
    contextWindow: '1M',
    sftCost: '~$6.00/hr (LoRA)',
    inferenceCost: '$0.27/M in · $0.35/M out',
    description: 'Frontier MoE model. 128 experts, 17B active parameters. Rivals proprietary models on complex tasks. Massive context window.',
    tags: ['open-source', 'frontier', 'MoE', 'long-context'],
    opensourceUrl: 'https://huggingface.co/meta-llama/Llama-4-Maverick-17Bx128E-Instruct-FP8',
  },

  // ── Together AI — Qwen ──
  {
    id: 'Qwen/Qwen2.5-7B-Instruct',
    name: 'Qwen 2.5 7B Instruct',
    provider: 'together',
    providerLabel: 'Together AI',
    family: 'Qwen 2.5',
    params: '7B',
    contextWindow: '128K',
    sftCost: '~$0.40/hr (LoRA)',
    inferenceCost: '$0.20/M tokens',
    description: 'Compact, multilingual model. Strong performance across Chinese and English. Apache 2.0 licensed.',
    tags: ['open-source', 'multilingual', 'fast', 'cheap'],
    opensourceUrl: 'https://huggingface.co/Qwen/Qwen2.5-7B-Instruct',
  },
  {
    id: 'Qwen/Qwen2.5-72B-Instruct',
    name: 'Qwen 2.5 72B Instruct',
    provider: 'together',
    providerLabel: 'Together AI',
    family: 'Qwen 2.5',
    params: '72B',
    contextWindow: '128K',
    sftCost: '~$3.60/hr (LoRA)',
    inferenceCost: '$0.90/M tokens',
    description: 'Large-scale multilingual model. Excellent for structured data, SQL, and code generation. Apache 2.0 licensed.',
    tags: ['open-source', 'multilingual', 'powerful', 'coding'],
    opensourceUrl: 'https://huggingface.co/Qwen/Qwen2.5-72B-Instruct',
  },
  {
    id: 'Qwen/Qwen3-8B',
    name: 'Qwen 3 8B',
    provider: 'together',
    providerLabel: 'Together AI',
    family: 'Qwen 3',
    params: '8B',
    contextWindow: '128K',
    sftCost: '~$0.40/hr (LoRA)',
    inferenceCost: '$0.20/M tokens',
    description: 'Latest Qwen generation. Hybrid thinking mode for complex reasoning. Excellent tool-calling and agentic capabilities.',
    tags: ['open-source', 'reasoning', 'agentic', 'fast'],
    opensourceUrl: 'https://huggingface.co/Qwen/Qwen3-8B',
  },
  {
    id: 'Qwen/Qwen3-235B-FP8',
    name: 'Qwen 3 235B',
    provider: 'together',
    providerLabel: 'Together AI',
    family: 'Qwen 3',
    params: '235B MoE',
    contextWindow: '128K',
    sftCost: '~$8.00/hr (LoRA)',
    inferenceCost: '$1.20/M tokens',
    description: 'Massive MoE model rivaling frontier proprietary models. Best for complex tasks requiring deep understanding. Apache 2.0.',
    tags: ['open-source', 'frontier', 'reasoning', 'MoE'],
    opensourceUrl: 'https://huggingface.co/Qwen/Qwen3-235B-FP8',
  },

  // ── Together AI — Mistral ──
  {
    id: 'mistralai/Mistral-7B-Instruct-v0.3',
    name: 'Mistral 7B Instruct v0.3',
    provider: 'together',
    providerLabel: 'Together AI',
    family: 'Mistral',
    params: '7B',
    contextWindow: '32K',
    sftCost: '~$0.40/hr (LoRA)',
    inferenceCost: '$0.20/M tokens',
    description: 'Efficient general-purpose model. Proven track record for fine-tuning across many domains. Apache 2.0 licensed.',
    tags: ['open-source', 'fast', 'cheap', 'general'],
    opensourceUrl: 'https://huggingface.co/mistralai/Mistral-7B-Instruct-v0.3',
  },
  {
    id: 'mistralai/Mixtral-8x7B-Instruct-v0.1',
    name: 'Mixtral 8×7B Instruct',
    provider: 'together',
    providerLabel: 'Together AI',
    family: 'Mixtral',
    params: '47B MoE',
    contextWindow: '32K',
    sftCost: '~$1.80/hr (LoRA)',
    inferenceCost: '$0.60/M tokens',
    description: 'Mixture-of-experts model. Faster inference than equivalent dense models. Good for diverse task mixes.',
    tags: ['open-source', 'MoE', 'balanced'],
    opensourceUrl: 'https://huggingface.co/mistralai/Mixtral-8x7B-Instruct-v0.1',
  },

  // ── Together AI — Google Gemma (open-source) ──
  {
    id: 'google/gemma-2-9b-it',
    name: 'Gemma 2 9B IT',
    provider: 'together',
    providerLabel: 'Together AI',
    family: 'Gemma 2',
    params: '9B',
    contextWindow: '8K',
    sftCost: '~$0.40/hr (LoRA)',
    inferenceCost: '$0.20/M tokens',
    description: 'Google\'s open-source model. Strong general performance for its size. Good for classification and structured output.',
    tags: ['open-source', 'fast', 'cheap'],
    opensourceUrl: 'https://huggingface.co/google/gemma-2-9b-it',
  },
  {
    id: 'google/gemma-3-4b-it',
    name: 'Gemma 3 4B IT',
    provider: 'together',
    providerLabel: 'Together AI',
    family: 'Gemma 3',
    params: '4B',
    contextWindow: '128K',
    sftCost: '~$0.20/hr (LoRA)',
    inferenceCost: '$0.10/M tokens',
    description: 'Ultra-compact model. Same architecture as Gemini 2.0. Ideal for edge deployment and ultra-low-cost fine-tuning.',
    tags: ['open-source', 'tiny', 'cheap', 'edge'],
    opensourceUrl: 'https://huggingface.co/google/gemma-3-4b-it',
  },
  {
    id: 'google/gemma-3-12b-it',
    name: 'Gemma 3 12B IT',
    provider: 'together',
    providerLabel: 'Together AI',
    family: 'Gemma 3',
    params: '12B',
    contextWindow: '128K',
    sftCost: '~$0.60/hr (LoRA)',
    inferenceCost: '$0.30/M tokens',
    description: 'Mid-size open model supporting text, image, video, and audio input. 140+ languages. Long context up to 128K.',
    tags: ['open-source', 'multimodal', 'multilingual'],
    opensourceUrl: 'https://huggingface.co/google/gemma-3-12b-it',
  },

  // ── Together AI — DeepSeek ──
  {
    id: 'deepseek-ai/DeepSeek-V3',
    name: 'DeepSeek V3',
    provider: 'together',
    providerLabel: 'Together AI',
    family: 'DeepSeek',
    params: '671B MoE',
    contextWindow: '128K',
    sftCost: '~$10.00/hr (LoRA)',
    inferenceCost: '$0.90/M in · $0.90/M out',
    description: 'Massive MoE model. Top-tier coding and reasoning. Rivals GPT-4 class models. MIT licensed.',
    tags: ['open-source', 'frontier', 'coding', 'reasoning', 'MoE'],
    opensourceUrl: 'https://huggingface.co/deepseek-ai/DeepSeek-V3',
  },
  {
    id: 'deepseek-ai/DeepSeek-R1',
    name: 'DeepSeek R1',
    provider: 'together',
    providerLabel: 'Together AI',
    family: 'DeepSeek',
    params: '671B MoE',
    contextWindow: '128K',
    sftCost: '~$10.00/hr (LoRA)',
    inferenceCost: '$3.00/M in · $7.00/M out',
    description: 'Reasoning-focused model with chain-of-thought capabilities. Exceptional at math, science, and complex problem-solving.',
    tags: ['open-source', 'frontier', 'reasoning', 'math', 'MoE'],
    opensourceUrl: 'https://huggingface.co/deepseek-ai/DeepSeek-R1',
  },
];

// ============================================================================
// PROVIDER CONFIG
// ============================================================================

type ProviderFilter = 'all' | ProviderKey;

function ModelIcon({ family, provider, modelId, size = 16, darkMode }: { family?: string; provider?: string; modelId?: string; size?: number; darkMode?: boolean }) {
  const iconPath = getModelIconPath(family, provider, modelId, darkMode);
  if (iconPath) return <Image src={iconPath} alt="" width={size} height={size} style={{ borderRadius: 2 }} />;
  return null;
}

const PROVIDER_TABS: Array<{ id: ProviderFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'openai', label: 'OpenAI' },
  { id: 'google', label: 'Vertex AI' },
  { id: 'together', label: 'Together AI' },
];

function ProviderTabIcon({ id, darkMode }: { id: ProviderFilter; darkMode?: boolean }) {
  if (id === 'openai') return <Image src={darkMode ? '/icons/openaidark.svg' : '/icons/openai.svg'} alt="" width={14} height={14} style={{ borderRadius: 2 }} />;
  if (id === 'google') return <Image src="/icons/gemini.svg" alt="" width={14} height={14} style={{ borderRadius: 2 }} />;
  if (id === 'together') return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><circle cx="5" cy="5" r="2.5" /><circle cx="11" cy="5" r="2.5" /><circle cx="5" cy="11" r="2.5" /><circle cx="11" cy="11" r="2.5" /><path d="M7 5h2M5 7v2M11 7v2M7 11h2" /></svg>;
  // "all" tab
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="2" y="2" width="5" height="5" rx="1" /><rect x="9" y="2" width="5" height="5" rx="1" /><rect x="2" y="9" width="5" height="5" rx="1" /><rect x="9" y="9" width="5" height="5" rx="1" /></svg>;
}

// Tag colors
function tagColor(tag: string): { bg: string; fg: string } {
  const map: Record<string, { bg: string; fg: string }> = {
    'fast': { bg: 'rgba(34,197,94,0.1)', fg: '#4ade80' },
    'cheap': { bg: 'rgba(34,197,94,0.1)', fg: '#4ade80' },
    'balanced': { bg: 'rgba(59,130,246,0.1)', fg: '#60a5fa' },
    'powerful': { bg: 'rgba(139,92,246,0.1)', fg: '#8B5CF6' },
    'frontier': { bg: 'rgba(251,146,60,0.1)', fg: '#fb923c' },
    'coding': { bg: 'rgba(236,72,153,0.1)', fg: '#ec4899' },
    'reasoning': { bg: 'rgba(251,191,36,0.1)', fg: '#fbbf24' },
    'open-source': { bg: 'rgba(20,184,166,0.1)', fg: '#2dd4bf' },
    'multimodal': { bg: 'rgba(168,85,247,0.1)', fg: '#c084fc' },
    'MoE': { bg: 'rgba(251,146,60,0.08)', fg: '#fdba74' },
    'legacy': { bg: 'rgba(255,255,255,0.04)', fg: 'var(--ws-text-quaternary)' },
  };
  return map[tag] || { bg: 'rgba(255,255,255,0.04)', fg: 'var(--ws-text-tertiary)' };
}

// ============================================================================
// PROPS
// ============================================================================

interface ModelSelectorProps {
  selectedModelId: string | null;
  onSelect: (model: SelectedModel) => void;
  modelType?: 'llm-finetune' | 'classical' | 'extraction';
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function ModelSelector({ selectedModelId, onSelect, modelType }: ModelSelectorProps) {
  const { darkMode } = useDarkMode();
  const [providerFilter, setProviderFilter] = useState<ProviderFilter>('all');
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    return MODEL_CATALOG.filter(m => {
      if (providerFilter !== 'all' && m.provider !== providerFilter) return false;
      if (search) {
        const q = search.toLowerCase();
        return (
          m.name.toLowerCase().includes(q) ||
          m.family.toLowerCase().includes(q) ||
          m.description.toLowerCase().includes(q) ||
          m.tags.some(t => t.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [providerFilter, search]);

  const providerCounts = useMemo(() => {
    const counts: Record<string, number> = { all: MODEL_CATALOG.length };
    for (const m of MODEL_CATALOG) counts[m.provider] = (counts[m.provider] || 0) + 1;
    return counts;
  }, []);

  const handleSelect = (m: ModelDefinition) => {
    onSelect({
      id: m.id,
      name: m.name,
      provider: m.provider,
      providerLabel: m.providerLabel,
      family: m.family,
      params: m.params,
      contextWindow: m.contextWindow,
      sftCost: m.sftCost,
      inferenceCost: m.inferenceCost,
    });
  };

  // Group by family for cleaner display
  const families = useMemo(() => {
    const map = new Map<string, ModelDefinition[]>();
    for (const m of filtered) {
      const key = `${m.provider}:${m.family}`;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(m);
    }
    return map;
  }, [filtered]);

  return (
    <div className={styles.container}>
      {/* ── Header ── */}
      <div className={styles.header}>
        <h3 className={styles.title}>Select base model</h3>
        <p className={styles.subtitle}>
          Choose the foundation model to fine-tune. This determines the provider, pricing, and capabilities of your trained model.
        </p>
      </div>

      {/* ── Provider tabs + Search ── */}
      <div className={styles.toolbar}>
        <div className={styles.providerTabs}>
          {PROVIDER_TABS.map(p => (
            <button
              key={p.id}
              className={`${styles.providerTab} ${providerFilter === p.id ? styles.providerTabActive : ''}`}
              onClick={() => setProviderFilter(p.id)}
            >
              <ProviderTabIcon id={p.id} darkMode={darkMode} />
              {p.label}
              <span className={styles.providerCount}>{providerCounts[p.id] || 0}</span>
            </button>
          ))}
        </div>
        <div className={styles.searchBox}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
            <circle cx="7" cy="7" r="5" />
            <path d="M11 11l3 3" />
          </svg>
          <input
            className={styles.searchInput}
            placeholder="Search models…"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          {search && (
            <button className={styles.searchClear} onClick={() => setSearch('')}>×</button>
          )}
        </div>
      </div>

      {/* ── Model Grid ── */}
      <div className={styles.grid}>
        {filtered.length === 0 ? (
          <div className={styles.empty}>
            <span>No models match "{search}"</span>
          </div>
        ) : (
          Array.from(families.entries()).map(([familyKey, models]) => (
            <React.Fragment key={familyKey}>
              {/* Family header */}
              <div className={styles.familyHeader}>
                <ModelIcon family={models[0].family} provider={models[0].provider} modelId={models[0].id} size={15} darkMode={darkMode} />
                <span className={styles.familyName}>{models[0].family}</span>
                <span className={styles.familyProvider}>{models[0].providerLabel}</span>
              </div>

              {/* Model cards */}
              {models.map(m => {
                const isSelected = selectedModelId === m.id;
                return (
                  <div
                    key={m.id}
                    className={`${styles.card} ${isSelected ? styles.cardSelected : ''} ${m.recommended ? styles.cardRecommended : ''}`}
                    onClick={() => handleSelect(m)}
                  >
                    {/* Top row: name + badges */}
                    <div className={styles.cardHeader}>
                      <ModelIcon family={m.family} provider={m.provider} modelId={m.id} size={18} darkMode={darkMode} />
                      <span className={styles.cardName}>{m.name}</span>
                      <div className={styles.cardBadges}>
                        {m.recommended && (
                          <span className={styles.recommendedBadge}>
                            <svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor"><path d="M8 1l2.2 4.5 5 .7-3.6 3.5.8 5L8 12.4 3.6 14.7l.8-5L.8 6.2l5-.7z" /></svg>
                            Recommended
                          </span>
                        )}
                        {m.tags.includes('legacy') && (
                          <span className={styles.legacyBadge}>Legacy</span>
                        )}
                        {m.tags.includes('open-source') && (
                          <span className={styles.openSourceBadge}>Open Source</span>
                        )}
                      </div>
                    </div>

                    {/* Description */}
                    <p className={styles.cardDesc}>{m.description}</p>

                    {/* Specs row */}
                    <div className={styles.cardSpecs}>
                      <div className={styles.specItem}>
                        <span className={styles.specLabel}>Params</span>
                        <span className={styles.specValue}>{m.params}</span>
                      </div>
                      <div className={styles.specItem}>
                        <span className={styles.specLabel}>Context</span>
                        <span className={styles.specValue}>{m.contextWindow}</span>
                      </div>
                      <div className={styles.specItem}>
                        <span className={styles.specLabel}>SFT Cost</span>
                        <span className={styles.specValue}>{m.sftCost}</span>
                      </div>
                      <div className={styles.specItem}>
                        <span className={styles.specLabel}>Inference</span>
                        <span className={styles.specValue}>{m.inferenceCost}</span>
                      </div>
                    </div>

                    {/* Tags */}
                    <div className={styles.cardTags}>
                      {m.tags.filter(t => t !== 'legacy' && t !== 'open-source').map(tag => {
                        const c = tagColor(tag);
                        return (
                          <span key={tag} className={styles.tag} style={{ background: c.bg, color: c.fg }}>
                            {tag}
                          </span>
                        );
                      })}
                    </div>

                    {/* Selection indicator */}
                    <div className={styles.cardCheck}>
                      {isSelected ? (
                        <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                          <circle cx="9" cy="9" r="8" fill="var(--ws-accent)" stroke="var(--ws-accent)" strokeWidth="1.5" />
                          <path d="M5.5 9l2.5 2.5 4.5-5" stroke="white" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      ) : (
                        <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                          <circle cx="9" cy="9" r="8" stroke="var(--ws-border)" strokeWidth="1.5" />
                        </svg>
                      )}
                    </div>
                  </div>
                );
              })}
            </React.Fragment>
          ))
        )}
      </div>

      {/* ── Selection summary ── */}
      {selectedModelId && (() => {
        const sel = MODEL_CATALOG.find(m => m.id === selectedModelId);
        return (
          <div className={styles.selectionBar}>
            {sel && <ModelIcon family={sel.family} provider={sel.provider} modelId={sel.id} size={16} darkMode={darkMode} />}
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="var(--ws-accent)" strokeWidth="1.5">
              <circle cx="8" cy="8" r="6" />
              <path d="M5 8l2 2 4-4" />
            </svg>
            <span className={styles.selectionText}>
              {sel?.name || selectedModelId}
            </span>
            <span className={styles.selectionProvider}>
              {sel?.providerLabel}
            </span>
          </div>
        );
      })()}
    </div>
  );
}
