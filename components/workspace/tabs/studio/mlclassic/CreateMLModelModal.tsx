'use client';

import React, { useState, useCallback, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import ProjectLocationPicker from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import { useFavoriteLocation } from '@/components/workspace/tabs/projects/useFavoriteLocation';
import { useCreateAutosave } from '@/lib/projects/useCreateAutosave';
import FolderChipIcon from '@/components/workspace/shared/FolderChipIcon';
import ButtonSpinner from '@/components/workspace/shared/ButtonSpinner';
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
  /** Pre-populated destination — seeded from a +New deep-link
   *  (locationProjectId/locationFolderId). When provided, the modal
   *  lands on this location INSTEAD OF waiting for the useFavoriteLocation
   *  default. The manual picker stays available as an override. */
  initialLocation?: LocationSelection | null;
  /** When set, the purpose selector is pinned to this value and the
   *  left-column choices become read-only. Used by the +New deep-link
   *  so the discriminator kind drives the purpose instead of the modal
   *  silently defaulting to 'forecast'. */
  lockedPurpose?: MLPurpose;
  onCreated: (model: CreatedMLModel) => void;
  onClose: () => void;
}

export default function CreateMLModelModal({ userId, initialName, initialDesc, initialLocation, lockedPurpose, onCreated, onClose }: Props) {
  const [purpose, setPurpose] = useState<MLPurpose>(lockedPurpose ?? 'forecast');
  const [name, setName] = useState(initialName || '');
  const [desc, setDesc] = useState(initialDesc || '');
  const [location, setLocation] = useState<LocationSelection | null>(initialLocation ?? null);
  const [showLocationPicker, setShowLocationPicker] = useState(false);
  const [saving, setSaving] = useState(false);

  const { markDone } = useCreateAutosave({
    enabled: name.trim().length > 0 && !!location?.projectId,
    type: 'training_run',
    name,
    projectId: location?.projectId ?? null,
    folderId: location?.folderId ?? null,
  });

  // Seed the destination from the +New deep-link before falling back to the
  // workspace favorite. The favorite effect below is intentionally guarded by
  // `!location`, so a seeded location is never overwritten by the favorite.
  const { favorite } = useFavoriteLocation(userId);
  useEffect(() => { if (favorite && !location) setLocation(favorite); }, [favorite, location]);

  // ─── Live duplicate-name validation ─────────────────────────────
  // When the user picks a location, we fetch the active training_run
  // siblings under that (projectId, parentId) and keep their names
  // (lower-cased) in a Set. The Save button mirrors the DB partial
  // unique index — disabled when `name` collides. Server still
  // validates (409 path) as the source of truth; this layer just
  // turns "blind submit → toast error" into "instant red border".
  const [siblingNames, setSiblingNames] = useState<Set<string>>(new Set());
  const [siblingsLoading, setSiblingsLoading] = useState(false);

  useEffect(() => {
    if (!location) {
      setSiblingNames(new Set());
      return;
    }
    const ac = new AbortController();
    setSiblingsLoading(true);
    const params = new URLSearchParams({ projectId: location.projectId });
    if (location.folderId) params.set('parentId', location.folderId);
    fetch(`/api/projects?${params.toString()}`, { signal: ac.signal })
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        if (!data?.files) return;
        const names = new Set<string>();
        for (const f of data.files as Array<{ name: string; type: string }>) {
          if (f?.type === 'training_run' && typeof f.name === 'string') {
            names.add(f.name.trim().toLowerCase());
          }
        }
        setSiblingNames(names);
      })
      .catch((err) => {
        // Aborted fetches when location changes mid-flight are expected
        // — surface anything else so silent failures don't mask the
        // collision check.
        if (err?.name !== 'AbortError') {
          console.warn('[CreateMLModelModal] siblings lookup failed:', err);
        }
      })
      .finally(() => setSiblingsLoading(false));
    return () => ac.abort();
  }, [location]);

  const trimmedName = name.trim();
  const nameCollides =
    trimmedName.length > 0 && siblingNames.has(trimmedName.toLowerCase());
  const canSave =
    trimmedName.length > 0 && location !== null && !saving && !nameCollides;
  const savingRef = useRef(false);

  const handleSave = useCallback(async () => {
    if (savingRef.current || !location || !trimmedName || nameCollides) return;
    savingRef.current = true;
    setSaving(true);
    try {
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
        // Race-condition backstop: another tab inserted the same
        // name between the siblings-list fetch and our POST. Fold
        // the collision into the live state so the input flips red
        // without needing a manual refresh.
        if (resp.status === 409 && err?.error === 'name_in_use') {
          setSiblingNames(prev => {
            const next = new Set(prev);
            next.add(trimmedName.toLowerCase());
            return next;
          });
          toast.error('A model with that name already exists at this path.');
          return;
        }
        throw new Error(err.message || err.error || 'Failed to save');
      }
      const data = await resp.json();
      const file = data.file;
      if (!file?.id) throw new Error('Missing file id in response');

      markDone();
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
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [trimmedName, nameCollides, desc, location, purpose, userId, onCreated, markDone]);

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
                const locked = lockedPurpose != null;
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`${m.purposeItem} ${active ? m.purposeItemActive : ''}`}
                    style={{
                      ...(active ? { borderLeftColor: p.color, background: `${p.color}0D` } : {}),
                      ...(locked && !active ? { opacity: 0.4, cursor: 'default' } : {}),
                      ...(locked ? { cursor: active ? 'default' : 'default' } : {}),
                    }}
                    aria-disabled={locked && !active ? true : undefined}
                    onClick={() => { if (!locked) setPurpose(p.id); }}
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
                className={`${m.input}${nameCollides ? ` ${m.inputError}` : ''}`}
                placeholder="Enter a name…"
                value={name}
                onChange={e => setName(e.target.value)}
                autoFocus
                aria-invalid={nameCollides || undefined}
                onKeyDown={e => { if (e.key === 'Enter' && canSave) handleSave(); }}
              />
              {nameCollides ? (
                <div className={m.fieldError} role="alert">
                  A model named &quot;{trimmedName}&quot; already exists in this folder.
                </div>
              ) : location && siblingsLoading ? (
                <div className={m.fieldHint}>Checking name availability…</div>
              ) : null}
            </div>

            <div className={m.field}>
              <label className={m.label}>Location</label>
              <div className={m.locationRow}>
                <div className={m.locationSelector} onClick={() => setShowLocationPicker(true)}>
                  <FolderChipIcon folderId={location?.folderId} />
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
                {saving ? <ButtonSpinner /> : 'Next'}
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
