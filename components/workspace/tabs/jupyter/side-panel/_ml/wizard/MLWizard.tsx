// components/workspace/tabs/jupyter/side-panel/_ml/wizard/MLWizard.tsx
//
// MLWizard — wizard shell that orchestrates the 4-step ML workflow.
//
// Renders:
//   • Step indicator (4 numbered dots + connector lines)
//   • The active step component
//   • Back / Next / Cancel / Finish navigation buttons
//
// Step components are lazy-imported so only the active step's code
// is loaded. The wizard shell itself is always lightweight.
//
// Props:
//   notebookId  → forwarded to useMLWizardState for persistence
//   bridge      → forwarded to steps that need kernel operations
//   onClose     → called after cancel() or finish() so MLPanel
//                 unmounts the wizard

'use client';

import React, { Suspense, lazy } from 'react';
import type { HubBridge } from '../hooks/useHubBridge';
import { useMLWizardState, ML_FRAMEWORKS } from './useMLWizardState';
import sp from '../../sidePanel.module.css';

// ─────────────────────────────────────────────────────────────────
// Lazy step imports
// ─────────────────────────────────────────────────────────────────

const Step1Define   = lazy(() => import('./Step1Define'));
const Step2Scaffold = lazy(() => import('./Step2Scaffold'));
const Step3Train    = lazy(() => import('./Step3Train'));
const Step4Publish  = lazy(() => import('./Step4Publish'));

// ─────────────────────────────────────────────────────────────────
// Step metadata
// ─────────────────────────────────────────────────────────────────

const STEPS = [
  { label: 'Define',   shortLabel: '1' },
  { label: 'Scaffold', shortLabel: '2' },
  { label: 'Train',    shortLabel: '3' },
  { label: 'Publish',  shortLabel: '4' },
] as const;

// ─────────────────────────────────────────────────────────────────
// StepIndicator
// ─────────────────────────────────────────────────────────────────

