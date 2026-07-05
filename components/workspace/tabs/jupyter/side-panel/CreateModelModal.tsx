// components/workspace/tabs/jupyter/side-panel/CreateModelModal.tsx
//
// CreateModelModal — single-step centered dialog for the create form.
// On Save, posts to the registry endpoint shared with the Training
// Studio and hands the created model upward:
//
//   POST /api/ml/models  { name }
//        → 201 { model: { id, name, ... } }
//        → 409 if a model with that name already exists
//
// The follow-up alias + publish steps live in the ML side panel
// itself (AliasSidebar / PublishSidebar) — they replace the panel's
// default body when the wizard advances, instead of stacking
// additional floating modals.
//
// Location is required (Save is disabled until both name AND location
// are set). Today the registry endpoint doesn't persist the folder
// path; capturing it here keeps UX parity with the rest of the app's
// "create-with-location" flows and lets a follow-up wire either:
//   • a new column on ml_registered_models, or
//   • a pivot to POST /api/projects with fileType: 'training_run'
//     (same pattern as CreateMLModelModal in the Training Studio).

'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import ProjectLocationPicker from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import { useFavoriteLocation } from '@/components/workspace/tabs/projects/useFavoriteLocation';
import FolderChipIcon from '@/components/workspace/shared/FolderChipIcon';
import ButtonSpinner from '@/components/workspace/shared/ButtonSpinner';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import s from './mlPanel.module.css';
import { keys } from '@/lib/query/keys';

interface CreatedModel {
  id: string;
  name: string;
}

interface LocationSelection {
  projectId: string;
  projectName: string;
  folderId: string | null;
  folderPath: string;
}

interface Props {
  userId: string;
  onCreated: (model: CreatedModel) => void;
  onClose: () => void;
}

export default function CreateModelModal({ userId, onCreated, onClose }: Props) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [location, setLocation] = useState<LocationSelection | null>(null);
  const [showLocationPicker, setShowLocationPicker] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { favorite } = useFavoriteLocation(userId);
  useEffect(() => { if (favorite && !location) setLocation(favorite); }, [favorite, location]);

  const trimmed = name.trim();
  const canSave = trimmed.length > 0 && location !== null && !saving;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, saving]);

  const handleSave = useCallback(async () => {
    if (!canSave) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/ml/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmed }),
      });
      if (res.status === 409) {
        setError('A model with that name already exists.');
        return;
      }
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(body?.error ?? `Create failed (${res.status})`);
        return;
      }
      const { model } = await res.json() as { model: CreatedModel };

      // Invalidate at the broad `.all` scope so any mounted list
      // query (sidebar at `.all`, future per-workspace consumers) is
      // refetched. React Query treats this as a prefix match, so it
      // also busts `byWorkspace(ws)` keys downstream.
      queryClient.invalidateQueries({ queryKey: keys.ml.models.all });

      toast.success(`Model "${model.name}" created`);
      onCreated(model);
    } catch (e: any) {
      setError(e?.message ?? 'Network error');
    } finally {
      setSaving(false);
    }
  }, [canSave, trimmed, queryClient, onCreated]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && canSave) {
      e.preventDefault();
      handleSave();
    }
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={s.cmOverlay}
      onClick={(e) => { if (e.target === e.currentTarget && !saving) onClose(); }}
    >
      <div className={s.cmCard} role="dialog" aria-modal="true" aria-labelledby="cm-title">

        <div className={s.cmHeader}>
          <h2 id="cm-title" className={s.cmTitle}>Create model</h2>
          <button
            type="button"
            className={s.cmClose}
            aria-label="Close"
            disabled={saving}
            onClick={onClose}
          >
            <CloseIcon />
          </button>
        </div>

        <div className={s.cmBody}>

          <div className={s.cmField}>
            <label htmlFor="cm-name" className={s.cmLabel}>File name</label>
            <div className={s.cmInputRow}>
              <span className={s.cmInputIcon} aria-hidden="true">
                {renderIconByName('learning', 16, '#8B5CF6')}
              </span>
              <input
                id="cm-name"
                type="text"
                className={s.cmInput}
                placeholder="Enter a name..."
                value={name}
                onChange={(e) => { setName(e.target.value); if (error) setError(null); }}
                onKeyDown={handleKeyDown}
                disabled={saving}
                autoFocus
                spellCheck={false}
              />
            </div>
            {error && <p className={s.cmError}>{error}</p>}
          </div>

          <div className={s.cmField}>
            <label className={s.cmLabel}>Location</label>
            <div className={s.cmLocationRow}>
              <button
                type="button"
                className={s.cmLocationPicker}
                onClick={() => setShowLocationPicker(true)}
                disabled={saving}
              >
                <FolderChipIcon folderId={location?.folderId} />
                <span className={location ? s.cmLocationValue : s.cmLocationPlaceholder}>
                  {location ? location.folderPath : 'Select a location...'}
                </span>
                <ChevronDown />
              </button>
              <button
                type="button"
                className={s.cmBrowseBtn}
                onClick={() => setShowLocationPicker(true)}
                disabled={saving}
              >
                Browse <ChevronDown />
              </button>
            </div>
          </div>
        </div>

        <div className={s.cmFooter}>
          <button type="button" className={s.cmCancelBtn} onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="button" className={s.cmSaveBtn} onClick={handleSave} disabled={!canSave}>
            {saving ? <ButtonSpinner /> : 'Save'}
          </button>
        </div>

      </div>

      {showLocationPicker && (
        <div className={s.cmPickerLayer}>
          <ProjectLocationPicker
            userId={userId}
            title="Choose model location"
            onSelect={(loc) => {
              setLocation(loc);
              setShowLocationPicker(false);
            }}
            onClose={() => setShowLocationPicker(false)}
          />
        </div>
      )}
    </div>,
    document.body,
  );
}


// ─────────────────────────────────────────────────────────────────
// Icons
// ─────────────────────────────────────────────────────────────────

function CloseIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
    </svg>
  );
}

function ChevronDown() {
  return (
    <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}
