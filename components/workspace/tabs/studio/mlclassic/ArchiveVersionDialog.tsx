'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { keys } from '@/lib/query/keys';
import type { ModelVersion } from '@/lib/ml/registry';
import s from './mlModelWizard.module.css';

// ─────────────────────────────────────────────────────────────────────
// ArchiveVersionDialog — drives `stage='archived'` for one version.
//
// One dialog, two flavors of copy depending on the row's status:
//   • ready  → "Archive v3" — retire a healthy version
//   • failed → "Discard v3" — clear a broken upload
//
// Both flavors POST the same /transition endpoint with toStage='archived'
// so the audit trail (ml_model_stage_transitions) stays uniform. The
// trigger fires NOTIFY ml_version_archived which evicts the runner's
// cache automatically.
// ─────────────────────────────────────────────────────────────────────

type Flavor = 'archive' | 'discard';

interface Props {
  modelNameOrId: string;
  version: ModelVersion;
  /** Drives copy: 'archive' for healthy retire, 'discard' for failed cleanup. */
  flavor: Flavor;
  onClose: () => void;
  onArchived?: (version: ModelVersion) => void;
}

const COPY: Record<Flavor, {
  title: string;
  primaryLabel: string;
  primaryLabelBusy: string;
  lead: (v: number) => React.ReactNode;
  hint: string;
  primaryClass: 'reviewModalConfirmBtn' | 'archiveDialogDiscardBtn';
}> = {
  archive: {
    title: 'Archive version',
    primaryLabel: 'Archive',
    primaryLabelBusy: 'Archiving…',
    lead: (v) => (
      <>
        Retire <code className={s.promoteModalVersionTag}>v{v}</code> from this model. The version
        row stays for audit; the registry marks it archived and the runtime evicts it from cache.
      </>
    ),
    hint: 'Archived versions are hidden from the list by default. You can resurface them with the "Show archived" toggle.',
    primaryClass: 'reviewModalConfirmBtn',
  },
  discard: {
    title: 'Discard failed version',
    primaryLabel: 'Discard',
    primaryLabelBusy: 'Discarding…',
    lead: (v) => (
      <>
        Mark <code className={s.promoteModalVersionTag}>v{v}</code> as discarded. Useful for failed
        uploads or corrupt artifacts that won&apos;t be retried.
      </>
    ),
    hint: 'Same operation as Archive — kept separate in the UI so a healthy retire and a broken-upload cleanup read distinctly.',
    primaryClass: 'archiveDialogDiscardBtn',
  },
};

export default function ArchiveVersionDialog({
  modelNameOrId, version, flavor, onClose, onArchived,
}: Props) {
  const [comment, setComment] = useState('');
  const [saving, setSaving] = useState(false);
  const qc = useQueryClient();
  const copy = COPY[flavor];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, saving]);

  const handleConfirm = useCallback(async () => {
    setSaving(true);
    try {
      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(modelNameOrId)}/versions/${version.version}/transition`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            toStage: 'archived',
            comment: comment.trim() || undefined,
          }),
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({} as any));
        throw new Error(body?.message || body?.error || `transition failed (${res.status})`);
      }
      await qc.invalidateQueries({ queryKey: keys.ml.versions.list(modelNameOrId) });
      toast.success(
        flavor === 'archive' ? `v${version.version} archived` : `v${version.version} discarded`,
        {
          description: 'Cache invalidation propagated to the runner.',
          duration: 3500,
        },
      );
      onArchived?.(version);
      onClose();
    } catch (err) {
      toast.error(`${copy.primaryLabel} failed`, {
        description: err instanceof Error ? err.message : String(err),
        duration: 5000,
      });
    } finally {
      setSaving(false);
    }
  }, [modelNameOrId, version, comment, copy.primaryLabel, flavor, onClose, onArchived, qc]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={s.reviewModalOverlay}
      onClick={(e) => { if (e.target === e.currentTarget && !saving) onClose(); }}
    >
      <div className={s.promoteModalCard} role="dialog" aria-modal="true" aria-labelledby="archive-modal-title">

        <div className={s.promoteModalHeader}>
          <h3 id="archive-modal-title" className={s.promoteModalTitle}>{copy.title}</h3>
          <button
            type="button"
            className={s.promoteModalCloseBtn}
            onClick={onClose}
            disabled={saving}
            aria-label="Close"
          >
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </button>
        </div>

        <div className={s.promoteModalBody}>
          <p className={s.promoteModalLead}>{copy.lead(version.version)}</p>

          <label className={s.archiveDialogCommentLabel}>
            Reason <span className={s.archiveDialogCommentOptional}>(optional)</span>
            <textarea
              className={s.archiveDialogCommentInput}
              value={comment}
              onChange={(e) => setComment(e.target.value.slice(0, 500))}
              placeholder={flavor === 'archive' ? 'e.g. Superseded by v4' : 'e.g. Corrupt joblib, regenerated upstream'}
              rows={2}
              disabled={saving}
            />
            <span className={s.archiveDialogCommentCount}>{comment.length}/500</span>
          </label>

          <p className={s.archiveDialogHint}>{copy.hint}</p>
        </div>

        <div className={s.promoteModalFooter}>
          <button
            type="button"
            className={s.reviewModalCancelBtn}
            onClick={onClose}
            disabled={saving}
          >
            Cancel
          </button>
          <button
            type="button"
            className={s[copy.primaryClass]}
            onClick={handleConfirm}
            disabled={saving}
          >
            {saving ? copy.primaryLabelBusy : copy.primaryLabel}
          </button>
        </div>

      </div>
    </div>,
    document.body,
  );
}
