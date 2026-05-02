// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/jupyter/CreateNotebookModal.tsx
// ═══════════════════════════════════════════════════════════════════
// Modal for creating a new notebook and saving it to a project.
// Calcado de CreateDatasetModal — mismo CSS module, misma estructura
// (name + description + location + Browse), Jupyter orange accent.
// Inserts a project_files row with type='notebook'; el contenido
// (.ipynb) llegará en el editor de PR-J2, no aquí.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import Image from 'next/image';
import { toast } from 'sonner';
import ProjectLocationPicker from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import m from './createNotebookModal.module.css';

interface LocationSelection {
  projectId: string;
  projectName: string;
  folderId: string | null;
  folderPath: string;
}

export interface NotebookCreated {
  fileId: string;
  name: string;
  projectId: string;
  parentId: string | null;
}

interface Props {
  userId: string;
  initialName?: string;
  initialDesc?: string;
  onCreated: (result: NotebookCreated) => void;
  onClose: () => void;
}

export default function CreateNotebookModal({ userId, initialName, initialDesc, onCreated, onClose }: Props) {
  const [name, setName] = useState(initialName || '');
  const [desc, setDesc] = useState(initialDesc || '');
  const [location, setLocation] = useState<LocationSelection | null>(null);
  const [showLocationPicker, setShowLocationPicker] = useState(false);
  const [saving, setSaving] = useState(false);

  const canSave = name.trim().length > 0 && location !== null && !saving;
  const savingRef = useRef(false);

  const handleSave = useCallback(async () => {
    if (savingRef.current || !location || !name.trim()) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const resp = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          projectId: location.projectId,
          parentId: location.folderId || null,
          name: name.trim(),
          fileType: 'notebook',
          metadata: desc.trim() ? { description: desc.trim() } : {},
        }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.error || `Failed (${resp.status})`);
      }
      const data = await resp.json();
      const file = data.file;
      if (!file?.id) throw new Error('Notebook created but no id returned');
      onCreated({
        fileId: file.id,
        name: name.trim(),
        projectId: location.projectId,
        parentId: location.folderId,
      });
    } catch (err: any) {
      console.error('[CreateNotebookModal] save error:', err);
      toast.error(err.message || 'Failed to create notebook');
      savingRef.current = false;
      setSaving(false);
    }
  }, [name, desc, location, userId, onCreated]);

  return (
    <>
      <div className={m.overlay} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
        <div className={m.modal}>
          {/* Header */}
          <div className={m.header}>
            <h3 className={m.title}>New Notebook</h3>
            <button className={m.closeBtn} onClick={onClose}>✕</button>
          </div>

          {/* Body */}
          <div className={m.body}>
            {/* Name */}
            <div className={m.field}>
              <label className={m.label}>File name</label>
              <div className={m.nameRow}>
                <Image src="/logos/notebook1.png" alt="" width={24} height={24} quality={100} style={{ flexShrink: 0, objectFit: 'contain' }} />
                <input
                  className={m.nameInput}
                  placeholder="My Notebook"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  autoFocus
                  onKeyDown={e => { if (e.key === 'Enter' && canSave) handleSave(); }}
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
                      <svg width={16} height={16} viewBox="0 0 18 18" fill="#d4a82a" style={{ flexShrink: 0 }}>
                        <path d="M2 4a1 1 0 011-1h4.5l1.5 1.5H15a1 1 0 011 1V14a1 1 0 01-1 1H3a1 1 0 01-1-1V4z" />
                      </svg>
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
          </div>

          {/* Footer */}
          <div className={m.footer}>
            <button className={m.cancelBtn} onClick={onClose}>Cancel</button>
            <button className={m.saveBtn} onClick={handleSave} disabled={!canSave}>
              {saving ? 'Saving…' : 'Save'}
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
