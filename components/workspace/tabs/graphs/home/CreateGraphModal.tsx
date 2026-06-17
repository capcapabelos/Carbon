// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/graphs/home/CreateGraphModal.tsx
// ═══════════════════════════════════════════════════════════════════
// Modal for creating a new (empty) graph and saving it as a
// project_files row of type='graph'. Mirrors the structure and look of
// CreateDatasetModal — same fields (name, optional description,
// location), same ProjectLocationPicker, same footer affordances —
// the accent colour is the Graphs brand blue and the POST hits
// /api/projects directly with fileType='graph'.
//
// On success the parent receives the freshly created file row so it
// can either redirect into the graph editor or refresh its listing.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useCallback, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import ProjectLocationPicker from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import { useFavoriteLocation } from '@/components/workspace/tabs/projects/useFavoriteLocation';
import FolderChipIcon from '@/components/workspace/shared/FolderChipIcon';
import ButtonSpinner from '@/components/workspace/shared/ButtonSpinner';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { useCreateAutosave } from '@/lib/projects/useCreateAutosave';
import m from './createGraphModal.module.css';

// Brand colour for every graph icon — also written into the saved
// project_files row's metadata.color so the item renders with the
// same blue everywhere it appears.
const GRAPH_ICON_COLOR = '#2d72d2';

interface LocationSelection {
  projectId: string;
  projectName: string;
  folderId: string | null;
  folderPath: string;
}

interface CreatedGraph {
  id: string;
  name: string;
  projectId: string;
  parentId: string | null;
}

interface Props {
  userId: string;
  initialName?: string;
  initialDesc?: string;
  /** +New deep-nav seed: the project the user clicked +New in. When set the
   *  modal pre-populates its location with this destination INSTEAD OF the
   *  workspace favorite default. The manual Browse picker still overrides it. */
  initialProjectId?: string | null;
  /** +New deep-nav seed: the folder (null = project root) to POST as parentId. */
  initialFolderId?: string | null;
  /** +New deep-nav seed: leaf folder display name, shown as the location label. */
  initialFolderName?: string | null;
  onCreated: (graph: CreatedGraph) => void;
  onClose: () => void;
}

export default function CreateGraphModal({
  userId,
  initialName,
  initialDesc,
  initialProjectId,
  initialFolderId,
  initialFolderName,
  onCreated,
  onClose,
}: Props) {
  // Resolve the +New seed once — when present it wins over the favorite
  // default below so the new graph lands where the user clicked +New.
  const seededLocation: LocationSelection | null = initialProjectId
    ? {
      projectId: initialProjectId,
      projectName: '',
      folderId: initialFolderId ?? null,
      folderPath: initialFolderName ? `/${initialFolderName}` : '/',
    }
    : null;

  const [name, setName] = useState(initialName || '');
  const [desc, setDesc] = useState(initialDesc || '');
  const [location, setLocation] = useState<LocationSelection | null>(seededLocation);
  const [showLocationPicker, setShowLocationPicker] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { favorite } = useFavoriteLocation(userId);
  useEffect(() => {
    // A seeded +New flow already pre-populated location; never override it
    // with the favorite. Manual Browse still overrides either source.
    if (seededLocation) return;
    if (favorite && !location) setLocation(favorite);
  }, [favorite, location, seededLocation]);

  const { markDone } = useCreateAutosave({
    enabled: name.trim().length > 0 && !!location?.projectId,
    type: 'graph',
    name,
    projectId: location?.projectId ?? null,
    folderId: location?.folderId ?? null,
  });

  const canSave = name.trim().length > 0 && location !== null && !saving;
  const savingRef = useRef(false);

  const handleSave = useCallback(async () => {
    if (savingRef.current || !location || !name.trim()) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const resp = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          projectId: location.projectId,
          parentId: location.folderId || null,
          name: name.trim(),
          fileType: 'graph',
          metadata: {
            description: desc.trim() || null,
            // Counts start at zero — the editor writes them back when
            // the user saves their first node/edge to the graph.
            nodeCount: 0,
            edgeCount: 0,
            // Iconography stamped on the row so the project & files
            // tree, the home grid and any future surface render the
            // graph with the same bp 'graph' icon and brand blue.
            icon: 'graph',
            color: GRAPH_ICON_COLOR,
          },
        }),
      });
      const data = await resp.json();
      if (!resp.ok || data.error) {
        throw new Error(data.error || 'Failed to create graph');
      }
      const file = data.file;
      if (!file?.id) throw new Error('Server did not return the new graph');
      markDone();
      onCreated({
        id: file.id,
        name: file.name,
        projectId: file.project_id,
        parentId: file.parent_id || null,
      });
    } catch (err: any) {
      console.error('[CreateGraphModal] save error:', err);
      setError(err.message || 'Failed to create graph');
      savingRef.current = false;
      setSaving(false);
    }
  }, [name, desc, location, userId, onCreated, markDone]);

  const handleClose = useCallback(() => {
    markDone();
    onClose();
  }, [markDone, onClose]);

  return (
    <>
      <div className={m.overlay} onClick={e => { if (e.target === e.currentTarget) handleClose(); }}>
        <div className={m.modal}>
          {/* Header */}
          <div className={m.header}>
            <h3 className={m.title}>New Graph</h3>
            <button className={m.closeBtn} onClick={handleClose}>✕</button>
          </div>

          {/* Body */}
          <div className={m.body}>
            {/* Name */}
            <div className={m.field}>
              <label className={m.label}>Graph name</label>
              <div className={m.nameRow}>
                {renderIconByName('graph', 16, GRAPH_ICON_COLOR)}
                <input
                  className={m.nameInput}
                  placeholder="My Graph"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  autoFocus
                  onKeyDown={e => { if (e.key === 'Enter' && canSave) handleSave(); }}
                />
                {name.trim() && (
                  <span style={{ flexShrink: 0, display: 'inline-flex', color: GRAPH_ICON_COLOR }}>
                    {renderIconByName('tick-circle', 16, GRAPH_ICON_COLOR)}
                  </span>
                )}
              </div>
            </div>

            {/* Description */}
            <div className={m.field}>
              <label className={m.label}>Description (optional)</label>
              <textarea
                className={m.textarea}
                placeholder="What will this graph explore?"
                value={desc}
                onChange={e => setDesc(e.target.value)}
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

            {error && <div className={m.error}>{error}</div>}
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
            title="Choose graph location"
            onSelect={(loc: LocationSelection) => { setLocation(loc); setShowLocationPicker(false); }}
            onClose={() => setShowLocationPicker(false)}
          />
        </div>,
        document.body,
      )}
    </>
  );
}

