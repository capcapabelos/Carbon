// components/sources/newsource/NameLocationStep.tsx
//
// Step 2: Name + Location.
//
// The user picks (or creates) the folder where this Source will live in
// Project & Files. Post data/Files decoupling, ONLY the Source item lives
// here — its metadata and the sync pointers (sync items). The actual data
// (tables synced/streamed from the source) lands in the Warehouse, not in
// Files, addressed by catalog.schema (chosen in a separate destination card).
//
// Two paths to set the location:
//   1) "Crear nueva carpeta"      → pick a parent + type a name → POST creates it
//   2) "Seleccionar carpeta existente" → pick any existing folder
//
// Both converge to a `LocationSelection` that's emitted via onLocationChange.

'use client';

import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import styles from '@/app/(app)/[slug]/integraciones/integrations.module.css';
import ProjectLocationPicker from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import type { LocationSelection } from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import WarehouseDestinationCard from './WarehouseDestinationCard';
import type { WarehouseDestination } from './WarehouseDestinationCard';

// Visual constants — folder items are always painted in #E8A838 across the app.
const FOLDER_COLOR = '#E8A838';
const FolderIcon = ({ size = 18 }: { size?: number }) => (
  <>{renderIconByName('folder-open', size, FOLDER_COLOR)}</>
);

interface NameLocationStepProps {
  serviceName: string;
  sourceName: string;
  onSourceNameChange: (name: string) => void;
  userId: string;
  /** Pass `null` to clear the current selection. */
  onLocationChange?: (location: LocationSelection | null) => void;
  selectedLocation?: LocationSelection | null;
  /** Warehouse destination (catalog + schema) where synced tables land. */
  warehouseDestination?: WarehouseDestination | null;
  onWarehouseDestinationChange?: (dest: WarehouseDestination | null) => void;
}

type Mode = 'idle' | 'create-form';
type PickerPurpose = 'select-existing' | 'pick-create-parent';

