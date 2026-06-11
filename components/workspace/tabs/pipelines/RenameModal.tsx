'use client';

// Rename modal — shared across all pipeline artifacts. Pops from the
// artifact context menu's "Rename" item, pre-filled with the artifact's
// current name. Save is enabled only once the name is non-empty and
// changed. Persistence (what a rename actually mutates) is the caller's
// concern — this component is purely the prompt.

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import styles from './renameModal.module.css';

interface Props {
  open: boolean;
  currentName: string;
  /** Blueprint icon name shown inside the input (the artifact's glyph). */
  iconName?: string;
  /** Warning/subtext under the title. */
  description?: string;
  onSave: (name: string) => void;
  onClose: () => void;
}

export default function RenameModal({
  open,
  currentName,
  iconName = 'text-highlight',
  description = 'Renaming this resource will affect everywhere this resource is used.',
  onSave,
  onClose,
}: Props) {
  const [name, setName] = useState(currentName);
  const inputRef = useRef<HTMLInputElement>(null);

  // Re-seed the field + focus/select when (re)opened for a new target.
  useEffect(() => {
    if (!open) return;
    setName(currentName);
    const id = requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => cancelAnimationFrame(id);
  }, [open, currentName]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const trimmed = name.trim();
  const canSave = trimmed.length > 0 && trimmed !== currentName.trim();
  const handleSave = () => { if (canSave) onSave(trimmed); };

  return createPortal(
    <div
      className={styles.overlay}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className={styles.modal} role="dialog" aria-modal="true" aria-label="Rename">
        <div className={styles.header}>
          <span className={styles.title}>Rename</span>
          <button type="button" className={styles.close} onClick={onClose} aria-label="Close">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div className={styles.body}>
          <p className={styles.desc}>{description}</p>
          <div className={styles.inputWrap}>
            <span className={styles.inputIcon}>{renderIconByName(iconName, 16, 'currentColor')}</span>
            <input
              ref={inputRef}
              className={styles.input}
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') handleSave(); }}
            />
          </div>
        </div>

        <div className={styles.footer}>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnSave}`}
            onClick={handleSave}
            disabled={!canSave}
          >
            Save
          </button>
          <button type="button" className={`${styles.btn} ${styles.btnCancel}`} onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
