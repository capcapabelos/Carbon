// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/datasets/CreateDatasetModal.tsx
// ═══════════════════════════════════════════════════════════════════
// Modal for creating a new empty dataset and saving it to a project.
// Follows the same pattern as the Dashboard "Save" modal.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useCallback, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import ProjectLocationPicker from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import { useFavoriteLocation } from '@/components/workspace/tabs/projects/useFavoriteLocation';
import FolderChipIcon from '@/components/workspace/shared/FolderChipIcon';
import ButtonSpinner from '@/components/workspace/shared/ButtonSpinner';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import { useCreateAutosave } from '@/lib/projects/useCreateAutosave';
import m from './createDatasetModal.module.css';

interface LocationSelection {
  projectId: string;
  projectName: string;
  folderId: string | null;
  folderPath: string;
}

interface Props {
  userId: string;
  initialName?: string;
  initialDesc?: string;
  /** Seed destination from the +New deepState contract. When provided, the
   *  location state is pre-populated INSTEAD OF the useFavoriteLocation
   *  default. The manual picker stays available as an override. */
  initialProjectId?: string;
  initialFolderId?: string | null;
  initialFolderName?: string | null;
  /** Create the dataset WAREHOUSE-NATIVE: no project_files satellite, landing in
   *  a chosen catalog.schema (datasets.schema_id). Swaps the Files location
   *  picker for a Warehouse destination selector. Default: legacy Files path. */
  warehouseNative?: boolean;
  onCreated: (dataset: { id: string; name: string; fileId: string }) => void;
  onClose: () => void;
}

interface WhDestination { schemaId: string; label: string }

