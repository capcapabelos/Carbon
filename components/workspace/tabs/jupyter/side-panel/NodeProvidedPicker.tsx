// components/workspace/tabs/jupyter/side-panel/NodeProvidedPicker.tsx
//
// NodeProvidedPicker — full-fat 2-column popover anchored under the
// "Import ↓" link in the Node-provided models section. Calques
// Foundry's mock:
//
//   ┌──────────────────────┬───────────────────────────────┐
//   │  🔍 Search           │  [provider] Model name  ↗     │
//   │  ── Recommended ──   │                               │
//   │  • model A           │  Class · Cost · Speed (chips) │
//   │  • model B (selected)│                               │
//   │  • model C           │  Context / output / caps      │
//   │  ⋮                   │                               │
//   │                      │  Similar models ▾             │
//   └──────────────────────┴───────────────────────────────┘
//
// Catalogue is a static fixture for now (cosmetic). When the real
// foundation-model registry ships, swap CATALOG for an API hook and
// keep this component as-is.

'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import s from './mlPanel.module.css';

// ─────────────────────────────────────────────────────────────────
// Catalogue (cosmetic fixture)
// ─────────────────────────────────────────────────────────────────

type Provider = 'openai' | 'xai' | 'anthropic' | 'google';

interface NodeModel {
  id: string;
  name: string;
  provider: Provider;
  providerLabel: string;
  contextShort: string;       // shown in list — e.g. "1.1M"
  capabilities: string;       // shown in list — e.g. "Text, Vision"
  modelClass: 'Lightweight' | 'Mid' | 'Large';
  cost: 'Low' | 'Mid' | 'High';
  speed: 'Low' | 'Mid' | 'High';
  contextWindow: string;      // detail — "400K tokens"
  maxOutputTokens: string;    // detail — "128K tokens"
  rateLimits: string;         // detail — "1M TPM, 1K RPM"
  similar: string[];          // model IDs for similar-models section
}

const CATALOG: NodeModel[] = [
  {
    id: 'gpt-5-4',
    name: 'GPT-5.4',
    provider: 'openai', providerLabel: 'OpenAI',
    contextShort: '1.1M', capabilities: 'Text, Vision',
    modelClass: 'Large', cost: 'High', speed: 'Mid',
    contextWindow: '1.1M tokens', maxOutputTokens: '256K tokens',
    rateLimits: '500K TPM, 500 RPM',
    similar: ['claude-sonnet-4-6', 'gemini-3-flash'],
  },
  {
    id: 'gpt-5-4-mini',
    name: 'GPT-5.4 mini',
    provider: 'openai', providerLabel: 'OpenAI',
    contextShort: '400K', capabilities: 'Text, Vision',
    modelClass: 'Mid', cost: 'Mid', speed: 'High',
    contextWindow: '400K tokens', maxOutputTokens: '128K tokens',
    rateLimits: '1M TPM, 1K RPM',
    similar: ['claude-haiku-4-5', 'gemini-3-flash'],
  },
  {
    id: 'gpt-5-4-nano',
    name: 'GPT-5.4 nano',
    provider: 'openai', providerLabel: 'OpenAI',
    contextShort: '400K', capabilities: 'Text, Vision',
    modelClass: 'Lightweight', cost: 'Low', speed: 'High',
    contextWindow: '400K tokens', maxOutputTokens: '128K tokens',
    rateLimits: '1M TPM, 1K RPM',
    similar: ['claude-haiku-4-5', 'gemini-3-flash', 'gemini-3-1-flash-lite'],
  },
  {
    id: 'gpt-5-3-codex',
    name: 'GPT-5.3 Codex',
    provider: 'openai', providerLabel: 'OpenAI',
    contextShort: '400K', capabilities: 'Text, Vision',
    modelClass: 'Mid', cost: 'Mid', speed: 'Mid',
    contextWindow: '400K tokens', maxOutputTokens: '128K tokens',
    rateLimits: '500K TPM, 500 RPM',
    similar: ['claude-sonnet-4-6'],
  },
  {
    id: 'grok-4-3',
    name: 'Grok 4.3',
    provider: 'xai', providerLabel: 'xAI',
    contextShort: '1M', capabilities: 'Text, Vision',
    modelClass: 'Large', cost: 'Mid', speed: 'Mid',
    contextWindow: '1M tokens', maxOutputTokens: '128K tokens',
    rateLimits: '500K TPM, 500 RPM',
    similar: ['claude-sonnet-4-6', 'gpt-5-4'],
  },
  {
    id: 'grok-420-non-reasoning',
    name: 'Grok 420 Non-Reasoning Mode',
    provider: 'xai', providerLabel: 'xAI',
    contextShort: '2M', capabilities: 'Text, Vision',
    modelClass: 'Large', cost: 'High', speed: 'Low',
    contextWindow: '2M tokens', maxOutputTokens: '128K tokens',
    rateLimits: '200K TPM, 200 RPM',
    similar: ['gpt-5-4', 'claude-sonnet-4-6'],
  },
  {
    id: 'claude-sonnet-4-6',
    name: 'Claude Sonnet 4.6',
    provider: 'anthropic', providerLabel: 'Anthropic',
    contextShort: '1M', capabilities: 'Text, Vision',
    modelClass: 'Mid', cost: 'Mid', speed: 'Mid',
    contextWindow: '1M tokens', maxOutputTokens: '64K tokens',
    rateLimits: '400K TPM, 400 RPM',
    similar: ['gpt-5-4', 'gemini-3-flash'],
  },
  {
    id: 'claude-haiku-4-5',
    name: 'Claude Haiku 4.5',
    provider: 'anthropic', providerLabel: 'Anthropic',
    contextShort: '200K', capabilities: 'Text, Vision',
    modelClass: 'Lightweight', cost: 'Low', speed: 'High',
    contextWindow: '200K tokens', maxOutputTokens: '64K tokens',
    rateLimits: '1M TPM, 1K RPM',
    similar: ['gpt-5-4-nano', 'gemini-3-1-flash-lite'],
  },
  {
    id: 'gemini-3-flash',
    name: 'Gemini 3 Flash (Preview)',
    provider: 'google', providerLabel: 'Google',
    contextShort: '2M', capabilities: 'Text, Vision',
    modelClass: 'Mid', cost: 'Low', speed: 'High',
    contextWindow: '2M tokens', maxOutputTokens: '64K tokens',
    rateLimits: '1M TPM, 1K RPM',
    similar: ['gpt-5-4-mini', 'claude-haiku-4-5'],
  },
  {
    id: 'gemini-3-1-flash-lite',
    name: 'Gemini 3.1 Flash Lite',
    provider: 'google', providerLabel: 'Google',
    contextShort: '1M', capabilities: 'Text, Vision',
    modelClass: 'Lightweight', cost: 'Low', speed: 'High',
    contextWindow: '1M tokens', maxOutputTokens: '32K tokens',
    rateLimits: '2M TPM, 2K RPM',
    similar: ['gpt-5-4-nano', 'claude-haiku-4-5'],
  },
];

