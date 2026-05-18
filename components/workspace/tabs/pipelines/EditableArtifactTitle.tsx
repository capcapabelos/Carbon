'use client';

// components/workspace/tabs/pipelines/EditableArtifactTitle.tsx
// ═══════════════════════════════════════════════════════════════════
// Inline-editable title for a pipeline artifact (transform / join /
// split). Click on the chip to edit; Enter or blur commits, Esc
// reverts. Empty / whitespace-only inputs revert silently — no PATCH
// fires for those. The server auto-disambiguates name conflicts by
// appending " (N)" so we always reflect the actual persisted name
// from the response, even when the user typed something else.
//
// Optimistic UX: the chip shows the typed value immediately. On PATCH
// success, the parent's `onCommit` callback receives the canonical
// name and propagates it to the canvas via the artifact descriptor.
// On PATCH failure, the parent's `onCommit` is NOT called and the
// chip rolls back to the previous value.
//
// This component is intentionally dumb about the backend shape — the
// caller passes `transformPathId` + `onCommit(newName)` and decides
// how to refresh canvas state.
// ═══════════════════════════════════════════════════════════════════

import React, { useEffect, useRef, useState } from 'react';

interface Props {
  /** Artifact label currently shown. Drives the displayed text when
   *  the input is closed. */
  value: string;
  /** Underlying transform_paths row id. For splits, pass the id of
   *  either branch — the server detects pair semantics. */
  transformPathId: string;
  /** Icon to render to the left of the label. Caller decides the
   *  variant (Blueprint `path` for transforms / `join-table` for
   *  joins / `split-columns` for splits / etc.). */
  icon: React.ReactNode;
  /** Fired AFTER the server confirms the rename. Receives the
   *  canonical persisted name (may differ from the user's input due
   *  to auto-disambiguation). Use this to propagate to canvas state. */
  onCommit: (canonicalName: string) => void;
  /** Optional placeholder shown when value is empty. Defaults to
   *  "Untitled". */
  placeholder?: string;
  /** Optional override for the surface styling. Falls back to
   *  inherited typography. */
  className?: string;
}

export default function EditableArtifactTitle({
  value, transformPathId, icon, onCommit, placeholder = 'Untitled', className,
}: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // Track whether the current commit cycle was triggered by Esc so the
  // blur handler can skip the save instead of double-firing.
  const skipBlurRef = useRef(false);

  // Sync external value into the local draft when not actively editing
  // (e.g. canvas hydration just landed a fresh name).
  useEffect(() => {
    if (!editing) setDraft(value);
  }, [value, editing]);

  // Auto-dismiss the auto-disambiguation hint after a moment so it
  // doesn't linger forever — Foundry-style "renamed to X" toast.
  useEffect(() => {
    if (!hint) return;
    const t = setTimeout(() => setHint(null), 4000);
    return () => clearTimeout(t);
  }, [hint]);

  const startEditing = () => {
    if (saving) return;
    setDraft(value);
    setEditing(true);
    // Focus + select on next tick so the input has mounted.
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  };

  const commit = async (next: string) => {
    const trimmed = next.trim();
    // Empty / whitespace-only → revert silently per product decision.
    if (trimmed === '' || trimmed === value) {
      setDraft(value);
      setEditing(false);
      return;
    }
    setSaving(true);
    try {
      const r = await fetch(`/api/transform-paths/${transformPathId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmed }),
      });
      if (!r.ok) {
        const body = await r.json().catch(() => ({}));
        throw new Error(body?.message || `HTTP ${r.status}`);
      }
      const j = await r.json();
      const canonical = j?.transformPath?.name as string | undefined;
      // For splits, the row returns its branch-suffixed name. Strip
      // the suffix so the chip shows the base name. The caller's
      // `onCommit` receives the SAME bare value used in `value`.
      const display = canonical
        ? canonical.replace(/ — (matched|unmatched)$/, '')
        : trimmed;
      if (display !== trimmed) {
        setHint(`Renamed to "${display}" — "${trimmed}" was taken.`);
      }
      setDraft(display);
      onCommit(display);
    } catch (err: any) {
      // Rollback. The user can re-open + retry.
      setDraft(value);
      setHint(err?.message ?? 'Rename failed');
    } finally {
      setSaving(false);
      setEditing(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void commit(draft);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      skipBlurRef.current = true;
      setDraft(value);
      setEditing(false);
    }
  };

  const handleBlur = () => {
    if (skipBlurRef.current) {
      skipBlurRef.current = false;
      return;
    }
    void commit(draft);
  };

  return (
    <span
      className={className}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, position: 'relative' }}
    >
      <span style={{ display: 'inline-flex', alignItems: 'center', flexShrink: 0 }}>
        {icon}
      </span>
      {editing ? (
        <input
          ref={inputRef}
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          onBlur={handleBlur}
          disabled={saving}
          spellCheck={false}
          maxLength={200}
          placeholder={placeholder}
          style={{
            fontFamily: 'inherit',
            fontSize: 'inherit',
            fontWeight: 'inherit',
            color: 'inherit',
            background: 'var(--ws-bg-elevated)',
            border: '1px solid #3b82f6',
            borderRadius: 4,
            padding: '1px 6px',
            outline: 'none',
            minWidth: 100,
            boxShadow: '0 0 0 1px #3b82f6',
          }}
        />
      ) : (
        <button
          type="button"
          onClick={startEditing}
          title="Click to rename"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            background: 'transparent',
            border: '1px solid transparent',
            borderRadius: 4,
            padding: '1px 6px',
            color: 'inherit',
            fontFamily: 'inherit',
            fontSize: 'inherit',
            fontWeight: 'inherit',
            cursor: 'text',
            textAlign: 'left',
          }}
          onMouseEnter={(e) => {
            (e.currentTarget as HTMLButtonElement).style.borderColor = 'var(--ws-border-strong)';
          }}
          onMouseLeave={(e) => {
            (e.currentTarget as HTMLButtonElement).style.borderColor = 'transparent';
          }}
        >
          <span style={{ whiteSpace: 'nowrap' }}>{value || placeholder}</span>
        </button>
      )}
      {hint && (
        <span
          role="status"
          style={{
            position: 'absolute',
            top: 'calc(100% + 4px)',
            left: 0,
            zIndex: 30,
            fontSize: 11,
            color: 'var(--ws-text-secondary)',
            background: 'var(--ws-bg-elevated)',
            border: '1px solid var(--ws-border-strong)',
            borderRadius: 4,
            padding: '4px 8px',
            whiteSpace: 'nowrap',
            boxShadow: '0 2px 6px var(--ws-shadow)',
          }}
        >
          {hint}
        </span>
      )}
    </span>
  );
}
