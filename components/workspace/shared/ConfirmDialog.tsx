'use client';

// components/workspace/shared/ConfirmDialog.tsx
// ═══════════════════════════════════════════════════════════════════
// Small danger-style confirm dialog (Move to trash / Restore from trash /
// any reversible action). onConfirm stays busy until it resolves; it must
// THROW on failure so the dialog re-enables instead of hanging.
// ═══════════════════════════════════════════════════════════════════

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import styles from './ConfirmDialog.module.css';

interface Props {
  /** Optional IconColorPicker icon name shown left of the title. */
  icon?: string;
  iconColor?: string;
  title: React.ReactNode;
  body?: React.ReactNode;
  confirmLabel: string;
  onConfirm: () => Promise<void> | void;
  onClose: () => void;
}

export default function ConfirmDialog({ icon, iconColor = '#cd4246', title, body, confirmLabel, onConfirm, onClose }: Props) {
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose, busy]);

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onConfirm();
    } catch {
      setBusy(false); // onConfirm normally closes; re-enable on error
    }
  };

  return createPortal(
    <div className={styles.overlay} onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className={styles.modal} role="alertdialog" aria-modal="true">
        <div className={styles.head}>
          {icon && <span className={styles.icon}>{renderIconByName(icon, 22, iconColor)}</span>}
          <p className={styles.title}>{title}</p>
        </div>
        {body && <div className={styles.body}>{body}</div>}
        <div className={styles.footer}>
          <button className={styles.cancel} onClick={onClose} disabled={busy}>Cancel</button>
          <button className={styles.danger} onClick={confirm} disabled={busy}>{confirmLabel}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
