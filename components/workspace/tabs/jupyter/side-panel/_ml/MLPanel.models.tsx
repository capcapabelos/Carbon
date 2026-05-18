// components/workspace/tabs/jupyter/side-panel/_ml/MLPanel.models.tsx
//
// Zone 2: Models in Workspace — compact model cards with expand-
// on-click for contextual actions.
//
// Each collapsed card shows: name, framework chip, alias badges
// (production / staging / custom).
//
// Expanded card actions:
//   • Insert predict snippet → sendSnippetToActiveCell
//   • Show archived toggle

'use client';

import React, { useState, useCallback } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { useMLModels, type MLModel } from './hooks/useMLModels';
import { type HubBridge } from './hooks/useHubBridge';
import sp from '../sidePanel.module.css';

// ─────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────

const FRAMEWORK_LABELS: Record<string, string> = {
  sklearn: 'scikit-learn',
  pytorch: 'PyTorch',
  xgboost: 'XGBoost',
  custom: 'Custom',
};

function buildPredictSnippet(modelName: string, alias: string): string {
  return [
    'import node.ml as ml',
    '',
    `model = ml.Model.get('${modelName}', alias='${alias}')`,
    '# TODO: replace with your feature dict / dataframe',
    "prediction = model.predict({'feature': value})",
    'print(prediction)',
  ].join('\n');
}

// ─────────────────────────────────────────────────────────────────
// Alias badge
// ─────────────────────────────────────────────────────────────────

function AliasBadge({ alias }: { alias: string }) {
  const colors: Record<string, { bg: string; text: string }> = {
    production: { bg: 'rgba(34,197,94,0.15)',  text: '#22c55e' },
    staging:    { bg: 'rgba(245,158,11,0.15)', text: '#f59e0b' },
  };
  const c = colors[alias] ?? { bg: 'rgba(124,111,247,0.15)', text: '#7C6FF7' };
  return (
    <span
      style={{
        fontSize: 10,
        fontWeight: 600,
        padding: '1px 6px',
        borderRadius: 4,
        backgroundColor: c.bg,
        color: c.text,
        flexShrink: 0,
      }}
    >
      {alias}
    </span>
  );
}

// ─────────────────────────────────────────────────────────────────
// Expanded card
// ─────────────────────────────────────────────────────────────────

