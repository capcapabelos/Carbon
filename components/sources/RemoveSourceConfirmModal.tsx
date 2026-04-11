// components/sources/RemoveSourceConfirmModal.tsx
// Destructive confirmation modal for "Remove source" in the SourcesList
// row menu. Mirrors the visual language of the project-files trash dialog:
// red Blueprint warning-sign icon next to the title, divider, body line,
// and a danger-styled confirm button in the footer.
//
// Two safeguards before the destructive action fires:
//   1. The body explains the orphan paradigm — datasets and syncs are
//      preserved, never silently deleted, just marked as no-longer-syncable.
//   2. The user must type the source's `integrationId` (e.g. "postgresql")
//      verbatim into a confirm input. The Remove button stays disabled
//      until the typed value matches exactly. This is the same pattern
//      GitHub uses for repo deletion: forces a deliberate read of WHAT
//      is about to be removed.
//
// Business logic intentionally left to the parent — this component only
// reports onConfirm/onCancel intents.

'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import m from './removeSourceConfirmModal.module.css';

interface Props {
  /** Display name shown in bold inside the title — e.g. "Google Calendar". */
  sourceName: string;
  /**
   * The exact word the user must type to enable the confirm button.
   * Typically the source's `integrationId` from the registry — single
   * word, lowercase, e.g. "oracle", "postgresql", "azure".
   */
  confirmationWord: string;
  /**
   * Async-aware. The modal awaits this callback while showing a loading
   * state. If it throws, the modal renders the error inline and resets
   * itself for retry (without losing the typed confirmation). On success
   * the parent is responsible for unmounting the modal.
   */
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

const DANGER = '#e5484d';

export default function RemoveSourceConfirmModal({
  sourceName,
  confirmationWord,
  onConfirm,
  onCancel,
}: Props) {
  const [typed, setTyped] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Case-sensitive exact match. The confirmation word is rendered in a
  // monospace pill below so the user has an unambiguous reference.
  const isMatched = typed === confirmationWord;
  const canSubmit = isMatched && !isSubmitting;

  // Auto-focus the confirm input on mount so the user can start typing
  // without an extra click. The body text above is still readable.
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // ── Escape to dismiss (works even while focus is in the input) ──
  // Disabled during submission so we don't strand an in-flight request.
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) onCancel();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onCancel, isSubmitting]);

  // Wraps onConfirm in async/loading/error handling. The parent unmounts
  // us on success — we only need to reset on failure so the user can
  // retry without losing the typed confirmation word.
  const submit = async () => {
    if (!canSubmit) return;
    setError(null);
    setIsSubmitting(true);
    try {
      await onConfirm();
      // On success the parent removes us from the tree; nothing to do.
    } catch (err: any) {
      setError(err?.message || 'Failed to remove source');
      setIsSubmitting(false);
    }
  };

  // Enter inside the input fires submit — but only when the typed value
  // already matches and we're not already submitting.
  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && canSubmit) {
      e.preventDefault();
      submit();
    }
  };

  return createPortal(
    <div
      className={m.overlay}
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) onCancel();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="remove-source-title"
      aria-busy={isSubmitting}
    >
      <div className={m.dialog}>
        {/* Header — warning icon + title */}
        <div className={m.header}>
          <span className={m.iconWrap} aria-hidden="true">
            {renderIconByName('warning-sign', 22, DANGER)}
          </span>
          <h2 id="remove-source-title" className={m.title}>
            Delete <span className={m.titleBold}>{sourceName}</span>?
          </h2>
        </div>

        <div className={m.divider} />

        {/* Body — describes the orphan paradigm honestly */}
        <div className={m.body}>
          <p className={m.bodyParagraph}>
            The credentials for this source will be{' '}
            <span className={m.bodyEmphasis}>permanently removed</span>. Its
            datasets and configured syncs will <span className={m.bodyEmphasis}>not</span>{' '}
            be deleted — they will remain in the system but become{' '}
            <span className={m.bodyEmphasis}>orphaned</span>:
          </p>
          <ul className={m.bodyList}>
            <li>Their data stays <strong>readable</strong> from the datasets tab.</li>
            <li>They can <strong>no longer</strong> be refreshed, scheduled, or synced manually.</li>
            <li>You can still delete them individually later if you choose.</li>
          </ul>

          {/* Type-to-confirm */}
          <label htmlFor="remove-source-confirm-input" className={m.confirmLabel}>
            To confirm, type <code className={m.confirmWord}>{confirmationWord}</code> below
          </label>
          <input
            id="remove-source-confirm-input"
            ref={inputRef}
            type="text"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={handleInputKeyDown}
            className={`${m.confirmInput} ${isMatched ? m.confirmInputMatched : ''}`}
            placeholder={confirmationWord}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            disabled={isSubmitting}
            aria-label={`Type ${confirmationWord} to confirm`}
          />

          {/* Inline error — only after a failed attempt. Lets the user
              retry without re-typing the confirmation word. */}
          {error && (
            <div className={m.errorBanner} role="alert">
              <span className={m.errorIcon} aria-hidden="true">
                {renderIconByName('warning-sign', 13, DANGER)}
              </span>
              <span className={m.errorText}>{error}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className={m.footer}>
          <button
            type="button"
            className={m.cancelBtn}
            onClick={onCancel}
            disabled={isSubmitting}
          >
            Cancel
          </button>
          <button
            type="button"
            className={m.removeBtn}
            onClick={submit}
            disabled={!canSubmit}
            aria-disabled={!canSubmit}
          >
            {isSubmitting ? (
              <>
                <span className={m.spinner} aria-hidden="true" />
                Deleting…
              </>
            ) : (
              'Delete source'
            )}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
