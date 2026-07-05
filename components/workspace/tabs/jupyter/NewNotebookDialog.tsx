// components/workspace/tabs/jupyter/NewNotebookDialog.tsx
//
// Cloned from CreateDatasetModal — same shell, same UX, accent
// swapped to Jupyter orange. Captures name + description +
// project/folder location, then POSTs /api/notebooks which
// double-writes the satellite (project_files + notebooks) so the
// notebook becomes a first-class file in the workspace.

'use client';

import React, { useCallback, useRef, useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import ProjectLocationPicker from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import { useFavoriteLocation } from '@/components/workspace/tabs/projects/useFavoriteLocation';
import FolderChipIcon from '@/components/workspace/shared/FolderChipIcon';
import ButtonSpinner from '@/components/workspace/shared/ButtonSpinner';
import { useCreateAutosave } from '@/lib/projects/useCreateAutosave';
import type { Notebook } from '@/lib/notebooks/types';
import m from './newNotebookDialog.module.css';

interface LocationSelection {
  projectId: string;
  projectName: string;
  folderId: string | null;
  folderPath: string;
}

interface Props {
  userId: string;
  onCreated: (notebook: Notebook) => void;
  onClose: () => void;
  /** +New deepState seed — when present, pre-populate the destination from
   *  the project/folder where +New was clicked INSTEAD OF the favorite
   *  location. The manual picker stays available as an override. */
  initialLocation?: { projectId: string; folderId: string | null; folderName: string | null };
}

export default function NewNotebookDialog({ userId, onCreated, onClose, initialLocation }: Props) {
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [location, setLocation] = useState<LocationSelection | null>(() =>
    initialLocation
      ? {
          projectId: initialLocation.projectId,
          // projectName is unknown from the +New seed; the label below shows the
          // leaf folder name, so a placeholder here is never surfaced.
          projectName: '',
          folderId: initialLocation.folderId,
          folderPath: initialLocation.folderName ?? 'Project root',
        }
      : null,
  );
  const [showLocationPicker, setShowLocationPicker] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Only fall back to the workspace favorite when +New did NOT seed a location.
  const { favorite } = useFavoriteLocation(initialLocation ? null : userId);
  useEffect(() => {
    if (initialLocation) return;
    if (favorite && !location) setLocation(favorite);
  }, [favorite, location, initialLocation]);

  const { markDone } = useCreateAutosave({
    enabled: name.trim().length > 0 && !!location?.projectId,
    type: 'notebook',
    name,
    projectId: location?.projectId ?? null,
    folderId: location?.folderId ?? null,
  });

  const canSave = name.trim().length > 0 && location !== null && !saving;
  const savingRef = useRef(false);

  const handleClose = useCallback(() => { markDone(); onClose(); }, [markDone, onClose]);

  const handleSave = useCallback(async () => {
    if (savingRef.current || !location || !name.trim()) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const resp = await fetch('/api/notebooks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: location.projectId,
          folderId: location.folderId || null,
          name: name.trim(),
          description: desc.trim() || undefined,
        }),
      });
      const body = await resp.json().catch(() => ({} as any));
      if (!resp.ok) {
        throw new Error(body?.message || body?.error || `HTTP ${resp.status}`);
      }
      if (!body?.notebook) throw new Error('Malformed response');
      markDone();
      onCreated(body.notebook as Notebook);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Create failed');
      savingRef.current = false;
      setSaving(false);
    }
  }, [name, desc, location, onCreated, markDone]);

  return (
    <>
      <div className={m.overlay} onClick={(e) => { if (e.target === e.currentTarget) handleClose(); }}>
        <div className={m.modal}>
          {/* Header */}
          <div className={m.header}>
            <h3 className={m.title}>New Notebook</h3>
            <button className={m.closeBtn} onClick={handleClose} aria-label="Close">✕</button>
          </div>

          {/* Body */}
          <div className={m.body}>
            {/* Name */}
            <div className={m.field}>
              <label className={m.label}>File name</label>
              <div className={m.nameRow}>
                <span style={{ flexShrink: 0, display: 'inline-flex' }}>
                  {renderIconByName('console', 20, '#F37726')}
                </span>
                <input
                  className={m.nameInput}
                  placeholder="My Notebook"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoFocus
                  maxLength={120}
                  onKeyDown={(e) => { if (e.key === 'Enter' && canSave) handleSave(); }}
                />
                {name.trim() && (
                  <svg width={18} height={18} viewBox="0 0 18 18" fill="none" style={{ flexShrink: 0 }}>
                    <circle cx="9" cy="9" r="8" fill="#238551" />
                    <path d="M5.5 9.5l2 2 5-5" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </div>
            </div>

            {/* Description */}
            <div className={m.field}>
              <label className={m.label}>Description (optional)</label>
              <textarea
                className={m.textarea}
                placeholder="What will this notebook explore?"
                value={desc}
                onChange={(e) => setDesc(e.target.value)}
              />
            </div>

            {/* Location */}
            <div className={m.field}>
              <label className={m.label}>Location</label>
              <div className={m.locationRow}>
                <div className={m.locationSelector} onClick={() => setShowLocationPicker(true)}>
                  {location ? (
                    <>
                      <FolderChipIcon folderId={location.folderId} />
                      <span className={m.locationText}>{location.folderPath}</span>
                    </>
                  ) : (
                    <span className={m.locationPlaceholder}>Select a location…</span>
                  )}
                  <svg width={12} height={12} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ marginLeft: 'auto', flexShrink: 0 }}>
                    <path d="M3 4.5l3 3 3-3" />
                  </svg>
                </div>
                <button className={m.browseBtn} onClick={() => setShowLocationPicker(true)}>
                  Browse
                  <svg width={10} height={10} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 4.5l3 3 3-3" /></svg>
                </button>
              </div>
            </div>

            {error && <p className={m.error}>{error}</p>}
          </div>

          {/* Footer */}
          <div className={m.footer}>
            <button className={m.cancelBtn} onClick={handleClose}>Cancel</button>
            <button className={m.saveBtn} onClick={handleSave} disabled={!canSave}>
              {saving ? <ButtonSpinner /> : 'Save'}
            </button>
          </div>
        </div>
      </div>

      {/* Location picker portal */}
      {showLocationPicker && typeof document !== 'undefined' && createPortal(
        <div style={{ position: 'fixed', inset: 0, zIndex: 400 }}>
          <ProjectLocationPicker
            userId={userId}
            title="Choose notebook location"
            onSelect={(loc: LocationSelection) => { setLocation(loc); setShowLocationPicker(false); }}
            onClose={() => setShowLocationPicker(false)}
          />
        </div>,
        document.body,
      )}
    </>
  );
}