function ExpandedModelCard({
  model,
  bridge,
  onCollapse,
}: {
  model: MLModel;
  bridge: HubBridge;
  onCollapse: () => void;
}) {
  const [snippetStatus, setSnippetStatus] = useState<'idle' | 'sent' | 'error'>('idle');
  const primaryAlias = model.aliases[0]?.alias ?? 'production';

  const handleInsertSnippet = useCallback(async () => {
    const snippet = buildPredictSnippet(model.name, primaryAlias);
    try {
      await bridge.sendSnippetToActiveCell(snippet);
      setSnippetStatus('sent');
      setTimeout(() => setSnippetStatus('idle'), 2000);
    } catch {
      setSnippetStatus('error');
      setTimeout(() => setSnippetStatus('idle'), 3000);
    }
  }, [model.name, primaryAlias, bridge]);

  return (
    <div className={sp.expRoot}>
      {/* Title */}
      <div className={sp.expTitleRow}>
        <span className={sp.expTitle} title={model.name}>
          {model.name}
        </span>
        {model.frameworkHint && (
          <span
            style={{
              fontSize: 10,
              fontWeight: 500,
              color: 'var(--ws-text-secondary)',
              background: 'rgba(255,255,255,0.06)',
              borderRadius: 4,
              padding: '1px 5px',
              flexShrink: 0,
            }}
          >
            {FRAMEWORK_LABELS[model.frameworkHint] ?? model.frameworkHint}
          </span>
        )}
      </div>

      {/* Aliases */}
      {model.aliases.length > 0 && (
        <div style={{ display: 'flex', gap: 4, padding: '4px 12px 0', flexWrap: 'wrap' }}>
          {model.aliases.map((a) => (
            <AliasBadge key={a.alias} alias={a.alias} />
          ))}
        </div>
      )}

      {/* Actions */}
      <div className={sp.expSection}>
        <button
          type="button"
          className={sp.expCodeIconBtn}
          style={{
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            padding: '6px 10px',
            fontSize: 12,
            fontWeight: 500,
            borderRadius: 6,
            border: '1px solid rgba(124,111,247,0.3)',
            background: 'rgba(124,111,247,0.08)',
            color: snippetStatus === 'error'
              ? 'var(--ws-accent-error, #ef4444)'
              : 'var(--ws-text)',
            cursor: bridge.ready ? 'pointer' : 'not-allowed',
            opacity: bridge.ready ? 1 : 0.5,
          }}
          onClick={handleInsertSnippet}
          disabled={!bridge.ready || snippetStatus !== 'idle'}
          title={bridge.ready ? undefined : 'Start your kernel first'}
        >
          {snippetStatus === 'sent'
            ? '✓ Snippet inserted'
            : snippetStatus === 'error'
            ? 'No open notebook'
            : '⟨/⟩ Insert predict snippet'}
        </button>
      </div>

      {/* Collapse footer */}
      <button type="button" className={sp.expFooter} onClick={onCollapse}>
        Collapse <ChevronUp size={14} />
      </button>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// Section
// ─────────────────────────────────────────────────────────────────

interface ModelsSectionProps {
  workspaceId: string;
  bridge: HubBridge;
  watchPublishedVersionId?: string | null;
}

export function ModelsSection({ workspaceId, bridge, watchPublishedVersionId }: ModelsSectionProps) {
  const [showArchived, setShowArchived] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const { models, isLoading, isError } = useMLModels(workspaceId, {
    includeArchived: showArchived,
    watchPublishedVersionId,
  });

  const toggle = useCallback((id: string) => {
    setExpandedId((prev) => (prev === id ? null : id));
  }, []);

  return (
    <section style={{ borderTop: '1px solid rgba(255,255,255,0.06)', marginTop: 4 }}>
      {/* Section header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '8px 12px 4px',
        }}
      >
        <span
          style={{
            fontSize: 11,
            fontWeight: 600,
            textTransform: 'uppercase',
            letterSpacing: '0.06em',
            color: 'var(--ws-text-secondary)',
          }}
        >
          Models{models.length > 0 ? ` (${models.length})` : ''}
        </span>
        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            fontSize: 11,
            fontWeight: 500,
            color: 'var(--ws-text-secondary)',
            cursor: 'pointer',
            userSelect: 'none',
          }}
        >
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => setShowArchived(e.target.checked)}
            style={{ accentColor: 'var(--ws-accent-primary)' }}
          />
          Archived
        </label>
      </div>

      {/* Content */}
      {isLoading && <div className={sp.statusRow}>Loading models…</div>}
      {isError && <div className={sp.statusRowError}>Couldn&apos;t load models</div>}
      {!isLoading && !isError && models.length === 0 && (
        <div className={sp.statusRow} style={{ fontSize: 12 }}>
          No models yet — train and publish your first one.
        </div>
      )}

      {!isLoading && (
        <div className={sp.list}>
          {models.map((model) =>
            expandedId === model.id ? (
              <ExpandedModelCard
                key={model.id}
                model={model}
                bridge={bridge}
                onCollapse={() => setExpandedId(null)}
              />
            ) : (
              <div key={model.id} className={sp.item}>
                <button
                  type="button"
                  className={sp.itemRow}
                  onClick={() => toggle(model.id)}
                  aria-expanded={expandedId === model.id}
                >
                  <div className={sp.itemMain}>
                    <span className={sp.itemLabel} title={model.name}>
                      {model.name}
                    </span>
                    <span className={sp.itemMeta}>
                      {model.frameworkHint
                        ? FRAMEWORK_LABELS[model.frameworkHint] ?? model.frameworkHint
                        : 'Model'}
                      {model.aliases.length > 0 && (
                        <> · {model.aliases.map((a) => a.alias).join(', ')}</>
                      )}
                    </span>
                  </div>
                  <ChevronDown size={14} style={{ color: 'var(--ws-text-secondary)', flexShrink: 0 }} />
                </button>
              </div>
            ),
          )}
        </div>
      )}
    </section>
  );
}
