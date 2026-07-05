// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/map/SaveMapModal.tsx
//
// "New map" creation modal — pops from the Map app's top-bar Save button.
// Mirrors the SaveToProjectModal design (shared createDatasetModal styles +
// ProjectLocationPicker) but creates a first-class `map` project_files
// artifact instead of a graph.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import ProjectLocationPicker, { type LocationSelection } from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import { useFavoriteLocation } from '@/components/workspace/tabs/projects/useFavoriteLocation';
import { useCreateAutosave } from '@/lib/projects/useCreateAutosave';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import FolderChipIcon from '@/components/workspace/shared/FolderChipIcon';
import ButtonSpinner from '@/components/workspace/shared/ButtonSpinner';
import m from '@/components/workspace/tabs/datasets/createDatasetModal.module.css';

// The Map application's identity (same as WorkspaceShell / MapTab). Inlined to
// avoid a circular import with MapTab (which imports this modal).
const MAP_ICON = 'path-search';
const MAP_COLOR = '#15803d';

export interface SaveMapResult {
  fileId: string;
  name: string;
  projectId: string;
  parentId: string | null;
}

interface Props {
  userId: string;
  /** +New deep-nav seed: pre-populates the destination location (project/folder
   *  the user clicked +New in), winning over the favorite-location default.
   *  Absent → falls back to useFavoriteLocation (manual behavior preserved). */
  seedLocation?: LocationSelection | null;
  onClose: () => void;
  onSaved?: (result: SaveMapResult) => void;
}

export default function SaveMapModal({ userId, seedLocation, onClose, onSaved }: Props) {
  const [fileName, setFileName] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [showPicker, setShowPicker] = useState(false);
  const [location, setLocation] = useState<LocationSelection | null>(seedLocation ?? null);
  const nameRef = useRef<HTMLInputElement>(null);

  const { markDone } = useCreateAutosave({
    enabled: fileName.trim().length > 0 && !!location?.projectId,
    type: 'map',
    name: fileName,
    projectId: location?.projectId ?? null,
    folderId: location?.folderId ?? null,
  });

  const { favorite } = useFavoriteLocation(userId);
  // Seeded +New flow pre-populates location itself; don't override with the
  // favorite default. Manual Browse still overrides either source.
  useEffect(() => { if (favorite && !location && !seedLocation) setLocation(favorite); }, [favorite, location, seedLocation]);

  const handleLocationSelect = (loc: LocationSelection) => {
    setLocation(loc);
    setShowPicker(false);
  };

  const handleClose = () => {
    markDone();
    onClose();
  };

  const handleSave = async () => {
    if (!fileName.trim() || !location) return;
    setIsSaving(true);
    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          projectId: location.projectId,
          parentId: location.folderId,
          name: fileName.trim(),
          fileType: 'map',
          metadata: { icon: MAP_ICON, color: MAP_COLOR },
        }),
      });
      if (res.status === 409) {
        toast.error('A map with that name already exists at this location.');
        return;
      }
      if (!res.ok) throw new Error('Failed to create map');
      const data = await res.json();
      markDone();
      toast.success('Map created');
      onSaved?.({
        fileId: data.file?.id || '',
        name: fileName.trim(),
        projectId: location.projectId,
        parentId: location.folderId,
      });
      onClose();
    } catch (err: any) {
      toast.error(err.message || 'Failed to create map');
    } finally {
      setIsSaving(false);
    }
  };

  const canSave = fileName.trim().length > 0 && location !== null && !isSaving;

  return createPortal(
    <>
      <div className={m.overlay} onClick={e => { if (e.target === e.currentTarget) handleClose(); }}>
        <div className={m.modal}>
          {/* Header */}
          <div className={m.header}>
            <h3 className={m.title}>New map</h3>
            <button className={m.closeBtn} onClick={handleClose}>✕</button>
          </div>

          {/* Body */}
          <div className={m.body}>
            {/* Name */}
            <div className={m.field}>
              <label className={m.label}>Map name</label>
              <div className={m.nameRow}>
                <span style={{ display: 'inline-flex', flexShrink: 0 }}>{renderIconByName(MAP_ICON, 16, MAP_COLOR)}</span>
                <input
                  ref={nameRef}
                  className={m.nameInput}
                  placeholder="My Map"
                  value={fileName}
                  onChange={e => setFileName(e.target.value)}
                  autoFocus
                  onKeyDown={e => { if (e.key === 'Enter' && canSave) handleSave(); }}
                />
                {fileName.trim() && (
                  <svg width={18} height={18} viewBox="0 0 18 18" fill="none" style={{ flexShrink: 0 }}>
                    <circle cx="9" cy="9" r="8" fill="#238551" />
                    <path d="M5.5 9.5l2 2 5-5" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </div>
            </div>

            {/* Location */}
            <div className={m.field}>
              <label className={m.label}>Location</label>
              <div className={m.locationRow}>
                <div className={m.locationSelector} onClick={() => setShowPicker(true)}>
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
                <button className={m.browseBtn} onClick={() => setShowPicker(true)}>
                  Browse
                  <svg width={10} height={10} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 4.5l3 3 3-3" /></svg>
                </button>
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className={m.footer}>
            <button className={m.cancelBtn} onClick={handleClose}>Cancel</button>
            <button className={m.saveBtn} onClick={handleSave} disabled={!canSave}>
              {isSaving ? <ButtonSpinner /> : 'Create'}
            </button>
          </div>
        </div>
      </div>

      {/* ProjectLocationPicker overlay */}
      {showPicker && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 400 }}>
          <ProjectLocationPicker userId={userId} title="Select location" onSelect={handleLocationSelect} onClose={() => setShowPicker(false)} />
        </div>
      )}
    </>,
    document.body
  );
}
