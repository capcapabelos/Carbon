'use client';

// components/workspace/tabs/studio/mlclassic/overview/PhaseTimeline.tsx
//
// Phase 4.6 — live SSE indicator displayed at the head of the
// Overview tab while a run is non-terminal. Composes
// `useRunEvents(runId)` with the catalog of TrainV2 phases and
// renders an ordered pill row:
//
//    [claim ✓] → [download ✓] → [fit •] → [eval] → [persist] → [upload]
//
// where ✓ = done, • = currently active, no marker = pending.
//
// The pill row hides itself when:
//   - There's no runId.
//   - The run reaches a terminal status (succeeded → the cards
//     below already render the result; failed → the error banner
//     in this component reports the failure).
//
// Pure derivation lives in `derivePhaseStatuses` so the
// "which pills are done?" logic is testable without a hook.

import React, { useMemo } from 'react';
import { toast } from 'sonner';
import {
  CancelRunError,
  useCancelRun,
} from '@/lib/ml/runs/use-cancel-run';
import {
  useRunEvents,
  type RunSseError,
  type RunTerminalEvent,
  type RunTimelineEvent,
} from '@/lib/ml/runs/use-run-events';

// ─────────────────────────────────────────────────────────────────
// Phase order — mirrors TrainV2Phase from train-v2.ts contract.
// We duplicate the list here (rather than importing) because the
// pill row's visual order is a UI concern; if Phase 6 reorders
// trainer phases, the timeline can change independently.
// ─────────────────────────────────────────────────────────────────

const PHASE_ORDER = [
  'claim',
  'download',
  'load',
  'fit',
  'leaderboard',
  'eval',
  'shap',
  'persist',
  'upload',
] as const;

type Phase = (typeof PHASE_ORDER)[number];

const PHASE_LABEL: Record<Phase, string> = {
  claim:       'Claim',
  download:    'Download',
  load:        'Load',
  fit:         'Fit',
  leaderboard: 'Leaderboard',
  eval:        'Evaluate',
  shap:        'SHAP',
  persist:     'Persist',
  upload:      'Upload',
};

export type PhaseStatus = 'done' | 'active' | 'pending' | 'error';

export interface DerivedPhase {
  phase: Phase;
  label: string;
  status: PhaseStatus;
}

/**
 * Pure derivation — given the events stream + terminal/error state,
 * return one entry per catalog phase with its current status.
 *
 * Rules (in order of precedence):
 *   1. terminal.status === 'succeeded' → every phase is done.
 *   2. terminal.status === 'failed'    → the last emitted phase is
 *                                        in error, prior phases are
 *                                        done, later phases pending.
 *   3. SSE-level error  (no terminal)  → same as failed.
 *   4. streaming with events           → last emitted phase active,
 *                                        seen phases done, the rest
 *                                        pending.
 *   5. streaming without events        → all phases pending.
 */
export function derivePhaseStatuses(
  events: readonly RunTimelineEvent[],
  terminal: RunTerminalEvent | null,
  error: RunSseError | null,
): DerivedPhase[] {
  const seen = new Set(events.map((e) => e.phase));
  const lastEmitted = events.length > 0 ? events[events.length - 1].phase : null;

  return PHASE_ORDER.map<DerivedPhase>((phase) => {
    const label = PHASE_LABEL[phase];

    if (terminal?.status === 'succeeded') {
      return { phase, label, status: 'done' };
    }
    if (terminal?.status === 'failed' || terminal?.status === 'cancelled' || error) {
      if (phase === lastEmitted) return { phase, label, status: 'error' };
      if (seen.has(phase)) return { phase, label, status: 'done' };
      return { phase, label, status: 'pending' };
    }
    // Mid-stream
    if (phase === lastEmitted) return { phase, label, status: 'active' };
    if (seen.has(phase)) return { phase, label, status: 'done' };
    return { phase, label, status: 'pending' };
  });
}

// ─────────────────────────────────────────────────────────────────
// Styles — inline, kept small.
// ─────────────────────────────────────────────────────────────────

const stylePillRow: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  flexWrap: 'wrap',
  padding: '12px 16px',
};

const pillBase = (status: PhaseStatus): React.CSSProperties => ({
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  padding: '4px 10px',
  borderRadius: 999,
  fontSize: 12,
  fontWeight: 500,
  border: '1px solid',
  ...(status === 'done'    ? { background: 'var(--ws-accent-success-soft)', borderColor: 'var(--ws-accent-success)', color: 'var(--ws-accent-success)' }
    : status === 'active'  ? { background: 'var(--ws-accent-primary-soft)', borderColor: 'var(--ws-accent-primary)', color: 'var(--ws-accent-primary)' }
    : status === 'error'   ? { background: 'var(--ws-accent-error-soft)',  borderColor: 'var(--ws-accent-error)',    color: 'var(--ws-accent-error)' }
    : { background: 'transparent', borderColor: 'var(--ws-border-strong)', color: 'var(--ws-text-tertiary)' }),
});

// ─────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────

export interface PhaseTimelineProps {
  /** Server-side run id; falsy → component renders nothing. */
  runId: string;
  /**
   * When the parent has already learned the run is terminal (e.g.
   * via useRunDetail's polling fallback), passing it here suppresses
   * the SSE stream entirely — avoids opening an EventSource we'd
   * immediately close.
   */
  knownTerminal?: boolean;
}

