'use client';

import React, { useState, useCallback, useEffect } from 'react';
import { createPortal } from 'react-dom';
import s from './mlModelWizard.module.css';

// ─────────────────────────────────────────────────────────────────────
// ReviewConfigModal — final confirmation popup before the training run
// is submitted. Captures a `version name` (required, unique per model) and
// an optional description that lands in the changelog/version history.
//
// Cancel closes the modal without side effects. Save invokes onConfirm
// with the trimmed values — the parent does the actual submission and
// can pass `saving` to lock the button while in-flight.
//
// Auto-suggest behaviour: when `existingVersionNames` is non-empty the
// input is pre-filled with a versioned variant of the most recent name
// (`foo` → `foo v2`, `foo v2` → `foo v3`). Submitting a name that is
// already taken disables Save and shows an inline error.
// ─────────────────────────────────────────────────────────────────────

/** Derive the next version-name suggestion from an existing list.
 *  - empty list → empty string (user types freely)
 *  - last name ends in `v<N>` → bump N
 *  - otherwise → append ` v2`
 *  Recognised pattern uses a single space + lowercase `v` + integer.
 */
export function suggestNextVersionName(existing: string[]): string {
  if (!existing.length) return '';
  const last = existing[0];
  const m = last.match(/^(.*?)\s+v(\d+)$/);
  if (m) return `${m[1]} v${parseInt(m[2], 10) + 1}`;
  return `${last} v2`;
}

function PlayIcon({ size = 11 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M4 2l10 6-10 6V2z" />
    </svg>
  );
}

interface Props {
  modelName: string;
  /** Existing run names — used to pre-fill a suggestion and to block
   *  duplicate submissions with an inline error. Most-recent-first. */
  existingVersionNames?: string[];
  saving?: boolean;
  onConfirm: (versionName: string, description: string) => void;
  onCancel: () => void;
}

export default function ReviewConfigModal({
  modelName: _modelName,
  existingVersionNames = [],
  saving,
  onConfirm,
  onCancel,
}: Props) {
  const [versionName, setVersionName] = useState(() => suggestNextVersionName(existingVersionNames));
  const [description, setDescription] = useState('');

  const trimmedName = versionName.trim();
  // Case-insensitive comparison so "yes" / "Yes" / "YES" all collide.
  // Trim both sides for the same reason ("yes " vs "yes").
  const existingSet = React.useMemo(
    () => new Set(existingVersionNames.map((n) => n.trim().toLowerCase())),
    [existingVersionNames],
  );
  const isDuplicate = trimmedName.length > 0 && existingSet.has(trimmedName.toLowerCase());
  const canSave = trimmedName.length > 0 && !isDuplicate && !saving;

  const handleSave = useCallback(() => {
    if (!canSave || isDuplicate) return;
    onConfirm(trimmedName, description.trim());
  }, [canSave, isDuplicate, trimmedName, description, onConfirm]);

  // Esc closes the modal.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onCancel();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onCancel, saving]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={s.reviewModalOverlay}
      onClick={(e) => { if (e.target === e.currentTarget && !saving) onCancel(); }}
    >
      <div className={s.reviewModalCard} role="dialog" aria-modal="true" aria-labelledby="review-modal-title">

        {/* Header */}
        <div className={s.reviewModalHeader}>
          <div className={s.reviewModalHeaderTitle}>
            <span className={s.reviewModalHeaderIcon}><PlayIcon size={12} /></span>
            <h3 id="review-modal-title" className={s.reviewModalTitle}>Review configuration</h3>
          </div>
          <button
            type="button"
            className={s.reviewModalClose}
            onClick={onCancel}
            aria-label="Close"
            disabled={saving}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Body */}
        <div className={s.reviewModalBody}>
          <div className={s.reviewModalSection}>
            <h4 className={s.reviewModalSectionTitle}>Changelog details</h4>

            <div className={s.reviewModalField}>
              <label className={s.reviewModalLabel}>Version name</label>
              <input
                type="text"
                className={`${s.textInput} ${isDuplicate ? s.textInputError : ''}`}
                value={versionName}
                onChange={(e) => setVersionName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && canSave) handleSave(); }}
                disabled={saving}
                autoFocus
              />
              {isDuplicate ? (
                <p className={s.reviewModalErrorText}>
                  A run named &quot;{trimmedName}&quot; already exists. Choose a different name.
                </p>
              ) : (
                <p className={s.reviewModalHelp}>Enter a custom version name that follows your desired naming convention.</p>
              )}
            </div>

            <div className={s.reviewModalField}>
              <label className={s.reviewModalLabel}>
                Description <span className={s.reviewModalLabelOptional}>(optional)</span>
              </label>
              <textarea
                className={s.reviewModalTextarea}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Add an optional message to describe the changes in this version which will be shown in the version history."
                rows={4}
                disabled={saving}
              />
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className={s.reviewModalFooter}>
          <button
            type="button"
            className={s.reviewModalCancelBtn}
            onClick={onCancel}
            disabled={saving}
          >
            Cancel
          </button>
          <button
            type="button"
            className={s.reviewModalConfirmBtn}
            onClick={handleSave}
            disabled={!canSave}
          >
            <PlayIcon />
            <span style={{ marginLeft: 6 }}>{saving ? 'Saving…' : 'Save changes'}</span>
          </button>
        </div>

      </div>
    </div>,
    document.body,
  );
}
