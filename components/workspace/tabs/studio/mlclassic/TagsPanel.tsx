'use client';

import React, { useCallback, useMemo, useState } from 'react';
import { toast } from 'sonner';
// Import directly from the types module instead of the barrel — the
// barrel re-exports modules that pull `@/lib/db/client`, which throws
// at module load on the client (SERVICE_ROLE_KEY has no NEXT_PUBLIC_
// prefix and is therefore undefined in the browser bundle).
import { TAG_KEY_REGEX, TAG_KEY_MAX_LENGTH } from '@/lib/ml/registry/types';
import s from './mlModelWizard.module.css';

// ─────────────────────────────────────────────────────────────────────
// TagsPanel — read + edit UI for key/value tags, scope-agnostic.
//
// Layout:
//   "Tags" header + count chip + (optional) "+ Add" button.
//   List of <TagChip> showing `key=value` or just `key` for null values.
//   Click a chip to delete (with confirm via tooltip + click-again).
//   The "+ Add" button reveals an inline editor (two inputs side-by-side).
//
// Generic over scope: parent passes setTag / deleteTag handlers from
// either useModelTags or useVersionTags.
// ─────────────────────────────────────────────────────────────────────

export interface TagEntry {
  key: string;
  value: string | null;
}

interface Props {
  tags: TagEntry[];
  /** Returns the upserted tag. Throws on validation/network error. */
  onSet: (key: string, value: string | null) => Promise<unknown>;
  onDelete: (key: string) => Promise<unknown>;
  /** Greyed-out + read-only when true. Used during in-flight mutations. */
  busy?: boolean;
  /** Hides the section header so the panel can be embedded with a
   *  parent-provided title (e.g. inside an existing sidebar block). */
  bare?: boolean;
  /** Hides editing affordances entirely (e.g. dev stub state, or
   *  read-only role). Tags still render. */
  readOnly?: boolean;
  /** Max value length surfaced as a hint and used for client validation.
   *  Defaults to 5000 (model-tag limit); pass 65536 for version tags. */
  valueMaxLength?: number;
}

function validKey(key: string): string | null {
  if (!key) return 'Key is required.';
  if (key.length > TAG_KEY_MAX_LENGTH) return `Key must be ≤ ${TAG_KEY_MAX_LENGTH} chars.`;
  if (!TAG_KEY_REGEX.test(key)) return 'Key chars: letters, digits, _ . - : /';
  return null;
}

function TagChip({
  entry,
  onDelete,
  disabled,
}: {
  entry: TagEntry;
  onDelete: () => void;
  disabled: boolean;
}) {
  const [armed, setArmed] = useState(false);

  // Two-click delete: first click arms (chip turns red), second
  // confirms. ~2s timer disarms automatically. Matches GitHub's
  // dangerous-action pattern without a modal.
  const handleClick = useCallback(() => {
    if (disabled) return;
    if (armed) {
      onDelete();
      setArmed(false);
      return;
    }
    setArmed(true);
    window.setTimeout(() => setArmed(false), 2200);
  }, [armed, disabled, onDelete]);

  return (
    <button
      type="button"
      className={`${s.tagChip} ${armed ? s.tagChipArmed : ''}`}
      onClick={handleClick}
      disabled={disabled}
      title={armed ? 'Click again to remove' : `${entry.key}${entry.value ? `=${entry.value}` : ''} · click to remove`}
    >
      <span className={s.tagChipKey}>{entry.key}</span>
      {entry.value && (
        <>
          <span className={s.tagChipEquals}>=</span>
          <span className={s.tagChipValue}>
            {entry.value.length > 28 ? `${entry.value.slice(0, 28)}…` : entry.value}
          </span>
        </>
      )}
      <span className={s.tagChipDeleteX} aria-hidden="true">×</span>
    </button>
  );
}