export default function NameLocationStep({
  serviceName,
  sourceName,
  onSourceNameChange,
  userId,
  onLocationChange,
  selectedLocation,
  warehouseDestination,
  onWarehouseDestinationChange,
}: NameLocationStepProps) {
  const [mode, setMode] = useState<Mode>('idle');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerPurpose, setPickerPurpose] = useState<PickerPurpose>('select-existing');

  // Parent for the new folder being created (only used in create-form mode)
  const [createParent, setCreateParent] = useState<LocationSelection | null>(null);

  // New folder name input + duplicate validation
  const [folderName, setFolderName] = useState('raw');
  const [duplicateError, setDuplicateError] = useState<string | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // ── Reactive duplicate validation ──
  // Re-runs whenever the folder name OR the parent location changes (debounced
  // 350ms). This catches all cases elegantly with one effect:
  //   • user types a new name              → re-validate
  //   • user clicks "Cambiar" parent       → re-validate against new siblings
  //   • form first opens with default name → validate immediately
  // The effect aborts in-flight requests via AbortController so a fast typer
  // never sees a stale error from a previous keystroke.
  useEffect(() => {
    const trimmed = folderName.trim();
    if (!trimmed || !createParent) {
      setDuplicateError(null);
      setIsChecking(false);
      return;
    }
    setIsChecking(true);
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({
          userId,
          projectId: createParent.projectId,
          ...(createParent.folderId && { parentId: createParent.folderId }),
        });
        const resp = await fetch(`/api/projects?${params}`, { signal: controller.signal });
        if (!resp.ok) throw new Error('check failed');
        const data = await resp.json();
        const files: { name: string }[] = data.files || [];
        const exists = files.some(
          f => f.name.toLowerCase() === trimmed.toLowerCase()
        );
        if (!controller.signal.aborted) {
          setDuplicateError(
            exists ? `Ya existe un elemento llamado "${trimmed}" en esta ubicación` : null
          );
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          // Network failure: don't block the user, just clear any stale error
          setDuplicateError(null);
        }
      } finally {
        if (!controller.signal.aborted) setIsChecking(false);
      }
    }, 350);

    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [folderName, createParent, userId]);

  // Auto-focus the name input when entering create mode
  useEffect(() => {
    if (mode === 'create-form' && createParent) {
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [mode, createParent]);

  // ── Handlers ──

  const startCreateFlow = () => {
    setMode('create-form');
    setPickerPurpose('pick-create-parent');
    setPickerOpen(true);
  };

  const startSelectFlow = () => {
    setPickerPurpose('select-existing');
    setPickerOpen(true);
  };

  const handlePickerSelect = (loc: LocationSelection) => {
    setPickerOpen(false);
    if (pickerPurpose === 'pick-create-parent') {
      setCreateParent(loc);
      // Stay in create-form mode — name input is next
    } else {
      // Existing folder picked → resolve immediately
      onLocationChange?.(loc);
      setMode('idle');
    }
  };

  const handleCreateFolder = async () => {
    if (!createParent || !folderName.trim() || duplicateError) return;
    setIsCreating(true);
    try {
      const resp = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          projectId: createParent.projectId,
          parentId: createParent.folderId || null,
          name: folderName.trim(),
          fileType: 'folder',
        }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to create folder');
      }
      const data = await resp.json();
      const folder = data.file;
      const newPath = createParent.folderPath
        ? `${createParent.folderPath}/${folderName.trim()}`
        : `/${createParent.projectName}/${folderName.trim()}`;
      onLocationChange?.({
        projectId: createParent.projectId,
        projectName: createParent.projectName,
        folderId: folder.id,
        folderPath: newPath,
      });
      setMode('idle');
      setFolderName('raw');
      setDuplicateError(null);
    } catch (err: any) {
      setDuplicateError(err.message || 'Error al crear la carpeta');
    } finally {
      setIsCreating(false);
    }
  };

  const handleChangeLocation = () => {
    onLocationChange?.(null);
    setMode('idle');
    setCreateParent(null);
    setFolderName('raw');
    setDuplicateError(null);
  };

  const handleCancelCreate = () => {
    setMode('idle');
    setCreateParent(null);
    setFolderName('raw');
    setDuplicateError(null);
  };

  // ── Validation state ──
  const nameEmpty = !folderName.trim();
  const hasError = !!duplicateError;
  /** Name is non-empty, parent is set, no in-flight check, no duplicate */
  const isValidName = !nameEmpty && !!createParent && !isChecking && !hasError;
  const canCreate = isValidName && !isCreating;

  // ============================================================================
  // RENDER
  // ============================================================================

  return (
    <div className={styles.wizStepContent}>
      <h2 className={styles.wizStepTitle}>Nombre y Ubicación</h2>

      {/* ── Source name card ── */}
      <div className={styles.wizCard}>
        <h4 className={styles.wizCardHeading}>Nombre del source</h4>
        <div className={styles.wizFieldGroup}>
          <label className={styles.wizFieldLabel}>Nombre</label>
          <input
            type="text"
            value={sourceName}
            onChange={e => onSourceNameChange(e.target.value)}
            className={styles.wizFieldInput}
            placeholder={`${serviceName} - ${new Date().toISOString().slice(0, 19)}Z`}
          />
          <span className={styles.wizFieldHint}>
            Proporciona un nombre único y distinguible que difiera de otros recursos en esta ubicación.
          </span>
        </div>
      </div>

      {/* ── Source location card ── */}
      <div className={styles.wizCard}>
        <div className={styles.wizCardHeaderRow}>
          <span className={styles.wizCardHeaderIcon}><FolderIcon size={18} /></span>
          <h4 className={styles.wizCardHeading}>Ubicación del Source</h4>
        </div>

        {/* ── State 1: folder is set ── */}
        {selectedLocation ? (
          <div className={styles.wizOutputGenerated}>
            <div className={styles.wizOutputFolderRow}>
              <div className={styles.wizOutputFolderInfo}>
                <span className={styles.wizOutputFolderIcon}><FolderIcon size={20} /></span>
                <div className={styles.wizOutputFolderMeta}>
                  <span className={styles.wizOutputFolderName}>
                    {selectedLocation.folderPath.split('/').filter(Boolean).pop() || selectedLocation.projectName}
                  </span>
                  <span className={styles.wizOutputFolderPath}>{selectedLocation.folderPath}</span>
                </div>
              </div>
              <button className={styles.wizOutputChangeBtn} onClick={handleChangeLocation}>
                Cambiar
              </button>
            </div>
            <p className={styles.wizOutputFolderHint}>
              El Source se creará aquí. Solo su metadata y los punteros de sync viven en Project & Files.
            </p>
          </div>

        /* ── State 2: creating a new folder ── */
        ) : mode === 'create-form' && createParent ? (
          <div className={styles.ofFormContainer}>
            {/* Parent location indicator */}
            <div className={styles.ofLocationRow}>
              <span style={{ display: 'inline-flex', flexShrink: 0 }}><FolderIcon size={14} /></span>
              <span className={styles.ofLocationPath}>
                {createParent.folderPath || createParent.projectName}
              </span>
              <button
                className={styles.ofChangeLocationBtn}
                onClick={() => {
                  setPickerPurpose('pick-create-parent');
                  setPickerOpen(true);
                }}
              >
                Cambiar
              </button>
            </div>

            {/* Folder name input */}
            <div className={styles.ofInputGroup}>
              <label className={styles.ofInputLabel}>Nombre de la carpeta</label>
              <div className={`${styles.ofInputWrapper} ${hasError ? styles.ofInputError : ''}`}>
                <input
                  ref={inputRef}
                  type="text"
                  value={folderName}
                  onChange={e => setFolderName(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && canCreate) handleCreateFolder(); }}
                  className={styles.ofInput}
                  placeholder="ej: raw, output, source-data…"
                  spellCheck={false}
                  autoComplete="off"
                />
                {/* Right-side status indicator: spinner | green tick | red cross */}
                <span style={{
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                  width: 16, height: 16, flexShrink: 0, pointerEvents: 'none',
                }}>
                  {isChecking ? (
                    <div className={styles.ofSpinner} />
                  ) : hasError ? (
                    renderIconByName('cross', 16, '#c23030')
                  ) : isValidName ? (
                    renderIconByName('tick', 16, '#15B371')
                  ) : null}
                </span>
              </div>

              {hasError && (
                <div className={styles.ofErrorMessage}>
                  {renderIconByName('error', 14, '#c23030')}
                  <span>Ya existe una carpeta llamada &quot;{folderName.trim()}&quot; en esta ubicación.</span>
                </div>
              )}
            </div>

            <div className={styles.ofActions}>
              <button className={styles.ofCancelBtn} onClick={handleCancelCreate}>
                Cancelar
              </button>
              <button className={styles.ofCreateBtn} onClick={handleCreateFolder} disabled={!canCreate}>
                {isCreating ? 'Creando…' : 'Crear carpeta'}
              </button>
            </div>
          </div>

        /* ── State 3: idle, no folder yet ── */
        ) : (
          <div className={styles.wizOutputEmpty}>
            <div className={styles.wizOutputEmptyIcon}>
              <FolderIcon size={36} />
            </div>
            <h5 className={styles.wizOutputEmptyTitle}>Carpeta del Source</h5>
            <p className={styles.wizOutputEmptyDesc}>
              Choose where this Source will be stored in Files. Anyone with Editor or Owner access will be able to read from or write to the data source.
              
            </p>
            <div className={styles.ofInitActions}>
              <button className={styles.ofCreateNewBtn} onClick={startCreateFlow}>
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M8 3v10M3 8h10" />
                </svg>
                Crear nueva carpeta
              </button>
              <button className={styles.ofPickExistingBtn} onClick={startSelectFlow}>
                <span style={{ display: 'inline-flex' }}><FolderIcon size={14} /></span>
                Seleccionar carpeta existente
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ── Warehouse destination card (dónde aterrizan las tablas synceadas) ── */}
      <WarehouseDestinationCard
        value={warehouseDestination ?? null}
        onChange={(dest) => onWarehouseDestinationChange?.(dest)}
      />

      {/* Portal: location picker modal */}
      {pickerOpen && typeof document !== 'undefined' && createPortal(
        <ProjectLocationPicker
          userId={userId}
          title={
            pickerPurpose === 'pick-create-parent'
              ? 'Seleccionar dónde crear la carpeta'
              : 'Seleccionar carpeta existente'
          }
          onSelect={handlePickerSelect}
          onClose={() => {
            setPickerOpen(false);
            // If user closed without picking and we were starting create flow,
            // bail out of create-form mode
            if (pickerPurpose === 'pick-create-parent' && !createParent) {
              setMode('idle');
            }
          }}
        />,
        document.body
      )}
    </div>
  );
}
