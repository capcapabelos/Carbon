'use client';

// components/workspace/shared/InlineRename.tsx
// ═══════════════════════════════════════════════════════════════════
// Inline rename input for an artifact name in a top bar. Renders a
// fixed-width input pre-filled + selected, commits on Enter/blur,
// cancels on Escape. The async persist lives in `onSubmit` (throws to
// keep the editor open); `onClose` leaves rename mode.
//
// Live availability (optional `checkAvailability`): as the user types we
// debounce a check and show, in the right slot, a spinner (checking) →
// green tick (free) or red X (taken, same type + folder). A taken name
// blocks the Enter commit; the server unique index is still the final
// authority on the write.
//
// Robust against the Enter→blur double-fire, committing mid-save, and
// out-of-order availability responses (latest-request token).
// ═══════════════════════════════════════════════════════════════════

import React, { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import styles from './InlineRename.module.css';

type Availability = 'idle' | 'checking' | 'available' | 'taken';

interface Props {
  /** Current name — seeds the draft and is the "unchanged" baseline. */
  value: string;
  /** Persist the new name. Resolve on success, throw to stay editing. */
  onSubmit: (next: string) => Promise<void> | void;
  /** Leave rename mode (Escape, no-op commit, or after a successful save). */
  onClose: () => void;
  /** Optional live uniqueness check — resolve true when the name is free. */
  checkAvailability?: (next: string) => Promise<boolean>;
  /** Fixed input width in px. */
  width?: number;
  maxLength?: number;
  ariaLabel?: string;
}

export default function InlineRename({
  value,
  onSubmit,
  onClose,
  checkAvailability,
  width = 240,
  maxLength = 200,
  ariaLabel = 'Rename',
}: Props) {
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  const [avail, setAvail] = useState<Availability>('idle');
  const inputRef = useRef<HTMLInputElement>(null);
  // Guards the Enter-then-blur double commit and any blur arriving mid-save.
  const committedRef = useRef(false);
  // Latest-request token so a slow check can't overwrite a newer one.
  const checkTokenRef = useRef(0);
  // Read latest reactive values inside imperative handlers.
  const availRef = useRef<Availability>('idle');
  availRef.current = avail;
  const checkRef = useRef(checkAvailability);
  checkRef.current = checkAvailability;
  const valueRef = useRef(value);
  valueRef.current = value;

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }, []);

  // Debounced availability check on every keystroke.
  useEffect(() => {
    const check = checkRef.current;
    if (!check) return;
    const trimmed = draft.trim();
    // Empty or unchanged → nothing to flag.
    if (!trimmed || trimmed === valueRef.current.trim()) {
      checkTokenRef.current++;
      setAvail('idle');
      return;
    }
    setAvail('checking');
    const token = ++checkTokenRef.current;
    const t = setTimeout(async () => {
      let free = true;
      try { free = await check(trimmed); } catch { free = true; }
      if (checkTokenRef.current === token) setAvail(free ? 'available' : 'taken');
    }, 350);
    return () => clearTimeout(t);
  }, [draft]);

  const commit = async (fromBlur: boolean) => {
    if (committedRef.current || saving) return;
    const next = draft.trim();
    if (!next || next === value.trim()) {
      committedRef.current = true;
      onClose();
      return;
    }
    if (availRef.current === 'taken') {
      // Blur with an invalid name abandons the edit; Enter keeps the
      // editor open so the user sees the red X and can fix it.
      if (fromBlur) { committedRef.current = true; onClose(); }
      else inputRef.current?.focus();
      return;
    }
    committedRef.current = true;
    setSaving(true);
    try {
      await onSubmit(next);
    } catch (err) {
      committedRef.current = false;
      setSaving(false);
      toast.error(err instanceof Error ? err.message : 'Rename failed');
      inputRef.current?.focus();
      inputRef.current?.select();
      return;
    }
    onClose();
  };

  const cancel = () => {
    if (saving) return;
    committedRef.current = true;
    onClose();
  };

  const showOk = !saving && avail === 'available';
  const showBad = !saving && avail === 'taken';
  const showSpin = saving || avail === 'checking';

  return (
    <span className={styles.wrap} style={{ width }}>
      <input
        ref={inputRef}
        className={`${styles.input} ${showBad ? styles.inputTaken : ''}`}
        value={draft}
        maxLength={maxLength}
        disabled={saving}
        aria-label={ariaLabel}
        aria-invalid={showBad || undefined}
        spellCheck={false}
        onChange={(e) => setDraft(e.target.value)}
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); commit(false); }
          else if (e.key === 'Escape') { e.preventDefault(); cancel(); }
        }}
        onBlur={() => { commit(true); }}
      />
      {showSpin && <span className={styles.spinner} aria-hidden />}
      {showOk && (
        <svg className={styles.iconOk} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden>
          <circle cx="8" cy="8" r="7" fill="#238551" />
          <path d="M4.8 8.2l2 2 4.2-4.4" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      {showBad && (
        <svg className={styles.iconBad} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden>
          <circle cx="8" cy="8" r="7" fill="#cd4246" />
          <path d="M5.5 5.5l5 5M10.5 5.5l-5 5" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      )}
    </span>
  );
}