function StepIndicator({ current }: { current: 0 | 1 | 2 | 3 }) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        padding: '12px 16px 8px',
        gap: 0,
      }}
    >
      {STEPS.map((step, idx) => {
        const done    = idx < current;
        const active  = idx === current;
        const isLast  = idx === STEPS.length - 1;

        const dotBg = done
          ? 'var(--ws-accent-primary, #4B83F0)'
          : active
          ? '#7C6FF7'
          : 'rgba(255,255,255,0.08)';

        const dotColor = done || active ? '#fff' : 'var(--ws-text-secondary)';

        return (
          <React.Fragment key={step.label}>
            {/* Dot */}
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 3,
                minWidth: 36,
              }}
            >
              <div
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: '50%',
                  backgroundColor: dotBg,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 10,
                  fontWeight: 700,
                  color: dotColor,
                  flexShrink: 0,
                  transition: 'background-color 0.2s ease',
                }}
              >
                {done ? '✓' : step.shortLabel}
              </div>
              <span
                style={{
                  fontSize: 9,
                  fontWeight: active ? 600 : 400,
                  color: active ? 'var(--ws-text)' : 'var(--ws-text-secondary)',
                  textTransform: 'uppercase',
                  letterSpacing: '0.04em',
                  transition: 'color 0.2s ease',
                }}
              >
                {step.label}
              </span>
            </div>

            {/* Connector line (not after last dot) */}
            {!isLast && (
              <div
                style={{
                  flex: 1,
                  height: 1,
                  marginBottom: 14, // align with dot centre
                  backgroundColor: done
                    ? 'var(--ws-accent-primary, #4B83F0)'
                    : 'rgba(255,255,255,0.08)',
                  transition: 'background-color 0.2s ease',
                }}
              />
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// Navigation footer
// ─────────────────────────────────────────────────────────────────

function WizardFooter({
  step,
  canAdvance,
  onBack,
  onNext,
  onCancel,
  onFinish,
}: {
  step: 0 | 1 | 2 | 3;
  canAdvance: boolean;
  onBack: () => void;
  onNext: () => void;
  onCancel: () => void;
  onFinish: () => void;
}) {
  const isLast = step === 3;

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '8px 12px',
        borderTop: '1px solid rgba(255,255,255,0.06)',
        gap: 8,
        flexShrink: 0,
      }}
    >
      <button
        type="button"
        onClick={onCancel}
        style={{
          fontSize: 11,
          padding: '4px 10px',
          borderRadius: 4,
          border: '1px solid rgba(255,255,255,0.1)',
          background: 'transparent',
          color: 'var(--ws-text-secondary)',
          cursor: 'pointer',
        }}
      >
        Cancel
      </button>

      <div style={{ display: 'flex', gap: 6 }}>
        {step > 0 && (
          <button
            type="button"
            onClick={onBack}
            style={{
              fontSize: 11,
              padding: '4px 10px',
              borderRadius: 4,
              border: '1px solid rgba(255,255,255,0.1)',
              background: 'transparent',
              color: 'var(--ws-text-secondary)',
              cursor: 'pointer',
            }}
          >
            ← Back
          </button>
        )}
        {!isLast ? (
          <button
            type="button"
            onClick={onNext}
            disabled={!canAdvance}
            style={{
              fontSize: 11,
              fontWeight: 600,
              padding: '4px 14px',
              borderRadius: 4,
              border: 'none',
              background: canAdvance
                ? 'var(--ws-accent-primary, #4B83F0)'
                : 'rgba(255,255,255,0.08)',
              color: canAdvance ? '#fff' : 'var(--ws-text-secondary)',
              cursor: canAdvance ? 'pointer' : 'not-allowed',
              transition: 'background 0.15s ease',
            }}
          >
            Next →
          </button>
        ) : (
          <button
            type="button"
            onClick={onFinish}
            style={{
              fontSize: 11,
              fontWeight: 600,
              padding: '4px 14px',
              borderRadius: 4,
              border: 'none',
              background: '#22c55e',
              color: '#fff',
              cursor: 'pointer',
            }}
          >
            ✓ Finish
          </button>
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// Shared step props type
// ─────────────────────────────────────────────────────────────────

export interface StepProps {
  notebookId: string;
  workspaceId: string;
  bridge: HubBridge;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  fields: any; // typed in each step
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  update: (partial: any) => void;
}

// ─────────────────────────────────────────────────────────────────
// MLWizard root
// ─────────────────────────────────────────────────────────────────

interface MLWizardProps {
  notebookId: string;
  workspaceId: string;
  bridge: HubBridge;
  onClose: () => void;
}

export function MLWizard({ notebookId, workspaceId, bridge, onClose }: MLWizardProps) {
  const wizard = useMLWizardState(notebookId);
  const { fields, canAdvance: _canAdvance, next, previous, update, cancel, finish } = wizard;

  const handleCancel = () => { cancel(); onClose(); };
  const handleFinish = () => { finish(); onClose(); };

  // Resolve the framework label for the step header
  const frameworkLabel =
    ML_FRAMEWORKS.find((f) => f.value === fields.framework)?.label ?? '';

  // Step header subtitle
  const stepSubtitle = [
    fields.modelName,
    frameworkLabel,
  ].filter(Boolean).join(' · ');

  const stepProps: StepProps = {
    notebookId,
    workspaceId,
    bridge,
    fields,
    update,
  };

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        borderTop: '1px solid rgba(255,255,255,0.06)',
      }}
    >
      {/* Step indicator */}
      <StepIndicator current={fields.step} />

      {/* Active step subtitle */}
      {stepSubtitle && (
        <div
          style={{
            fontSize: 11,
            color: 'var(--ws-text-secondary)',
            padding: '0 16px 8px',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
          title={stepSubtitle}
        >
          {stepSubtitle}
        </div>
      )}

      {/* Step body */}
      <div style={{ flex: 1, overflow: 'auto', padding: '0 0 4px' }}>
        <Suspense
          fallback={
            <div className={sp.statusRow} style={{ padding: 16 }}>
              Loading step…
            </div>
          }
        >
          {fields.step === 0 && <Step1Define   {...stepProps} />}
          {fields.step === 1 && <Step2Scaffold {...stepProps} />}
          {fields.step === 2 && <Step3Train    {...stepProps} />}
          {fields.step === 3 && <Step4Publish  {...stepProps} />}
        </Suspense>
      </div>

      {/* Navigation */}
      <WizardFooter
        step={fields.step}
        canAdvance={_canAdvance}
        onBack={previous}
        onNext={next}
        onCancel={handleCancel}
        onFinish={handleFinish}
      />
    </div>
  );
}
