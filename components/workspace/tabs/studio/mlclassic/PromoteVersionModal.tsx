'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { keys } from '@/lib/query/keys';
import type { ModelAlias, ModelVersion } from '@/lib/ml/registry';
import { useModelAliases } from './useModelAliases';
import s from './mlModelWizard.module.css';

// ─────────────────────────────────────────────────────────────────────
// PromoteVersionModal — assigns one of the two reserved aliases
// (@production | @staging) to the given version.
//
// If the picked alias already points somewhere else, we surface that
// inline so the user knows they're overwriting a live serving target.
// PUT /api/ml/models/:id/aliases/@name is upsert — the registry's
// LISTEN/NOTIFY plumbing invalidates the runner's cache automatically.
// ─────────────────────────────────────────────────────────────────────

const RESERVED_ALIASES = ['production', 'staging'] as const;
type ReservedAlias = typeof RESERVED_ALIASES[number];

interface Props {
  modelNameOrId: string;
  version: ModelVersion;
  onClose: () => void;
  /** Called after a successful PUT. Parent uses this to close any
   *  related UI (e.g. a row action menu). */
  onPromoted?: (alias: string, version: ModelVersion) => void;
}

export default function PromoteVersionModal({
  modelNameOrId, version, onClose, onPromoted,
}: Props) {
  const [picked, setPicked] = useState<ReservedAlias>('production');
  const [saving, setSaving] = useState(false);
  const qc = useQueryClient();
  const { aliases } = useModelAliases(modelNameOrId);

  // Look up what each reserved alias currently points at so we can
  // warn the user "this overwrites @production from v1 → v3".
  const currentByAlias = useMemo(() => {
    const m = new Map<string, ModelAlias>();
    for (const a of aliases) {
      const name = a.alias.replace(/^@/, '').toLowerCase();
      m.set(name, a);
    }
    return m;
  }, [aliases]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, saving]);

  const handlePromote = useCallback(async () => {
    setSaving(true);
    try {
      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(modelNameOrId)}/aliases/${encodeURIComponent('@' + picked)}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ version: version.version }),
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({} as any));
        throw new Error(body?.message || body?.error || `promote failed (${res.status})`);
      }
      await Promise.all([
        qc.invalidateQueries({ queryKey: keys.ml.aliases.list(modelNameOrId) }),
        qc.invalidateQueries({ queryKey: keys.ml.versions.list(modelNameOrId) }),
      ]);
      toast.success(`@${picked} → v${version.version}`, {
        description: 'Live predictions now route to this version.',
        duration: 3500,
      });
      onPromoted?.(`@${picked}`, version);
      onClose();
    } catch (err) {
      toast.error('Promote failed', {
        description: err instanceof Error ? err.message : String(err),
        duration: 5000,
      });
    } finally {
      setSaving(false);
    }
  }, [modelNameOrId, picked, version, onClose, onPromoted, qc]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={s.reviewModalOverlay}
      onClick={(e) => { if (e.target === e.currentTarget && !saving) onClose(); }}
    >
      <div className={s.promoteModalCard} role="dialog" aria-modal="true" aria-labelledby="promote-modal-title">

        <div className={s.promoteModalHeader}>
          <h3 id="promote-modal-title" className={s.promoteModalTitle}>Promote version</h3>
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
          <p className={s.promoteModalLead}>
            Pointing <code className={s.promoteModalVersionTag}>v{version.version}</code> to:
          </p>

          <div className={s.promoteModalRadios}>
            {RESERVED_ALIASES.map((name) => {
              const current = currentByAlias.get(name);
              const isPicked = picked === name;
              return (
                <label
                  key={name}
                  className={`${s.promoteModalRadio} ${isPicked ? s.promoteModalRadioActive : ''}`}
                >
                  <input
                    type="radio"
                    name="alias"
                    value={name}
                    checked={isPicked}
                    onChange={() => setPicked(name)}
                    className={s.promoteModalRadioInput}
                  />
                  <div className={s.promoteModalRadioContent}>
                    <span className={`${s.promoteModalRadioTitle} ${s[`promoteModalRadioTitle_${name}`]}`}>
                      @{name}
                    </span>
                    {current ? (
                      current.versionId === version.id ? (
                        <span className={s.promoteModalRadioCurrent}>
                          Already points to this version
                        </span>
                      ) : (
                        <span className={s.promoteModalRadioWarn}>
                          Currently in use — promoting will overwrite the pointer
                        </span>
                      )
                    ) : (
                      <span className={s.promoteModalRadioHint}>
                        Not assigned yet
                      </span>
                    )}
                  </div>
                </label>
              );
            })}
          </div>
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
            className={s.reviewModalConfirmBtn}
            onClick={handlePromote}
            disabled={saving || currentByAlias.get(picked)?.versionId === version.id}
          >
            {saving ? 'Promoting…' : `Promote to @${picked}`}
          </button>
        </div>

      </div>
    </div>,
    document.body,
  );
}
