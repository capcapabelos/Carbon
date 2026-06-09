'use client';

// components/workspace/shared/MoveArtifactModal.tsx
// ═══════════════════════════════════════════════════════════════════
// "Move <artifact>" dialog. Shows the artifact name (read-only) + its
// current location, and a Browse button that opens the shared
// ProjectLocationPicker to choose a new project + folder anywhere in the
// workspace. Persists via POST /api/projects/move (which relocates the
// project_files row and syncs the satellite project_id). A name collision
// in the destination folder comes back as 409 → toast.
// ═══════════════════════════════════════════════════════════════════

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import ProjectLocationPicker, { type LocationSelection } from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import { FileTypeIcon } from '@/components/workspace/tabs/projects/FileTypeIcon';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import styles from './MoveArtifactModal.module.css';

interface Props {
  userId: string;
  fileId: string;
  name: string;
  /** project_files type — drives the row icon (pipeline/notebook/…). */
  fileType: string;
  onClose: () => void;
  /** Fired after a successful move with the chosen destination. */
  onMoved?: (loc: LocationSelection) => void;
}

interface CurrentLocation {
  projectId: string | null;
  parentFolderId: string | null;
  label: string;
}

export default function MoveArtifactModal({ userId, fileId, name, fileType, onClose, onMoved }: Props) {
  const [current, setCurrent] = useState<CurrentLocation | null>(null);
  const [dest, setDest] = useState<LocationSelection | null>(null);
  const [showPicker, setShowPicker] = useState(false);
  const [moving, setMoving] = useState(false);

  // Resolve the current location breadcrumb (.../project/folder/file).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch(`/api/projects?scope=file_path&fileId=${encodeURIComponent(fileId)}`);
        if (!r.ok) return;
        const d = await r.json();
        const segs: string[] = Array.isArray(d?.segments) ? d.segments : [];
        // segments end with the file name; its parent folder is the one before.
        const folderName = segs.length >= 2 ? segs[segs.length - 2] : (d?.projectName || '');
        if (!cancelled) {
          setCurrent({
            projectId: d?.projectId ?? null,
            parentFolderId: d?.parentFolderId ?? null,
            label: folderName || d?.projectName || 'Project root',
          });
        }
      } catch { /* non-fatal — Browse still works */ }
    })();
    return () => { cancelled = true; };
  }, [fileId]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape' && !moving && !showPicker) onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose, moving, showPicker]);

  const changed = !!dest
    && (dest.projectId !== current?.projectId || (dest.folderId ?? null) !== (current?.parentFolderId ?? null));
  const locationLabel = dest ? dest.folderPath : (current?.label ?? 'Loading…');

  const handleMove = async () => {
    if (!dest || !changed || moving) return;
    setMoving(true);
    try {
      const r = await fetch('/api/projects/move', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileId, destProjectId: dest.projectId, destFolderId: dest.folderId }),
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) {
        toast.error(
          body?.error === 'name_in_use'
            ? 'An artifact with that name already exists in the destination folder.'
            : body?.message || 'Could not move the artifact.',
        );
        setMoving(false);
        return;
      }
      toast.success(`Moved to ${dest.folderPath}`);
      onMoved?.(dest);
      onClose();
    } catch (e: any) {
      toast.error(e?.message || 'Could not move the artifact.');
      setMoving(false);
    }
  };

  return createPortal(
    <>
      <div className={styles.overlay} onClick={(e) => { if (e.target === e.currentTarget && !moving) onClose(); }}>
        <div className={styles.modal} role="dialog" aria-modal="true" aria-label={`Move ${name}`}>
          <div className={styles.header}>
            <h3 className={styles.title}>Move {name}</h3>
            <button className={styles.close} onClick={onClose} disabled={moving} aria-label="Close">✕</button>
          </div>

          <div className={styles.body}>
            <div className={styles.field}>
              <label className={styles.label}>File name</label>
              <div className={styles.nameRow}>
                <span className={styles.nameIcon}><FileTypeIcon type={fileType} /></span>
                <span className={styles.nameText} title={name}>{name}</span>
                <svg className={styles.nameCheck} width={18} height={18} viewBox="0 0 18 18" fill="none">
                  <circle cx="9" cy="9" r="8" fill="#238551" />
                  <path d="M5.5 9.5l2 2 5-5" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </div>
            </div>

            <div className={styles.field}>
              <label className={styles.label}>Location</label>
              <div className={styles.locRow}>
                <div className={styles.locSelector}>
                  <span className={styles.locIcon}>{renderIconByName('folder-open', 16, '#E8A838')}</span>
                  <span className={styles.locText} title={locationLabel}>{locationLabel}</span>
                </div>
                <button className={styles.browseBtn} onClick={() => setShowPicker(true)} disabled={moving}>
                  Browse
                  <svg width={10} height={10} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 4.5l3 3 3-3" /></svg>
                </button>
              </div>
            </div>
          </div>

          <div className={styles.footer}>
            <button className={styles.cancelBtn} onClick={onClose} disabled={moving}>Cancel</button>
            <button className={styles.moveBtn} onClick={handleMove} disabled={!changed || moving}>
              {moving ? 'Moving…' : 'Move'}
            </button>
          </div>
        </div>
      </div>

      {showPicker && (
        <div className={styles.pickerLayer}>
          <ProjectLocationPicker
            userId={userId}
            title="Choose a new location"
            onSelect={(loc) => { setDest(loc); setShowPicker(false); }}
            onClose={() => setShowPicker(false)}
          />
        </div>
      )}
    </>,
    document.body,
  );
}