export default function TagsPanel({
  tags, onSet, onDelete, busy, bare, readOnly, valueMaxLength = 5000,
}: Props) {
  const [adding, setAdding] = useState(false);
  const [draftKey, setDraftKey] = useState('');
  const [draftValue, setDraftValue] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const sortedTags = useMemo(
    () => [...tags].sort((a, b) => a.key.localeCompare(b.key)),
    [tags],
  );

  const keyError = adding ? validKey(draftKey.trim()) : null;
  const valueError =
    adding && draftValue.length > valueMaxLength
      ? `Value must be ≤ ${valueMaxLength} chars.`
      : null;
  const canSubmit = adding && !keyError && !valueError && !submitting;

  const handleAdd = useCallback(async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      const value = draftValue.trim() ? draftValue : null;
      await onSet(draftKey.trim(), value);
      setDraftKey('');
      setDraftValue('');
      setAdding(false);
    } catch (err) {
      toast.error('Could not add tag', {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSubmitting(false);
    }
  }, [canSubmit, draftKey, draftValue, onSet]);

  const handleDelete = useCallback(async (key: string) => {
    try { await onDelete(key); }
    catch (err) {
      toast.error('Could not remove tag', {
        description: err instanceof Error ? err.message : String(err),
      });
    }
  }, [onDelete]);

  const handleCancel = useCallback(() => {
    setAdding(false);
    setDraftKey('');
    setDraftValue('');
  }, []);

  return (
    <div className={s.tagsPanel}>
      {!bare && (
        <div className={s.tagsPanelHeader}>
          <span className={s.tagsPanelTitle}>
            Tags <span className={s.tagsPanelCount}>({sortedTags.length})</span>
          </span>
          {!readOnly && !adding && (
            <button
              type="button"
              className={s.tagsPanelAddBtn}
              onClick={() => setAdding(true)}
              disabled={busy}
            >
              + Add
            </button>
          )}
        </div>
      )}

      {sortedTags.length === 0 && !adding && (
        <div className={s.tagsPanelEmpty}>
          {readOnly ? 'No tags.' : 'No tags yet. Click + Add to attach metadata.'}
        </div>
      )}

      {sortedTags.length > 0 && (
        <div className={s.tagsPanelChips}>
          {sortedTags.map((t) => (
            <TagChip
              key={t.key}
              entry={t}
              onDelete={() => handleDelete(t.key)}
              disabled={readOnly || !!busy}
            />
          ))}
          {bare && !readOnly && !adding && (
            <button
              type="button"
              className={s.tagsPanelAddBtnInline}
              onClick={() => setAdding(true)}
              disabled={busy}
              title="Add tag"
            >
              + Add
            </button>
          )}
        </div>
      )}

      {adding && (
        <div className={s.tagsPanelEditor}>
          <div className={s.tagsPanelEditorRow}>
            <input
              type="text"
              className={`${s.tagsPanelKeyInput} ${keyError && draftKey ? s.tagsPanelInputInvalid : ''}`}
              placeholder="key (e.g. team)"
              value={draftKey}
              onChange={(e) => setDraftKey(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && canSubmit) handleAdd();
                if (e.key === 'Escape') handleCancel();
              }}
              autoFocus
              maxLength={TAG_KEY_MAX_LENGTH}
              disabled={submitting}
            />
            <span className={s.tagsPanelEquals}>=</span>
            <input
              type="text"
              className={`${s.tagsPanelValueInput} ${valueError ? s.tagsPanelInputInvalid : ''}`}
              placeholder="value (optional)"
              value={draftValue}
              onChange={(e) => setDraftValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && canSubmit) handleAdd();
                if (e.key === 'Escape') handleCancel();
              }}
              disabled={submitting}
            />
          </div>
          {(keyError || valueError) && draftKey && (
            <div className={s.tagsPanelError}>{keyError || valueError}</div>
          )}
          <div className={s.tagsPanelEditorActions}>
            <button
              type="button"
              className={s.tagsPanelCancelBtn}
              onClick={handleCancel}
              disabled={submitting}
            >
              Cancel
            </button>
            <button
              type="button"
              className={s.tagsPanelConfirmBtn}
              onClick={handleAdd}
              disabled={!canSubmit}
            >
              {submitting ? 'Adding…' : 'Add'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
