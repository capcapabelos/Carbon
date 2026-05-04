// components/workspace/tabs/jupyter/ServerStatusOverlay.tsx
//
// Foundry-style "manto opaco" that covers the embedded Lab whenever
// the notebook server is not running smoothly. One component, four
// kinds — keeps the chrome (backdrop, card, padding, animation)
// consistent across states; only the icon, copy and primary action
// vary.
//
//   paused    — server stopped (idle culler or manual pause). Card
//               offers a [Resume] button as the primary action.
//   resuming  — POST in flight or Hub reports `pending=spawn`. Card
//               shows a spinner and "Resuming notebook…"; no button.
//   pausing   — DELETE in flight or Hub reports `pending=stop`. Card
//               shows a spinner and "Pausing notebook…"; no button.
//   error     — last lifecycle operation failed. Card shows the
//               message and a [Retry] button.

'use client';

import React from 'react';
import { AlertCircle, Pause, Play, RefreshCcw } from 'lucide-react';
import styles from './jupyter.module.css';

export type OverlayKind = 'paused' | 'resuming' | 'pausing' | 'error';

interface ServerStatusOverlayProps {
  kind: OverlayKind;
  errorMessage?: string | null;
  onResume?: () => void;
  onRetry?: () => void;
}

export default function ServerStatusOverlay({
  kind, errorMessage, onResume, onRetry,
}: ServerStatusOverlayProps) {
  return (
    <div
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabelFor(kind)}
    >
      <div className={styles.overlayCard}>
        <Glyph kind={kind} />
        <h3 className={styles.overlayTitle}>{titleFor(kind)}</h3>
        <p className={styles.overlayDesc}>
          {kind === 'error' && errorMessage
            ? errorMessage
            : descFor(kind)}
        </p>
        {kind === 'paused' && (
          <button
            type="button"
            className={styles.overlayResumeBtn}
            onClick={onResume}
          >
            <Play size={14} />
            <span>Resume notebook</span>
          </button>
        )}
        {kind === 'error' && (
          <button
            type="button"
            className={styles.overlayResumeBtn}
            onClick={onRetry}
          >
            <RefreshCcw size={14} />
            <span>Retry</span>
          </button>
        )}
      </div>
    </div>
  );
}


function Glyph({ kind }: { kind: OverlayKind }) {
  if (kind === 'resuming' || kind === 'pausing') {
    // Re-uses the orange-tinted halo of the paused glyph but swaps
    // the icon for a sized-up spinner — same visual weight, clearly
    // a transition rather than a final state.
    return (
      <span className={styles.overlayIcon}>
        <span className={styles.overlaySpinner} />
      </span>
    );
  }
  if (kind === 'error') {
    return (
      <span className={styles.overlayIconError}>
        <AlertCircle size={28} />
      </span>
    );
  }
  return (
    <span className={styles.overlayIcon}>
      <Pause size={28} />
    </span>
  );
}


function ariaLabelFor(kind: OverlayKind): string {
  switch (kind) {
    case 'paused':   return 'Notebook paused';
    case 'resuming': return 'Resuming notebook';
    case 'pausing':  return 'Pausing notebook';
    case 'error':    return 'Notebook server error';
  }
}

function titleFor(kind: OverlayKind): string {
  switch (kind) {
    case 'paused':   return 'Notebook is paused';
    case 'resuming': return 'Resuming notebook…';
    case 'pausing':  return 'Pausing notebook…';
    case 'error':    return "Couldn't reach the notebook server";
  }
}

function descFor(kind: OverlayKind): string {
  switch (kind) {
    case 'paused':
      return 'We freed up resources after a period of inactivity. ' +
             'Your files are safe — click below to bring the kernel back.';
    case 'resuming':
      return 'Bringing your kernel back online. This usually takes a few seconds.';
    case 'pausing':
      return 'Stopping the kernel and freeing up resources. ' +
             'Your files stay on disk.';
    case 'error':
      return 'The lifecycle request failed. You can retry — recent changes you saved before the issue are still on disk.';
  }
}
