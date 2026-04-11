// components/sources/RemoveSourceConfirmModal.tsx
// Destructive confirmation modal for "Remove source" in the SourcesList
// row menu. Mirrors the visual language of the project-files trash dialog:
// red Blueprint warning-sign icon next to the title, divider, body line,
// and a danger-styled confirm button in the footer.
//
// Business logic intentionally left to the parent — this component only
// reports onConfirm/onCancel intents.

'use client';

import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import m from './removeSourceConfirmModal.module.css';

interface Props {
  /** Display name shown in bold inside the title — e.g. "Google Calendar". */
  sourceName: string;
  onConfirm: () => void;
  onCancel: () => void;
}

const DANGER = '#e5484d';

export default function RemoveSourceConfirmModal({ sourceName, onConfirm, onCancel }: Props) {
  // ── Escape to dismiss ──
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel(); };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onCancel]);

  return createPortal(
    <div
      className={m.overlay}
      onClick={(e) => { if (e.target === e.currentTarget) onCancel(); }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="remove-source-title"
    >
      <div className={m.dialog}>
        {/* Header — warning icon + title */}
        <div className={m.header}>
          <span className={m.iconWrap} aria-hidden="true">
            {renderIconByName('warning-sign', 22, DANGER)}
          </span>
          <h2 id="remove-source-title" className={m.title}>
            Are you sure you want to remove <span className={m.titleBold}>{sourceName}</span>?
          </h2>
        </div>

        <div className={m.divider} />

        {/* Body */}
        <div className={m.body}>
          This action is <span className={m.bodyEmphasis}>irreversible</span>. The
          connection, its credentials and every sync configured under this source
          will be permanently removed.
        </div>

        {/* Footer */}
        <div className={m.footer}>
          <button type="button" className={m.cancelBtn} onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className={m.removeBtn} onClick={onConfirm}>
            Remove source
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
