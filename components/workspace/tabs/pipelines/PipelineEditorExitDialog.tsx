'use client';

// components/workspace/tabs/pipelines/PipelineEditorExitDialog.tsx
// ═══════════════════════════════════════════════════════════════════
// Confirmation modal shown when the user attempts to close the
// transform path editor while at least one widget is still unapplied.
//
// Three actions:
//   • Apply and close        → commit + materialise + close
//   • Close without applying → discard pending Apply work + close
//                              (state is still persisted via the
//                               auto-PATCH layer; "without applying"
//                               just means "don't materialise").
//   • Cancel                 → keep editing
//
// The component is presentational: it owns no state, exposes three
// handlers, and renders via portal to escape any clipped/overflowed
// parents (e.g. the editor's scroll container).
// ═══════════════════════════════════════════════════════════════════

import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import styles from './pipelineEditorExitDialog.module.css';

interface Props {
  /** Apply the current stack server-side, then close the editor. */
  onApplyAndClose: () => void;
  /** Close the editor without materialising. State is still saved
   *  via the auto-PATCH layer; this just skips the /apply call. */
  onCloseWithoutApplying: () => void;
  /** Dismiss the dialog and stay in the editor. */
  onCancel: () => void;
  /** Whether the apply-and-close action is currently running. Disables
   *  buttons + shows a loading state on the primary button. */
  applying?: boolean;
}

export default function PipelineEditorExitDialog({
  onApplyAndClose,
  onCloseWithoutApplying,
  onCancel,
  applying = false,
}: Props) {
  // Esc dismisses the dialog. Capture-phase so we beat any other
  // global key handler that might be listening (e.g. the search "/"
  // hotkey on the insertion bar).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [onCancel]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={styles.backdrop}
      role="presentation"
      onMouseDown={(e) => {
        // Backdrop click cancels — but only if the mousedown started
        // on the backdrop itself (avoids cancelling on text-select
        // drag that ends outside the dialog).
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pipeline-exit-dialog-message"
      >
        <p id="pipeline-exit-dialog-message" className={styles.message}>
          Some of the changes you have made have not been applied. Are you sure
          you would like to exit?
        </p>
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.btnPrimary}
            onClick={onApplyAndClose}
            disabled={applying}
          >
            {applying ? 'Applying…' : 'Apply and close'}
          </button>
          <button
            type="button"
            className={styles.btnDanger}
            onClick={onCloseWithoutApplying}
            disabled={applying}
          >
            Close without applying
          </button>
          <button
            type="button"
            className={styles.btnCancel}
            onClick={onCancel}
            disabled={applying}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
