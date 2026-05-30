'use client';

// components/workspace/tabs/studio/mlclassic/LiveInferencePanel.tsx
//
// Phase 5.3 — Live Inference playground.
//
// What it does:
//   - Lets the user pick an active alias on this model.
//   - Renders an input JSON editor pre-templated with the standard
//     `{ "instances": [{}] }` shape the predict endpoint expects.
//   - POSTs to `/api/ml/predict/<modelName>@<alias>` and shows the
//     response (or error) below.
//
// Why no schema-driven template:
//   - The predict endpoint validates instances against the version's
//     stored schema_inputs. Generating a perfect template would
//     require fetching the version row + walking schema_input columns,
//     and even then the user often wants to override values manually.
//   - The empty `{}` template + the API's clear error messages
//     (SCHEMA_MISMATCH with the offending field) is faster to ship
//     and arguably better UX than a "magic" filled template that
//     hides what the model wants.
//   - Phase 5.x can extend this with a "fill template" button that
//     fetches the version + injects default values per type.

import React, { useMemo, useState } from 'react';
import type { ModelAlias } from '@/lib/ml/registry';
import s from './mlModelWizard.module.css';

// ─────────────────────────────────────────────────────────────────
// Props
// ─────────────────────────────────────────────────────────────────

interface Props {
  modelName: string;
  aliases: ModelAlias[];
}

const DEFAULT_INPUT_TEXT = `{
  "instances": [
    {}
  ]
}`;

// ─────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────

export default function LiveInferencePanel({ modelName, aliases }: Props) {
  const [selectedAlias, setSelectedAlias] = useState<string>(() => aliases[0]?.alias ?? '');
  const [inputText, setInputText] = useState<string>(DEFAULT_INPUT_TEXT);
  const [isRunning, setIsRunning] = useState(false);
  const [output, setOutput] = useState<unknown>(null);
  const [error, setError] = useState<string | null>(null);

  // Keep the selection valid if the alias list shrinks (e.g. user
  // removed the picked alias from the table above).
  const aliasNames = useMemo(() => aliases.map((a) => a.alias), [aliases]);
  React.useEffect(() => {
    if (selectedAlias && !aliasNames.includes(selectedAlias)) {
      setSelectedAlias(aliasNames[0] ?? '');
    }
  }, [aliasNames, selectedAlias]);

  const handleRun = async () => {
    setError(null);
    setOutput(null);
    if (!selectedAlias) {
      setError('No alias selected.');
      return;
    }
    let body: unknown;
    try {
      body = JSON.parse(inputText);
    } catch (err) {
      setError(`Invalid JSON: ${err instanceof Error ? err.message : 'parse failed'}`);
      return;
    }
    setIsRunning(true);
    try {
      const res = await fetch(
        `/api/ml/predict/${encodeURIComponent(`${modelName}@${selectedAlias}`)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
      );
      const text = await res.text();
      let parsed: unknown = text;
      try { parsed = JSON.parse(text); } catch { /* keep raw text */ }
      if (!res.ok) {
        const errBody = parsed as any;
        setError(
          errBody?.message
            ?? errBody?.error
            ?? `Predict failed (HTTP ${res.status})`,
        );
        setOutput(parsed);
        return;
      }
      setOutput(parsed);
    } catch (err: any) {
      setError(`Network error: ${err?.message ?? 'unknown'}`);
    } finally {
      setIsRunning(false);
    }
  };

  const handleReset = () => {
    setInputText(DEFAULT_INPUT_TEXT);
    setOutput(null);
    setError(null);
  };

  return (
    <section className={s.overviewRunsSection}>
      <div className={s.overviewRunsHeader}>
        <h3 className={s.overviewRunsTitle}>Live inference</h3>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <label htmlFor="live-inference-alias" style={{ fontSize: 12, color: 'var(--ws-text-secondary)' }}>
            Alias
          </label>
          <select
            id="live-inference-alias"
            value={selectedAlias}
            onChange={(e) => setSelectedAlias(e.target.value)}
            disabled={aliases.length === 0}
            style={{
              fontSize: 12,
              padding: '4px 8px',
              border: '1px solid var(--ws-border-light)',
              borderRadius: 4,
              background: 'var(--ws-bg-elevated)',
            }}
          >
            {aliases.length === 0 ? (
              <option value="">(no aliases)</option>
            ) : (
              aliases.map((a) => (
                <option key={a.alias} value={a.alias}>@{a.alias}</option>
              ))
            )}
          </select>
        </div>
      </div>

      <div style={{ padding: 16, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        {/* ── Input ── */}
        <div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ws-text-secondary)' }}>INPUT</span>
            <button
              type="button"
              onClick={handleReset}
              style={{
                fontSize: 11, padding: '2px 8px',
                background: 'transparent', color: 'var(--ws-text-secondary)',
                border: '1px solid var(--ws-border-light)', borderRadius: 4,
                cursor: 'pointer',
              }}
            >
              Reset
            </button>
          </div>
          <textarea
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            spellCheck={false}
            style={{
              width: '100%',
              minHeight: 220,
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              fontSize: 12.5,
              padding: 10,
              border: '1px solid var(--ws-border-light)',
              borderRadius: 4,
              background: 'var(--ws-bg-subtle)',
              color: 'var(--ws-text)',
              resize: 'vertical',
            }}
          />
          <div style={{ marginTop: 8 }}>
            <button
              type="button"
              onClick={handleRun}
              disabled={isRunning || aliases.length === 0}
              style={{
                fontSize: 13,
                fontWeight: 500,
                padding: '6px 14px',
                background: 'var(--ws-accent-primary)',
                color: 'var(--ws-text-on-accent)',
                border: '1px solid var(--ws-accent-primary)',
                borderRadius: 4,
                cursor: isRunning ? 'wait' : 'pointer',
                opacity: aliases.length === 0 ? 0.5 : 1,
              }}
            >
              {isRunning ? 'Running…' : '▶ Run'}
            </button>
          </div>
        </div>

        {/* ── Output ── */}
        <div>
          <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ws-text-secondary)', marginBottom: 6 }}>OUTPUT</div>
          {error && (
            <div
              style={{
                fontSize: 12,
                padding: 10,
                background: 'var(--ws-accent-error-soft)',
                border: '1px solid var(--ws-accent-error-border)',
                borderRadius: 4,
                color: 'var(--ws-accent-error)',
                marginBottom: 8,
              }}
            >
              <strong>Error:</strong> {error}
            </div>
          )}
          <pre
            style={{
              minHeight: 220,
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              fontSize: 12.5,
              padding: 10,
              border: '1px solid var(--ws-border-light)',
              borderRadius: 4,
              background: 'var(--ws-bg-subtle)',
              color: 'var(--ws-text)',
              margin: 0,
              overflow: 'auto',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
            }}
          >
            {output == null && !error
              ? <span style={{ color: 'var(--ws-text-tertiary)' }}>Run a query to see the response.</span>
              : typeof output === 'string'
                ? output
                : JSON.stringify(output, null, 2)}
          </pre>
        </div>
      </div>
    </section>
  );
}
