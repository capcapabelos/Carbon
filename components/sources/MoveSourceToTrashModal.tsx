// components/sources/MoveSourceToTrashModal.tsx
//
// Lightweight, reversible "move to trash" modal triggered from the
// SourcesList row menu. Mirrors the visual language of the project-files
// trash dialog (red BP warning icon, restore-friendly copy) — but
// intentionally NOT destructive: no type-to-confirm, no orphan paradigm
// description, just a clean soft-delete with an obvious undo path.
//
// The actual destructive flow (orphan datasets/syncs, delete credential)
// lives behind the "Delete permanently" action in the project trash —
// it uses RemoveSourceConfirmModal, which is the type-to-confirm variant.
//
// Async-aware: parent can hand back a Promise, modal handles loading +
// inline error so the user can retry without losing context.

'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import m from './moveSourceToTrashModal.module.css';

interface Props {
  /** Display name shown in bold inside the title — e.g. "Google Calendar". */
  sourceName: string;
  /** Async-aware. Parent unmounts the modal on success; on throw the modal
   *  surfaces the error inline and re-arms itself. */
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

const DANGER = '#e5484d';

export default function MoveSourceToTrashModal({ sourceName, onConfirm, onCancel }: Props) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // ── Escape to dismiss (disabled during submission to avoid stranding
  //    an in-flight request) ──
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) onCancel();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onCancel, isSubmitting]);

  const submit = async () => {
    if (isSubmitting) return;
    setError(null);
    setIsSubmitting(true);
    try {
      await onConfirm();
      // On success the parent removes us from the tree.
    } catch (err: any) {
      setError(err?.message || 'Failed to move source to trash');
      setIsSubmitting(false);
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
      aria-labelledby="move-source-trash-title"
      aria-busy={isSubmitting}
    >
      <div className={m.dialog}>
        {/* Header — warning icon + title */}
        <div className={m.header}>
          <span className={m.iconWrap} aria-hidden="true">
            {renderIconByName('warning-sign', 22, DANGER)}
          </span>
          <h2 id="move-source-trash-title" className={m.title}>
            Move <span className={m.titleBold}>{sourceName}</span> to trash?
          </h2>
        </div>

        <div className={m.divider} />

        {/* Body — single line, restore-friendly */}
        <div className={m.body}>
          <p className={m.bodyParagraph}>
            You will be able to restore it from the project&apos;s trash later.
            The connection, its datasets and syncs will keep working
            normally until you choose to delete the source permanently.
          </p>

          {/* Inline error — only after a failed attempt */}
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
            disabled={isSubmitting}
            aria-disabled={isSubmitting}
          >
            {isSubmitting ? (
              <>
                <span className={m.spinner} aria-hidden="true" />
                Moving…
              </>
            ) : (
              'Move to trash'
            )}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
