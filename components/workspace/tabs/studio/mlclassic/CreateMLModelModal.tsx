'use client';

import React, { useState, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import ProjectLocationPicker from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import { PURPOSES, type MLPurpose } from './mlPurposes';
import m from './createMLModelModal.module.css';

interface LocationSelection {
  projectId: string;
  projectName: string;
  folderId: string | null;
  folderPath: string;
}

export type { MLPurpose };

export interface CreatedMLModel {
  id: string;
  name: string;
  location: LocationSelection;
  description: string;
  purpose: MLPurpose;
  /** ISO timestamp set at creation time. Used by the model-detail view to
   *  render the "Created N minutes ago by <user>" line. */
  createdAt: string;
}

interface Props {
  userId: string;
  initialName?: string;
  initialDesc?: string;
  onCreated: (model: CreatedMLModel) => void;
  onClose: () => void;
}

export default function CreateMLModelModal({ userId, initialName, initialDesc, onCreated, onClose }: Props) {
  const [purpose, setPurpose] = useState<MLPurpose>('forecast');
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
      const trimmedName = name.trim();
      const metadata = {
        model_type: 'classical',
        ml_purpose: purpose,
        status: 'queued',
        progress: 0,
        data_sources: [],
        purposes: [],
        config: {},
        metrics: {},
        description: desc.trim(),
        started_at: null,
        completed_at: null,
        output_folder: location,
      };

      const resp = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          projectId: location.projectId,
          parentId: location.folderId,
          name: trimmedName,
          fileType: 'training_run',
          metadata,
        }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to save');
      }
      const data = await resp.json();
      const file = data.file;
      if (!file?.id) throw new Error('Missing file id in response');

      toast.success(`Model "${trimmedName}" saved`);
      onCreated({
        id: file.id,
        name: trimmedName,
        location,
        description: desc.trim(),
        purpose,
        createdAt: new Date().toISOString(),
      });
    } catch (err: any) {
      console.error('[CreateMLModelModal] save error:', err);
      toast.error(err?.message || 'Failed to save model');
      savingRef.current = false;
      setSaving(false);
    }
  }, [name, desc, location, purpose, userId, onCreated]);

  return (
    <>
      <div className={m.overlay}>
        <div className={m.card}>
          {/* ─── LEFT: purpose selection ─── */}
          <div className={m.leftCol}>
            <div className={m.headerBlock}>
              <h2 className={m.title}>Train a new model</h2>
              <p className={m.subtitle}>What will you use this new model for?</p>
            </div>
            <div className={m.purposeList}>
              {PURPOSES.map(p => {
                const active = purpose === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`${m.purposeItem} ${active ? m.purposeItemActive : ''}`}
                    style={active ? { borderLeftColor: p.color, background: `${p.color}0D` } : undefined}
                    onClick={() => setPurpose(p.id)}
                  >
                    <div className={m.purposeIcon} style={{ background: p.bgColor, color: p.color }}>
                      {p.icon}
                    </div>
                    <div className={m.purposeText}>
                      <span className={m.purposeTitle} style={active ? { color: p.color } : undefined}>
                        {p.title}
                      </span>
                      <p className={m.purposeDesc}>{p.description}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* ─── RIGHT: name + location ─── */}
          <div className={m.rightCol}>
            <h3 className={m.rightTitle}>Model name and location</h3>

            <div className={m.field}>
              <label className={m.label}>File name</label>
              <input
                className={m.input}
                placeholder="Enter a name…"
                value={name}
                onChange={e => setName(e.target.value)}
                autoFocus
                onKeyDown={e => { if (e.key === 'Enter' && canSave) handleSave(); }}
              />
            </div>

            <div className={m.field}>
              <label className={m.label}>Location</label>
              <div className={m.locationRow}>
                <div className={m.locationSelector} onClick={() => setShowLocationPicker(true)}>
                  <svg width={16} height={16} viewBox="0 0 18 18" fill="#E8A838" style={{ flexShrink: 0 }}>
                    <path d="M2 4a1 1 0 011-1h4.5l1.5 1.5H15a1 1 0 011 1V14a1 1 0 01-1 1H3a1 1 0 01-1-1V4z" />
                  </svg>
                  <span className={location ? m.locationText : m.locationPlaceholder}>
                    {location ? location.folderPath : 'Select a location…'}
                  </span>
                </div>
                <button className={m.browseBtn} onClick={() => setShowLocationPicker(true)}>
                  Browse
                </button>
              </div>
            </div>

            <div className={m.footer}>
              <button className={m.nextBtn} onClick={handleSave} disabled={!canSave}>
                {saving ? 'Saving…' : 'Next'}
                {!saving && (
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 8h10M9 4l4 4-4 4" />
                  </svg>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Location picker portal (full viewport — modal-over-modal) */}
      {showLocationPicker && typeof document !== 'undefined' && createPortal(
        <div style={{ position: 'fixed', inset: 0, zIndex: 400 }}>
          <ProjectLocationPicker
            userId={userId}
            title="Choose model location"
            onSelect={(loc: LocationSelection) => { setLocation(loc); setShowLocationPicker(false); }}
            onClose={() => setShowLocationPicker(false)}
          />
        </div>,
        document.body,
      )}
    </>
  );
}
