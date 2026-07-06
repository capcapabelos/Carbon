// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/lineage/graph/SaveToProjectModal.tsx — v4.1
//
// Save modal for node graphs → project_files.
// Uses ProjectLocationPicker for location selection.
// Dark mode: all inline styles use var(--ws-*) tokens.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import ProjectLocationPicker, { type LocationSelection } from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import { useFavoriteLocation } from '@/components/workspace/tabs/projects/useFavoriteLocation';
import { useCreateAutosave } from '@/lib/projects/useCreateAutosave';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import LineageIcon from '@/components/workspace/shared/LineageIcon';
import FolderChipIcon from '@/components/workspace/shared/FolderChipIcon';
import ButtonSpinner from '@/components/workspace/shared/ButtonSpinner';
import m from '@/components/workspace/tabs/datasets/createDatasetModal.module.css';

// ─────────────────────────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────────────────────────

export interface SaveResult {
  graphId: string;
  fileId: string;
  name: string;
  projectId: string;
  parentId: string | null;
}

interface Props {
  userId: string;
  defaultName: string;
  graphId?: string | null;
  graphData: { nodes: any[]; edges: any[]; viewport?: any };
  onSaved: (result: SaveResult) => void;
  onClose: () => void;
  // When present (e.g. opened from a +New action in Project & Files), the
  // destination is pre-seeded from these instead of the useFavoriteLocation
  // default. The manual picker stays available as an override.
  initialProjectId?: string | null;
  initialFolderId?: string | null;
  initialFolderName?: string | null;
}

// ─────────────────────────────────────────────────────────────────
// COMPONENT
// ─────────────────────────────────────────────────────────────────

export default function SaveToProjectModal({ userId, defaultName, graphId, graphData, onSaved, onClose, initialProjectId, initialFolderId, initialFolderName }: Props) {
  const [fileName, setFileName] = useState(defaultName || '');
  const [isSaving, setIsSaving] = useState(false);
  const [showPicker, setShowPicker] = useState(false);
  // Seed the destination from the +New action when provided so the modal
  // POSTs to the exact project/folder the user clicked from. folderPath is a
  // best-effort label (leaf folder name, or the project root) — the POST keys
  // off projectId/folderId, not the label.
  const seededLocation = initialProjectId
    ? {
        projectId: initialProjectId,
        projectName: '',
        folderId: initialFolderId ?? null,
        folderPath: initialFolderName ? `/${initialFolderName}` : '/',
      }
    : null;
  const [location, setLocation] = useState<{ projectId: string; projectName: string; folderId: string | null; folderPath: string } | null>(seededLocation);
  // Live name-uniqueness: no two canvases may share a name in the same folder.
  const [dupTaken, setDupTaken] = useState(false);
  const [dupChecking, setDupChecking] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  const { markDone } = useCreateAutosave({
    enabled: fileName.trim().length > 0 && !!location?.projectId,
    type: 'lineage',
    name: fileName,
    projectId: location?.projectId ?? null,
    folderId: location?.folderId ?? null,
  });

  // Only fall back to the favorite location when nothing was seeded — the
  // seed takes precedence over useFavoriteLocation.
  const { favorite } = useFavoriteLocation(userId);
  useEffect(() => { if (!seededLocation && favorite && !location) setLocation(favorite); }, [seededLocation, favorite, location]);

  // Debounced duplicate-name check at the chosen location — a canvas (type
  // 'lineage') can't share a name with a sibling canvas in the same folder.
  // Aborts in-flight requests so a fast typer never sees a stale verdict.
  useEffect(() => {
    const trimmed = fileName.trim();
    if (!trimmed || !location?.projectId) { setDupTaken(false); setDupChecking(false); return; }
    setDupChecking(true);
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({
          userId,
          projectId: location.projectId,
          ...(location.folderId ? { parentId: location.folderId } : {}),
        });
        const resp = await fetch(`/api/projects?${params}`, { signal: controller.signal });
        if (!resp.ok) throw new Error('check failed');
        const data = await resp.json();
        const taken = (data.files || []).some(
          (f: { name: string; type: string }) => f.type === 'lineage' && (f.name ?? '').trim().toLowerCase() === trimmed.toLowerCase(),
        );
        if (!controller.signal.aborted) setDupTaken(taken);
      } catch (err: any) {
        if (err?.name !== 'AbortError') setDupTaken(false);
      } finally {
        if (!controller.signal.aborted) setDupChecking(false);
      }
    }, 350);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [fileName, location?.projectId, location?.folderId, userId]);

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
      // Step 1: Create or reuse graph
      let finalGraphId = graphId || null;
      if (!finalGraphId || finalGraphId.startsWith('temp-')) {
        const gRes = await fetch('/api/node/graphs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: fileName.trim(), graph_data: graphData }),
        });
        if (!gRes.ok) throw new Error('Failed to create graph');
        const gData = await gRes.json();
        finalGraphId = gData.graph?.id;
      }
      if (!finalGraphId) throw new Error('No graph ID');

      // Step 2: Create project_files entry
      const pfRes = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          projectId: location.projectId,
          parentId: location.folderId,
          name: fileName.trim(),
          fileType: 'lineage',
          sourceId: finalGraphId,
          metadata: { node_graph_id: finalGraphId },
        }),
      });
      if (!pfRes.ok) throw new Error('Failed to save to project');
      const pfData = await pfRes.json();

      markDone();
      onSaved({
        graphId: finalGraphId,
        fileId: pfData.file?.id || '',
        name: fileName.trim(),
        projectId: location.projectId,
        parentId: location.folderId,
      });
    } catch (err: any) {
      toast.error(err.message || 'Failed to save');
    } finally {
      setIsSaving(false);
    }
  };

  const canSave = fileName.trim().length > 0 && location !== null && !isSaving && !dupTaken && !dupChecking;

  return createPortal(
    <>
      <div className={m.overlay} onClick={e => { if (e.target === e.currentTarget) handleClose(); }}>
        <div className={m.modal}>
          {/* Header */}
          <div className={m.header}>
            <h3 className={m.title}>New Exploration</h3>
            <button className={m.closeBtn} onClick={handleClose}>✕</button>
          </div>

          {/* Body */}
          <div className={m.body}>
            {/* Name */}
            <div className={m.field}>
              <label className={m.label}>File name</label>
              <div className={m.nameRow}>
                <LineageIcon size={16} />
                <input
                  ref={nameRef}
                  className={m.nameInput}
                  placeholder="My Exploration"
                  value={fileName}
                  onChange={e => setFileName(e.target.value)}
                  autoFocus
                  onKeyDown={e => { if (e.key === 'Enter' && canSave) handleSave(); }}
                />
                {fileName.trim() && !dupChecking && (
                  dupTaken ? (
                    <svg width={18} height={18} viewBox="0 0 18 18" fill="none" style={{ flexShrink: 0 }}>
                      <circle cx="9" cy="9" r="8" fill="#c23030" />
                      <path d="M6 6l6 6M12 6l-6 6" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" />
                    </svg>
                  ) : (
                    <svg width={18} height={18} viewBox="0 0 18 18" fill="none" style={{ flexShrink: 0 }}>
                      <circle cx="9" cy="9" r="8" fill="#238551" />
                      <path d="M5.5 9.5l2 2 5-5" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )
                )}
              </div>
              {dupTaken && (
                <div style={{ fontSize: 12, color: '#c23030', marginTop: 6 }}>
                  A canvas named “{fileName.trim()}” already exists in this folder.
                </div>
              )}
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
              {isSaving ? <ButtonSpinner /> : 'Save'}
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
