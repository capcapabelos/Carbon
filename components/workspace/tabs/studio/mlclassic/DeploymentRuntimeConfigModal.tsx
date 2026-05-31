'use client';

// components/workspace/tabs/studio/mlclassic/DeploymentRuntimeConfigModal.tsx
//
// Foundry-parity "Runtime configuration" modal opened from the Live
// deployment tab's "Start deployment" CTA. Only the Scaling section is
// exposed — Resources (cpu/memory/threads/gpu) are advisory under the
// current single-runner serving and were intentionally omitted per UX
// decision (see project_ml_subsystem_progress + this turn's review).
//
// The submitted payload becomes the `resources` JSONB column on the
// alias row via POST /api/ml/models/<name>/deploy.

import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import s from './mlModelWizard.module.css';

export interface DeploymentRuntimeConfig {
  min_replicas: number;
  max_replicas: number;
}

interface Props {
  /** Render an unstyled empty state while a parent decides what to do
   *  on submit. Setting true blocks both buttons and shows "Starting…"
   *  on the primary CTA. */
  busy?: boolean;
  /** Default values when reopening — useful when re-deploying an alias
   *  that already carries `resources`. */
  initial?: Partial<DeploymentRuntimeConfig>;
  onClose: () => void;
  onStart: (cfg: DeploymentRuntimeConfig) => void | Promise<void>;
}

export const RUNTIME_CONFIG_DEFAULTS: DeploymentRuntimeConfig = {
  min_replicas: 0,
  max_replicas: 2,
};

export const REPLICA_HARD_CAP = 20;

export interface RuntimeConfigValidity {
  minInvalid: boolean;
  maxInvalid: boolean;
  rangeInvalid: boolean;
  invalid: boolean;
}

/** Shared so the modal and the Live-inference wizard's runtime-config
 *  step gate "Start" identically. */
export function validateRuntimeConfig(cfg: DeploymentRuntimeConfig): RuntimeConfigValidity {
  const minInvalid = !Number.isInteger(cfg.min_replicas) || cfg.min_replicas < 0;
  const maxInvalid = !Number.isInteger(cfg.max_replicas) || cfg.max_replicas < 1;
  const rangeInvalid = !minInvalid && !maxInvalid && cfg.max_replicas < cfg.min_replicas;
  return { minInvalid, maxInvalid, rangeInvalid, invalid: minInvalid || maxInvalid || rangeInvalid };
}

export default function DeploymentRuntimeConfigModal({
  busy = false, initial, onClose, onStart,
}: Props) {
  const [minReplicas, setMinReplicas] = useState<number>(
    clampReplicas(initial?.min_replicas ?? RUNTIME_CONFIG_DEFAULTS.min_replicas),
  );
  const [maxReplicas, setMaxReplicas] = useState<number>(
    clampReplicas(initial?.max_replicas ?? RUNTIME_CONFIG_DEFAULTS.max_replicas),
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, busy]);

  const { minInvalid, maxInvalid, rangeInvalid, invalid } = validateRuntimeConfig({
    min_replicas: minReplicas,
    max_replicas: maxReplicas,
  });

  const handleStart = useCallback(() => {
    if (invalid) return;
    onStart({ min_replicas: minReplicas, max_replicas: maxReplicas });
  }, [invalid, onStart, minReplicas, maxReplicas]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={s.reviewModalOverlay}
      onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}
    >
      <div
        className={s.promoteModalCard}
        role="dialog"
        aria-modal="true"
        aria-labelledby="runtime-cfg-title"
      >

        <div className={s.promoteModalHeader}>
          <h3 id="runtime-cfg-title" className={s.promoteModalTitle}>
            Runtime configuration
          </h3>
          <button
            type="button"
            className={s.promoteModalCloseBtn}
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
          >
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </button>
        </div>

        <div className={s.promoteModalBody}>
          <div style={styleSection}>
            <h4 style={styleSectionTitle}>Scaling</h4>
            <p style={styleSectionLead}>Specify the range of replicas to deploy.</p>

            <div style={styleFieldRow}>
              <FieldNumber
                label="Minimum"
                value={minReplicas}
                onChange={setMinReplicas}
                min={0}
                max={REPLICA_HARD_CAP}
                invalid={minInvalid || rangeInvalid}
                disabled={busy}
              />
              <FieldNumber
                label="Maximum"
                value={maxReplicas}
                onChange={setMaxReplicas}
                min={1}
                max={REPLICA_HARD_CAP}
                invalid={maxInvalid || rangeInvalid}
                disabled={busy}
              />
            </div>

            {rangeInvalid && (
              <p style={styleError}>Maximum must be ≥ Minimum.</p>
            )}
          </div>
        </div>

        <div className={s.promoteModalFooter}>
          <button
            type="button"
            className={s.reviewModalCancelBtn}
            onClick={onClose}
            disabled={busy}
          >
            Back
          </button>
          <button
            type="button"
            className={s.reviewModalConfirmBtn}
            onClick={handleStart}
            disabled={busy || invalid}
          >
            {busy ? 'Starting…' : 'Start'}
          </button>
        </div>

      </div>
    </div>,
    document.body,
  );
}