export default function CreateDatasetModal({ userId, initialName, initialDesc, initialProjectId, initialFolderId, initialFolderName, warehouseNative, onCreated, onClose }: Props) {
  const [name, setName] = useState(initialName || '');
  const [desc, setDesc] = useState(initialDesc || '');
  const [location, setLocation] = useState<LocationSelection | null>(() =>
    initialProjectId
      ? {
          projectId: initialProjectId,
          projectName: '',
          folderId: initialFolderId ?? null,
          folderPath: initialFolderName || 'Project root',
        }
      : null,
  );
  const [showLocationPicker, setShowLocationPicker] = useState(false);
  const [saving, setSaving] = useState(false);

  // ── Warehouse-native destination (warehouseNative mode) ──
  // Flattened catalog.schema options from /api/dataspace/catalog; the dataset
  // lands in the chosen schema (schema_id). Defaults to main.default.
  const [whDestinations, setWhDestinations] = useState<WhDestination[]>([]);
  const [schemaId, setSchemaId] = useState<string | null>(null);

  const { favorite } = useFavoriteLocation(userId);
  // Favorite only fills the slot when nothing was seeded from +New and the
  // user hasn't picked a location yet. (Files path only.)
  useEffect(() => { if (!warehouseNative && favorite && !location) setLocation(favorite); }, [warehouseNative, favorite, location]);

  // Load Warehouse destinations (warehouse-native mode only).
  useEffect(() => {
    if (!warehouseNative) return;
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch('/api/dataspace/catalog', { cache: 'no-store' });
        const d = await r.json();
        const cats: any[] = Array.isArray(d?.catalogs) ? d.catalogs : [];
        const flat: WhDestination[] = [];
        for (const c of cats) for (const s of (c.schemas || [])) flat.push({ schemaId: s.id, label: `${c.name}.${s.name}` });
        if (cancelled) return;
        setWhDestinations(flat);
        // Default to main.default (the canonical home), else the first schema.
        const def = flat.find((f) => f.label === 'main.default') || flat[0] || null;
        setSchemaId((prev) => prev ?? def?.schemaId ?? null);
      } catch {
        if (!cancelled) setWhDestinations([]);
      }
    })();
    return () => { cancelled = true; };
  }, [warehouseNative]);

  const { markDone } = useCreateAutosave({
    enabled: name.trim().length > 0 && !!location?.projectId,
    type: 'dataset',
    name,
    projectId: location?.projectId ?? null,
    folderId: location?.folderId ?? null,
  });

  const canSave = name.trim().length > 0 && (warehouseNative || location !== null) && !saving;
  const savingRef = useRef(false);

  const handleClose = useCallback(() => {
    markDone();
    onClose();
  }, [markDone, onClose]);

  const handleSave = useCallback(async () => {
    if (savingRef.current || !name.trim() || (!warehouseNative && !location)) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const payload = warehouseNative
        ? {
            userId,
            name: name.trim(),
            displayName: name.trim(),
            service: 'postgres',
            schema: [],
            warehouseNative: true,
            ...(schemaId ? { schemaId } : {}),   // omit → trigger fills main.default
          }
        : {
            userId,
            projectId: location!.projectId,
            folderId: location!.folderId || null,
            name: name.trim(),
            displayName: name.trim(),
            service: 'postgres',
            schema: [],
          };
      const resp = await fetch('/api/datasets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (resp.ok) {
        const data = await resp.json();
        const ds = data.dataset;
        if (ds) {
          markDone();
          onCreated({ id: ds.id, name: ds.name, fileId: ds.file_id || '' });
        }
      }
    } catch (err) {
      console.error('[CreateDatasetModal] save error:', err);
      savingRef.current = false;
      setSaving(false);
    }
  }, [canSave, name, desc, location, warehouseNative, schemaId, userId, onCreated, markDone]);

  return (
    <>
      <div className={m.overlay} onClick={e => { if (e.target === e.currentTarget) handleClose(); }}>
        <div className={m.modal}>
          {/* Header */}
          <div className={m.header}>
            <h3 className={m.title}>New Dataset</h3>
            <button className={m.closeBtn} onClick={handleClose}>✕</button>
          </div>

          {/* Body */}
          <div className={m.body}>
            {/* Name */}
            <div className={m.field}>
              <label className={m.label}>File name</label>
              <div className={m.nameRow}>
                {renderDatasetIcon(16)}
                <input
                  className={m.nameInput}
                  placeholder="My Dataset"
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
                placeholder="What data will this dataset contain?"
                value={desc}
                onChange={e => setDesc(e.target.value)}
              />
            </div>

            {/* Location (Files) or Warehouse destination (warehouse-native) */}
            {warehouseNative ? (
              <div className={m.field}>
                <label className={m.label}>Warehouse destination</label>
                <select
                  value={schemaId ?? ''}
                  onChange={(e) => setSchemaId(e.target.value || null)}
                  style={{
                    width: '100%', padding: '9px 11px', fontSize: 13, fontFamily: 'inherit',
                    color: 'var(--ws-text, #1c2127)', background: 'var(--ws-bg-elevated, #fff)',
                    border: '1px solid var(--ws-border, #dce0e5)', borderRadius: 4, cursor: 'pointer',
                  }}
                >
                  {whDestinations.length === 0 ? (
                    <option value="">main.default</option>
                  ) : whDestinations.map((d) => (
                    <option key={d.schemaId} value={d.schemaId}>{d.label}</option>
                  ))}
                </select>
                <span style={{ display: 'block', marginTop: 6, fontSize: 11.5, color: 'var(--ws-text-tertiary, #8b949e)' }}>
                  Lands in the Warehouse as{' '}
                  <code style={{ fontFamily: 'ui-monospace, Menlo, monospace' }}>
                    {(whDestinations.find((d) => d.schemaId === schemaId)?.label) || 'main.default'}.{name.trim() || 'name'}
                  </code>
                </span>
              </div>
            ) : (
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
            )}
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
            title="Choose dataset location"
            onSelect={(loc: LocationSelection) => { setLocation(loc); setShowLocationPicker(false); }}
            onClose={() => setShowLocationPicker(false)}
          />
        </div>,
        document.body,
      )}
    </>
  );
}