const SIMILAR_REASONS: Record<string, string> = {
  'claude-haiku-4-5': 'Smaller context window, Similar cost',
  'gemini-3-flash': 'Larger context window, Similar cost',
  'gemini-3-1-flash-lite': 'Larger context window, Lower cost',
  'gpt-5-4-mini': 'Larger context window, Similar cost',
  'gpt-5-4-nano': 'Similar context window, Lower cost',
  'claude-sonnet-4-6': 'Larger context window, Higher cost',
  'gpt-5-4': 'Larger context window, Higher cost',
};

// Tighter dimensions — the original 720×480 dominated the screen
// when triggered from the narrow sidebar. 560×420 is generous enough
// for the catalogue + detail panes without overwhelming.
const PICKER_WIDTH = 560;
const PICKER_HEIGHT = 420;
const GUTTER = 12;

interface Props {
  anchorRect: DOMRect;
  onConfirm: (model: NodeModel) => void;
  onClose: () => void;
}

export default function NodeProvidedPicker({ anchorRect, onConfirm, onClose }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string>('gpt-5-4-nano');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current) return;
      if (!rootRef.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return CATALOG;
    return CATALOG.filter((m) =>
      m.name.toLowerCase().includes(q) || m.providerLabel.toLowerCase().includes(q),
    );
  }, [query]);

  const selected = useMemo(
    () => CATALOG.find((m) => m.id === selectedId) ?? CATALOG[0],
    [selectedId],
  );

  if (typeof document === 'undefined') return null;

  // Position: anchor the picker's left edge to the trigger's left so
  // it visually "grows out of" the Import link into the notebook
  // content area (the natural direction from a left-docked sidebar
  // trigger). Clamp into viewport so the picker stays visible on
  // narrow screens.
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const desiredLeft = anchorRect.left;
  const left = Math.min(Math.max(GUTTER, desiredLeft), vw - PICKER_WIDTH - GUTTER);
  const desiredTop = anchorRect.bottom + 6;
  const top = Math.min(desiredTop, vh - PICKER_HEIGHT - GUTTER);

  return createPortal(
    <div
      ref={rootRef}
      className={s.npPicker}
      style={{ top, left, width: PICKER_WIDTH, height: PICKER_HEIGHT }}
      role="dialog"
      aria-label="Import Node-provided model"
    >
      {/* ── Left: search + list ── */}
      <aside className={s.npList}>
        <div className={s.npSearch}>
          <SearchIcon />
          <input
            type="text"
            placeholder="Search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus
          />
        </div>

        <div className={s.npListBody}>
          <div className={s.npGroupLabel}>Recommended</div>
          {filtered.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`${s.npListItem} ${m.id === selectedId ? s.npListItemActive : ''}`}
              onClick={() => setSelectedId(m.id)}
            >
              <ProviderIcon provider={m.provider} />
              <div className={s.npListItemText}>
                <span className={s.npListItemName}>{m.name}</span>
                <span className={s.npListItemMeta}>
                  {m.contextShort} <span className={s.npDot}>•</span> {m.capabilities}
                </span>
              </div>
            </button>
          ))}
          {filtered.length === 0 && (
            <div className={s.npListEmpty}>No models match &ldquo;{query}&rdquo;</div>
          )}
        </div>
      </aside>

      {/* ── Right: selected detail ── */}
      <section className={s.npDetail}>
        <header className={s.npDetailHeader}>
          <ProviderIcon provider={selected.provider} size={28} />
          <div className={s.npDetailHeaderText}>
            <span className={s.npDetailName}>{selected.name}</span>
            <span className={s.npDetailProvider}>{selected.providerLabel}</span>
          </div>
          <button
            type="button"
            className={s.npDetailLink}
            onClick={() => onConfirm(selected)}
            aria-label={`Import ${selected.name}`}
            title="Import this model"
          >
            <ArrowUpRightIcon />
          </button>
        </header>

        <div className={s.npChipGrid}>
          <ChipColumn label="Model Class" value={selected.modelClass} />
          <ChipColumn label="Cost" value={selected.cost} />
          <ChipColumn label="Speed" value={selected.speed} />
        </div>

        <div className={s.npPropList}>
          <PropRow label="Context window" value={selected.contextWindow} />
          <PropRow label="Max output tokens" value={selected.maxOutputTokens} />
          <PropRow label="Capability" value={selected.capabilities} />
          <PropRow label="Rate limits" value={selected.rateLimits} />
        </div>

        <div className={s.npSimilar}>
          <h4 className={s.npSimilarTitle}>Similar models</h4>
          <div className={s.npSimilarList}>
            {selected.similar.map((simId) => {
              const sim = CATALOG.find((m) => m.id === simId);
              if (!sim) return null;
              return (
                <button
                  key={sim.id}
                  type="button"
                  className={s.npSimilarItem}
                  onClick={() => setSelectedId(sim.id)}
                >
                  <ProviderIcon provider={sim.provider} />
                  <div className={s.npSimilarText}>
                    <span className={s.npSimilarName}>{sim.name}</span>
                    <span className={s.npSimilarReason}>
                      {SIMILAR_REASONS[sim.id] ?? `${sim.contextShort} context`}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </section>
    </div>,
    document.body,
  );
}


// ─────────────────────────────────────────────────────────────────
// Small bits
// ─────────────────────────────────────────────────────────────────

function ChipColumn({ label, value }: { label: string; value: string }) {
  return (
    <div className={s.npChipCol}>
      <span className={s.npChipLabel}>{label}</span>
      <span className={s.npChip}>{value}</span>
    </div>
  );
}

function PropRow({ label, value }: { label: string; value: string }) {
  return (
    <div className={s.npPropRow}>
      <span className={s.npPropLabel}>{label}</span>
      <span className={s.npPropValue}>{value}</span>
    </div>
  );
}

function ProviderIcon({ provider, size = 22 }: { provider: Provider; size?: number }) {
  // Tinted circle + provider letter. Brand-neutral so we don't ship
  // third-party trademarks in our calque.
  const palette: Record<Provider, { bg: string; fg: string; letter: string }> = {
    openai:    { bg: '#10a37f1a', fg: '#10a37f', letter: 'O' },
    xai:       { bg: '#1c21271a', fg: '#1c2127', letter: 'X' },
    anthropic: { bg: '#d97706' + '1a', fg: '#d97706', letter: 'A' },
    google:    { bg: '#4285f41a', fg: '#4285f4', letter: 'G' },
  };
  const p = palette[provider];
  return (
    <span
      className={s.npProvIcon}
      style={{ width: size, height: size, background: p.bg, color: p.fg }}
      aria-hidden="true"
    >
      <span style={{ fontSize: Math.round(size * 0.55) }}>{p.letter}</span>
    </span>
  );
}

function SearchIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.5 10.5L14 14" />
    </svg>
  );
}

function ArrowUpRightIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 11L11 5M6 5h5v5" />
    </svg>
  );
}