export default function PhaseTimeline({ runId, knownTerminal }: PhaseTimelineProps) {
  const { events, terminal, error, isStreaming } = useRunEvents(runId, {
    enabled: !knownTerminal,
  });
  const cancelMutation = useCancelRun();

  const phases = useMemo(
    () => derivePhaseStatuses(events, terminal, error),
    [events, terminal, error],
  );

  // Suppress entirely on succeeded — the cards below already convey
  // the result, the pill row would be redundant.
  if (knownTerminal || terminal?.status === 'succeeded') return null;

  const handleCancel = () => {
    cancelMutation.mutate(runId, {
      onSuccess: () => {
        toast.success('Run cancelled');
      },
      onError: (err) => {
        if (err instanceof CancelRunError && err.code === 'run_already_terminal') {
          toast.info('Run already finished before the cancel reached the server.');
        } else {
          toast.error('Cancel failed', {
            description: err instanceof Error ? err.message : 'Unknown error',
          });
        }
      },
    });
  };

  // A run is "cancellable" while we still believe it's mid-flight:
  // no terminal yet from SSE, no SSE-level error, and the mutation
  // isn't already pending.
  const canCancel = !terminal && !error && !cancelMutation.isPending;

  return (
    <section
      style={{
        background: 'var(--ws-bg-elevated)',
        border: '1px solid var(--ws-border-light)',
        borderRadius: 6,
        marginTop: 20,
      }}
    >
      <div
        style={{
          padding: '10px 16px',
          borderBottom: '1px solid var(--ws-bg-subtle)',
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          fontSize: 13,
        }}
      >
        <LiveDot streaming={isStreaming} error={!!error || terminal?.status === 'failed'} />
        <strong style={{ color: 'var(--ws-text)', fontWeight: 600 }}>
          {error || terminal?.status === 'failed' || terminal?.status === 'cancelled'
            ? 'Run finished with errors'
            : terminal?.status === 'succeeded'
              ? 'Run complete'
              : 'Run in progress'}
        </strong>
        {isStreaming && (
          <span style={{ color: 'var(--ws-text-tertiary)', fontSize: 12 }}>· streaming live</span>
        )}
        <span style={{ marginLeft: 'auto' }}>
          {canCancel && (
            <button
              type="button"
              onClick={handleCancel}
              disabled={cancelMutation.isPending}
              style={{
                fontSize: 12,
                padding: '4px 12px',
                background: 'transparent',
                color: 'var(--ws-accent-error)',
                border: '1px solid var(--ws-accent-error)',
                borderRadius: 4,
                cursor: cancelMutation.isPending ? 'wait' : 'pointer',
                fontWeight: 500,
              }}
            >
              {cancelMutation.isPending ? 'Cancelling…' : 'Cancel run'}
            </button>
          )}
        </span>
      </div>
      <div style={stylePillRow}>
        {phases.map((p, idx) => (
          <React.Fragment key={p.phase}>
            <span style={pillBase(p.status)}>
              <StatusGlyph status={p.status} />
              <span>{p.label}</span>
            </span>
            {idx < phases.length - 1 && (
              <span style={{ color: 'var(--ws-border-strong)', fontSize: 12 }}>→</span>
            )}
          </React.Fragment>
        ))}
      </div>
      {error && (
        <div
          style={{
            padding: '8px 16px',
            background: 'var(--ws-accent-error-soft)',
            borderTop: '1px solid var(--ws-accent-error-border)',
            color: 'var(--ws-accent-error)',
            fontSize: 12,
          }}
        >
          <strong>{error.code}</strong>: {error.message}
        </div>
      )}
      {terminal?.status === 'failed' && terminal.error && (
        <div
          style={{
            padding: '8px 16px',
            background: 'var(--ws-accent-error-soft)',
            borderTop: '1px solid var(--ws-accent-error-border)',
            color: 'var(--ws-accent-error)',
            fontSize: 12,
          }}
        >
          <strong>{terminal.error_code ?? 'FAILED'}</strong>: {terminal.error}
        </div>
      )}
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────
// Glyphs
// ─────────────────────────────────────────────────────────────────

function StatusGlyph({ status }: { status: PhaseStatus }) {
  if (status === 'done') {
    return (
      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="var(--ws-accent-success)" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <polyline points="20 6 9 17 4 12" />
      </svg>
    );
  }
  if (status === 'error') {
    return (
      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="var(--ws-accent-error)" strokeWidth="3.5" strokeLinecap="round" aria-hidden>
        <line x1="18" y1="6" x2="6" y2="18" />
        <line x1="6" y1="6" x2="18" y2="18" />
      </svg>
    );
  }
  if (status === 'active') {
    return (
      <span
        aria-hidden
        style={{
          width: 8, height: 8, borderRadius: '50%',
          background: 'var(--ws-accent-primary)',
          animation: 'pulseDot 1.2s ease-in-out infinite',
        }}
      />
    );
  }
  // pending
  return (
    <span aria-hidden style={{
      width: 8, height: 8, borderRadius: '50%',
      background: 'var(--ws-border-strong)',
    }} />
  );
}

function LiveDot({ streaming, error }: { streaming: boolean; error: boolean }) {
  const color = error ? 'var(--ws-accent-error)' : streaming ? 'var(--ws-accent-success)' : 'var(--ws-text-tertiary)';
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center' }}>
      <span
        aria-hidden
        style={{
          width: 8, height: 8, borderRadius: '50%',
          background: color,
          animation: streaming && !error ? 'pulseDot 1.2s ease-in-out infinite' : undefined,
        }}
      />
      {/* Keyframes via a <style> tag so we don't add anything to the CSS module for Phase 4.6. */}
      <style>{`@keyframes pulseDot { 0%,100% { opacity: 1 } 50% { opacity: 0.4 } }`}</style>
    </span>
  );
}
