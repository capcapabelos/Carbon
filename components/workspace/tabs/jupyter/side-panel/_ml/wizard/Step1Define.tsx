// components/workspace/tabs/jupyter/side-panel/_ml/wizard/Step1Define.tsx
//
// Step 1 — Define: model name, framework, optional dataset & experiment.
//
// Validation (enforced in useMLWizardState.canAdvance):
//   • modelName: ≥ 2 characters
//   • framework: must be selected
//
// Model name uniqueness is checked asynchronously via
// useMLNameAvailability (debounced 400ms). The availability state
// is purely informational — the user CAN proceed even if the name
// is already taken (they may intentionally add a new version).

'use client';

import React from 'react';
import { ML_FRAMEWORKS, type MLFramework } from './useMLWizardState';
import { useMLNameAvailability } from '../hooks/useMLNameAvailability';
import type { StepProps } from './MLWizard';
import sp from '../../sidePanel.module.css';

// ─────────────────────────────────────────────────────────────────
// Name availability indicator
// ─────────────────────────────────────────────────────────────────

function NameHint({ name, workspaceId }: { name: string; workspaceId: string }) {
  const { state, exists } = useMLNameAvailability(name, workspaceId);

  if (name.trim().length < 2) return null;

  if (state === 'checking') {
    return (
      <span style={{ fontSize: 10, color: 'var(--ws-text-secondary)' }}>
        Checking…
      </span>
    );
  }
  if (state === 'available' && !exists) {
    return (
      <span style={{ fontSize: 10, color: '#22c55e', fontWeight: 500 }}>
        ✓ New model
      </span>
    );
  }
  if (state === 'taken' && exists) {
    return (
      <span style={{ fontSize: 10, color: '#f59e0b', fontWeight: 500 }}>
        ℹ New version will be added to existing model
      </span>
    );
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────
// Framework card button
// ─────────────────────────────────────────────────────────────────

function FrameworkCard({
  value,
  label,
  hint,
  selected,
  onSelect,
}: {
  value: MLFramework;
  label: string;
  hint: string;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-start',
        padding: '8px 10px',
        borderRadius: 6,
        border: selected
          ? '1.5px solid #7C6FF7'
          : '1px solid rgba(255,255,255,0.1)',
        background: selected ? 'rgba(124,111,247,0.12)' : 'rgba(255,255,255,0.03)',
        cursor: 'pointer',
        transition: 'border 0.15s ease, background 0.15s ease',
        textAlign: 'left',
        width: '100%',
      }}
    >
      <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ws-text)' }}>
        {label}
      </span>
      <span style={{ fontSize: 10, color: 'var(--ws-text-secondary)', marginTop: 1 }}>
        {hint}
      </span>
    </button>
  );
}

// ─────────────────────────────────────────────────────────────────
// Step component
// ─────────────────────────────────────────────────────────────────

export default function Step1Define({ fields, update, workspaceId }: StepProps) {
  return (
    <div style={{ padding: '8px 12px', display: 'flex', flexDirection: 'column', gap: 14 }}>

      {/* ── Model name ── */}
      <div>
        <label
          htmlFor="ml-wizard-model-name"
          style={{
            display: 'block',
            fontSize: 11,
            fontWeight: 600,
            color: 'var(--ws-text-secondary)',
            marginBottom: 4,
            textTransform: 'uppercase',
            letterSpacing: '0.06em',
          }}
        >
          Model name *
        </label>
        <input
          id="ml-wizard-model-name"
          type="text"
          value={fields.modelName}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
            update({ modelName: e.target.value, adapterFilePath: '' })
          }
          placeholder="e.g. churn-predictor"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          style={{
            width: '100%',
            padding: '6px 8px',
            fontSize: 12,
            borderRadius: 6,
            border: '1px solid rgba(255,255,255,0.12)',
            background: 'rgba(255,255,255,0.04)',
            color: 'var(--ws-text)',
            outline: 'none',
            boxSizing: 'border-box',
          }}
        />
        <div style={{ marginTop: 3, minHeight: 16 }}>
          <NameHint name={fields.modelName} workspaceId={workspaceId} />
        </div>
      </div>

      {/* ── Framework ── */}
      <div>
        <div
          style={{
            fontSize: 11,
            fontWeight: 600,
            color: 'var(--ws-text-secondary)',
            marginBottom: 6,
            textTransform: 'uppercase',
            letterSpacing: '0.06em',
          }}
        >
          Framework *
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          {ML_FRAMEWORKS.map((fw) => (
            <FrameworkCard
              key={fw.value}
              value={fw.value}
              label={fw.label}
              hint={fw.hint}
              selected={fields.framework === fw.value}
              onSelect={() => update({ framework: fw.value })}
            />
          ))}
        </div>
      </div>

      {/* ── Dataset (optional) ── */}
      <div>
        <label
          htmlFor="ml-wizard-dataset"
          style={{
            display: 'block',
            fontSize: 11,
            fontWeight: 600,
            color: 'var(--ws-text-secondary)',
            marginBottom: 4,
            textTransform: 'uppercase',
            letterSpacing: '0.06em',
          }}
        >
          Dataset <span style={{ fontWeight: 400, textTransform: 'none' }}>(optional)</span>
        </label>
        <input
          id="ml-wizard-dataset"
          type="text"
          value={fields.datasetName}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
            update({ datasetName: e.target.value })
          }
          placeholder="dataset name from registry"
          spellCheck={false}
          style={{
            width: '100%',
            padding: '6px 8px',
            fontSize: 12,
            borderRadius: 6,
            border: '1px solid rgba(255,255,255,0.12)',
            background: 'rgba(255,255,255,0.04)',
            color: 'var(--ws-text)',
            outline: 'none',
            boxSizing: 'border-box',
          }}
        />
      </div>

      {/* ── Experiment (optional) ── */}
      <div>
        <label
          htmlFor="ml-wizard-experiment"
          style={{
            display: 'block',
            fontSize: 11,
            fontWeight: 600,
            color: 'var(--ws-text-secondary)',
            marginBottom: 4,
            textTransform: 'uppercase',
            letterSpacing: '0.06em',
          }}
        >
          Experiment <span style={{ fontWeight: 400, textTransform: 'none' }}>(optional)</span>
        </label>
        <input
          id="ml-wizard-experiment"
          type="text"
          value={fields.experimentName}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
            update({ experimentName: e.target.value })
          }
          placeholder="experiment name for run tracking"
          spellCheck={false}
          style={{
            width: '100%',
            padding: '6px 8px',
            fontSize: 12,
            borderRadius: 6,
            border: '1px solid rgba(255,255,255,0.12)',
            background: 'rgba(255,255,255,0.04)',
            color: 'var(--ws-text)',
            outline: 'none',
            boxSizing: 'border-box',
          }}
        />
      </div>

      <p className={sp.statusRow} style={{ fontSize: 10, margin: 0, padding: 0, textAlign: 'left' }}>
        * Required to advance
      </p>
    </div>
  );
}
