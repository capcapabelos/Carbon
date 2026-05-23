'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { toast } from 'sonner';
import s from './mlModelWizard.module.css';

// ─────────────────────────────────────────────────────────────────────
// MarkdownDescription — read + edit pair for a markdown body, used in
// the model detail sidebar (and reusable for version descriptions
// when the Version Detail drawer lands).
//
// UX:
//   • Read mode: renders markdown + remark-gfm (tables, strikethrough,
//     task lists). Empty state shows "Add a description…" with subtle
//     edit affordance. Hover surfaces an "Edit" pencil.
//   • Edit mode: textarea + Cancel / Save. Cmd/Ctrl+Enter saves;
//     Esc cancels. Auto-grow up to a sane cap.
//
// We render markdown only — no preview tab during edit. Keeps the
// surface tight and matches MLflow's classic registry UI.
// ─────────────────────────────────────────────────────────────────────

interface Props {
  /** Current description value (string or null when no description yet). */
  value: string | null;
  /** Saves the new value. Throws on error. */
  onSave: (next: string | null) => Promise<unknown>;
  /** Read-only mode: hides all edit affordances. Used for dev stub. */
  readOnly?: boolean;
  /** Character cap shown as a counter while editing. Defaults to 8000. */
  maxLength?: number;
  /** Tiny pencil icon vs full "Edit" text on the edit affordance.
   *  Defaults to icon (sidebar context). */
  editAffordance?: 'icon' | 'text';
}

function PencilIcon({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 13l1-3 7-7 2 2-7 7-3 1z" />
      <path d="M10 3l2 2" />
    </svg>
  );
}

export default function MarkdownDescription({
  value, onSave, readOnly, maxLength = 8000, editAffordance = 'icon',
}: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value ?? '');
  const [saving, setSaving] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Keep draft in sync if the underlying value changes while we're
  // not editing (e.g. another tab updated it).
  useEffect(() => {
    if (!editing) setDraft(value ?? '');
  }, [value, editing]);

  // Auto-grow textarea to content (capped via CSS max-height).
  useEffect(() => {
    if (!editing) return;
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 320)}px`;
  }, [editing, draft]);

  const handleStartEdit = useCallback(() => {
    if (readOnly) return;
    setDraft(value ?? '');
    setEditing(true);
  }, [readOnly, value]);

  const handleCancel = useCallback(() => {
    setEditing(false);
    setDraft(value ?? '');
  }, [value]);

  const handleSave = useCallback(async () => {
    const trimmed = draft.trim();
    const next = trimmed.length === 0 ? null : draft;
    setSaving(true);
    try {
      await onSave(next);
      setEditing(false);
    } catch (err) {
      toast.error('Could not save description', {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSaving(false);
    }
  }, [draft, onSave]);

  if (editing) {
    return (
      <div className={s.mdEditorWrap}>
        <textarea
          ref={textareaRef}
          className={s.mdEditorTextarea}
          value={draft}
          onChange={(e) => setDraft(e.target.value.slice(0, maxLength))}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); handleSave(); }
            if (e.key === 'Escape') { e.preventDefault(); handleCancel(); }
          }}
          placeholder="Describe what this model does, the data it expects, who maintains it. Markdown is supported."
          autoFocus
          disabled={saving}
        />
        <div className={s.mdEditorFooter}>
          <span className={s.mdEditorHint}>
            <strong>Markdown</strong> · {draft.length}/{maxLength}
          </span>
          <div className={s.mdEditorActions}>
            <button
              type="button"
              className={s.mdEditorCancelBtn}
              onClick={handleCancel}
              disabled={saving}
            >
              Cancel
            </button>
            <button
              type="button"
              className={s.mdEditorSaveBtn}
              onClick={handleSave}
              disabled={saving || draft === (value ?? '')}
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={s.mdViewWrap}>
      {value ? (
        <div className={s.mdViewBody}>
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{value}</ReactMarkdown>
        </div>
      ) : (
        <button
          type="button"
          className={s.mdViewEmpty}
          onClick={handleStartEdit}
          disabled={readOnly}
        >
          {readOnly ? 'No description.' : 'Add a description…'}
        </button>
      )}
      {value && !readOnly && (
        <button
          type="button"
          className={s.mdViewEditBtn}
          onClick={handleStartEdit}
          title="Edit description"
          aria-label="Edit description"
        >
          {editAffordance === 'icon' ? <PencilIcon /> : 'Edit'}
        </button>
      )}
    </div>
  );
}