export function clampReplicas(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(REPLICA_HARD_CAP, Math.floor(n)));
}

// ─────────────────────────────────────────────────────────────────
// FieldNumber — labelled number input matching the screenshot's
// vertical spinner-input pair. Native input[type=number] already
// supplies the up/down chevrons on every supported browser, so we
// don't ship custom buttons.
// ─────────────────────────────────────────────────────────────────

interface FieldNumberProps {
  label: string;
  value: number;
  onChange: (n: number) => void;
  min: number;
  max: number;
  invalid?: boolean;
  disabled?: boolean;
}

function FieldNumber({
  label, value, onChange, min, max, invalid, disabled,
}: FieldNumberProps) {
  return (
    <label style={styleFieldLabel}>
      <span style={styleFieldLabelText}>{label}</span>
      <input
        type="number"
        value={Number.isFinite(value) ? value : ''}
        min={min}
        max={max}
        step={1}
        disabled={disabled}
        onChange={(e) => {
          const raw = e.target.value;
          if (raw === '') { onChange(NaN); return; }
          const n = Number(raw);
          if (Number.isFinite(n)) onChange(Math.floor(n));
        }}
        style={{
          ...styleNumberInput,
          borderColor: invalid ? 'var(--ws-accent-error)' : 'var(--ws-border-strong)',
        }}
      />
    </label>
  );
}

// ─────────────────────────────────────────────────────────────────
// Inline styles (kept local — modal is self-contained)
// ─────────────────────────────────────────────────────────────────

const styleSection: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
};

const styleSectionTitle: React.CSSProperties = {
  margin: 0,
  fontSize: 14,
  fontWeight: 600,
  color: 'var(--ws-text)',
};

const styleSectionLead: React.CSSProperties = {
  margin: 0,
  fontSize: 12.5,
  color: 'var(--ws-text-secondary)',
};

const styleFieldRow: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '1fr 1fr',
  gap: 16,
  marginTop: 6,
};

const styleFieldLabel: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
};

const styleFieldLabelText: React.CSSProperties = {
  fontSize: 12,
  color: 'var(--ws-text)',
  fontWeight: 500,
};

const styleNumberInput: React.CSSProperties = {
  width: '100%',
  height: 32,
  padding: '4px 8px',
  fontSize: 13,
  border: '1px solid var(--ws-border-strong)',
  borderRadius: 4,
  background: 'var(--ws-bg-elevated)',
  color: 'var(--ws-text)',
  boxSizing: 'border-box',
};

const styleError: React.CSSProperties = {
  margin: '4px 0 0',
  fontSize: 12,
  color: 'var(--ws-accent-error)',
};
